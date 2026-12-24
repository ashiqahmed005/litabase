const { EventEmitter } = require('node:events');
const { execute, bindRequest } = require('../../src/services/execution');

it('limits each user independently and releases capacity on completion', async () => {
  const request = (id, work) => bindRequest({user:{id}}, new EventEmitter(), () => execute(work));
  let finish;
  const blocked = new Promise(resolve => { finish = resolve; });
  const pending = [request('a', () => blocked), request('a', () => blocked)];
  await expect(request('a', () => 1)).rejects.toMatchObject({statusCode:429});
  expect(await request('b', () => 2)).toBe(2);
  finish();
  await Promise.all(pending);
  expect(await request('a', () => 3)).toBe(3);
});

it('reserves scheduled query slots independently of interactive per-user slots', async () => {
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const interactive = bindRequest({user:{id:'owner'}}, new EventEmitter(),
    () => execute(() => blocked));
  const interactive2 = bindRequest({user:{id:'owner'}}, new EventEmitter(),
    () => execute(() => blocked));
  const pending = [interactive, interactive2];
  await expect(bindRequest({user:{id:'owner'}}, new EventEmitter(), () => execute(() => 1)))
    .rejects.toMatchObject({statusCode:429});
  await expect(execute(() => 2, {ownerId:'owner',lane:'scheduled'})).resolves.toBe(2);
  release();
  await Promise.all(pending);
});

it('keeps bounded alert checks from consuming scheduled-report capacity', async () => {
  let releaseAlerts;
  const alertGate = new Promise(resolve => { releaseAlerts = resolve; });
  const pendingAlerts = [execute(() => alertGate, {
    ownerId: 'alert-owner', lane: 'alerts',
  })];

  await expect(execute(() => 1, { ownerId: 'report-owner', lane: 'scheduled' })).resolves.toBe(1);
  await expect(execute(() => 2, { ownerId: 'alert-overflow', lane: 'alerts' }))
    .rejects.toMatchObject({ statusCode: 429 });

  releaseAlerts();
  await Promise.all(pendingAlerts);
});

it('keeps metadata work in a bounded lane that cannot consume interactive user slots', async () => {
  let releaseMetadata;
  let releaseInteractive;
  const metadataGate = new Promise(resolve => { releaseMetadata = resolve; });
  const interactiveGate = new Promise(resolve => { releaseInteractive = resolve; });
  const request = (work, options = {}) => bindRequest({user:{id:'shared'}}, new EventEmitter(),
    () => execute(work, options));

  const metadata = request(() => metadataGate, { lane: 'metadata' });
  const queries = [request(() => interactiveGate), request(() => interactiveGate)];
  await expect(request(() => 3)).rejects.toMatchObject({ statusCode: 429 });
  await expect(request(() => 4, { lane: 'metadata' })).rejects.toMatchObject({ statusCode: 429 });

  releaseMetadata();
  releaseInteractive();
  await Promise.all([metadata, ...queries]);
  await expect(request(() => 5)).resolves.toBe(5);
});

it('caps total concurrent metadata work across users', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const pending = Array.from({ length: 4 }, (_, index) => execute(() => gate, {
    ownerId: `metadata-${index}`,
    lane: 'metadata',
  }));
  await expect(execute(() => 1, { ownerId: 'metadata-overflow', lane: 'metadata' }))
    .rejects.toMatchObject({ statusCode: 429 });
  release();
  await Promise.all(pending);
});

it('cancels work on premature socket close', async () => {
  const response = new EventEmitter();
  const result = bindRequest({user:{id:'viewer'}}, response, () => execute(signal =>
    new Promise(resolve => signal.addEventListener('abort', resolve))));
  response.emit('close');
  await expect(result).rejects.toMatchObject({statusCode:499});
});

