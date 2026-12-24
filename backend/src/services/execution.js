const { AsyncLocalStorage } = require('node:async_hooks');
const { AppError } = require('../errors/AppError');

const scope = new AsyncLocalStorage();
const active = new Map();
const INTERACTIVE_TOTAL_LIMIT = 14;
const SCHEDULED_TOTAL_LIMIT = 2;
// Alerts have an isolated slot so they cannot consume scheduled report capacity.
const ALERT_TOTAL_LIMIT = 1;
const METADATA_TOTAL_LIMIT = 4;
let interactiveTotal = 0;
let scheduledTotal = 0;
let alertTotal = 0;
let metadataTotal = 0;

function bindRequest(req, res, next) {
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) controller.abort(new AppError('Query cancelled', 499));
  });
  const ownerId = req.user?.id || req.embedGrant?.id || 'anonymous';
  return scope.run({ user: ownerId, signal: controller.signal }, next);
}

async function execute(work, options = {}) {
  const request = scope.getStore();
  const user = request?.user ?? options.ownerId ?? 'background';
  const lane = ['scheduled', 'alerts', 'metadata'].includes(options.lane) ? options.lane : 'interactive';
  const key = `${lane}:${user}`;
  const client = options.signal ?? request?.signal;
  if (Number.isFinite(options.deadline) && options.deadline <= Date.now()) {
    throw new AppError('Query timed out', 504);
  }
  const count = active.get(key) || 0;
  const perUserLimit = ['metadata', 'alerts'].includes(lane) ? 1 : 2;
  const totalLimitReached = lane === 'scheduled' ? scheduledTotal >= SCHEDULED_TOTAL_LIMIT
    : lane === 'alerts' ? alertTotal >= ALERT_TOTAL_LIMIT
    : lane === 'metadata' ? metadataTotal >= METADATA_TOTAL_LIMIT
      : interactiveTotal >= INTERACTIVE_TOTAL_LIMIT;
  if (count >= perUserLimit || totalLimitReached) {
    throw new AppError('Query capacity reached. Try again shortly.', 429);
  }
  const controller = new AbortController();
  const cancel = () => controller.abort(new AppError('Query cancelled', 499));
  const timeoutMs = Number.isFinite(options.deadline)
    ? Math.max(0, options.deadline - Date.now())
    : options.timeoutMs ?? 30000;
  const timeout = setTimeout(() => controller.abort(new AppError('Query timed out', 504)), timeoutMs);
  client?.addEventListener('abort', cancel, { once: true });
  active.set(key, count + 1);
  if (lane === 'scheduled') scheduledTotal++;
  else if (lane === 'alerts') alertTotal++;
  else if (lane === 'metadata') metadataTotal++;
  else interactiveTotal++;
  try {
    if (client?.aborted) cancel();
    controller.signal.throwIfAborted();
    const result = await work(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    controller.signal.throwIfAborted();
    if (error.code === '57014') throw new AppError('Query interrupted', 504);
    throw error;
  } finally {
    clearTimeout(timeout);
    client?.removeEventListener('abort', cancel);
    if (lane === 'scheduled') scheduledTotal--;
    else if (lane === 'alerts') alertTotal--;
    else if (lane === 'metadata') metadataTotal--;
    else interactiveTotal--;
    const remaining = active.get(key) - 1;
    if (remaining) active.set(key, remaining);
    else active.delete(key);
  }
}

// Keep the target session alive until the interrupt settles, but never let
// an unresponsive driver or control socket hold a capacity slot indefinitely.
async function interruptible(signal, work, interrupt, disconnect) {
  signal.throwIfAborted();
  const control = new AbortController();
  let cancellation;
  let timer;
  let finish;
  const stopped = new Promise((_, reject) => {
    finish = () => reject(signal.reason);
  });
  function cancel() {
    const deadline = new Promise(resolve => {
      timer = setTimeout(resolve, 3000);
    });
    cancellation = Promise.race([deadline, Promise.resolve().then(() => interrupt(control.signal))])
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        control.abort();
        disconnect();
        finish();
      });
  }
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([stopped, work()]);
  } finally {
    signal.removeEventListener('abort', cancel);
    await cancellation;
  }
}

module.exports = { execute, bindRequest, interruptible };
