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