it('disconnects when remote cancellation fails and waits for cleanup', async () => {
  const { interruptible } = require('../../src/services/execution');
  const controller = new AbortController();
  const disconnect = jest.fn();
  const interrupt = jest.fn().mockRejectedValue(new Error('control connection unavailable'));
  await interruptible(controller.signal, async () => controller.abort(), interrupt, disconnect);
  expect(interrupt).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalledTimes(1);
});

it('rejects an already cancelled request without starting work and releases the slot', async () => {
  const controller = new AbortController();
  controller.abort();
  const work = jest.fn();

  await expect(execute(work, { ownerId: 'pre-cancelled', signal: controller.signal }))
    .rejects.toMatchObject({ statusCode: 499 });
  expect(work).not.toHaveBeenCalled();
  await expect(Promise.all([
    execute(() => 1, { ownerId: 'pre-cancelled' }),
    execute(() => 2, { ownerId: 'pre-cancelled' }),
  ])).resolves.toEqual([1, 2]);
});

it('caps total active queries across unrelated owners and recovers after a failure', async () => {
  let settle;
  const gate = new Promise(resolve => { settle = resolve; });
  let settleScheduled;
  const scheduledGate = new Promise(resolve => { settleScheduled = resolve; });
  const pending = Array.from({ length: 14 }, (_, i) => execute(async () => {
    await gate;
    if (i === 0) throw new Error('query failed');
    return i;
  }, { ownerId: 'owner-' + i }));
  const scheduled = Array.from({length:2}, (_, i) => execute(() => scheduledGate,
    {ownerId:'scheduled-' + i,lane:'scheduled'}));
  const results = Promise.allSettled(pending);
  const scheduledResults = Promise.allSettled(scheduled);
  const work = jest.fn(() => 'new query');
  try {
    await expect(execute(work, { ownerId: 'extra' })).rejects.toMatchObject({ statusCode: 429 });
    expect(work).not.toHaveBeenCalled();
    await expect(execute(work,{ownerId:'scheduled-extra',lane:'scheduled'}))
      .rejects.toMatchObject({statusCode:429});
  } finally {
    settle();
    settleScheduled();
    await Promise.all([results,scheduledResults]);
  }
  expect((await results)[0]).toMatchObject({ status: 'rejected', reason: expect.any(Error) });
  await expect(execute(work, { ownerId: 'extra' })).resolves.toBe('new query');
});

it('times out cooperative work even if the driver resolves after cancellation', async () => {
  jest.useFakeTimers();
  try {
    const pending = execute(signal => new Promise(resolve => {
      signal.addEventListener('abort', () => resolve('late result'), { once: true });
    }), { timeoutMs: 20 });
    const outcome = expect(pending).rejects.toMatchObject({ statusCode: 504 });
    await jest.advanceTimersByTimeAsync(20);
    await outcome;
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

it('bounds cancellation when both the query and control connection stop responding', async () => {
  const { interruptible } = require('../../src/services/execution');
  jest.useFakeTimers();
  try {
    const controller = new AbortController();
    const never = new Promise(() => {});
    const interrupt = jest.fn(() => never);
    const disconnect = jest.fn();
    const pending = interruptible(controller.signal, () => never, interrupt, disconnect);
    const reason = new Error('cancelled');
    const outcome = expect(pending).rejects.toBe(reason);
    controller.abort(reason);

    await jest.advanceTimersByTimeAsync(2999);
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await outcome;
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(interrupt.mock.calls[0][0].aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('enforces an absolute deadline across sequential database work', async () => {
  jest.useFakeTimers();
  try {
    const deadline = Date.now() + 100;
    const pending = execute(signal => new Promise(resolve => {
      signal.addEventListener('abort', () => resolve('late result'), { once: true });
    }), { deadline });
    const outcome = expect(pending).rejects.toMatchObject({ statusCode: 504 });
    await jest.advanceTimersByTimeAsync(100);
    await outcome;
    expect(jest.getTimerCount()).toBe(0);
    await expect(execute(() => 'never', { deadline: Date.now() - 1 }))
      .rejects.toMatchObject({ statusCode: 504 });
  } finally {
    jest.useRealTimers();
  }
});
