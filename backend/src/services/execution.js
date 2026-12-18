const { AsyncLocalStorage } = require('node:async_hooks');
const { AppError } = require('../errors/AppError');

const scope = new AsyncLocalStorage();
const active = new Map();
let total = 0;

function bindRequest(req, res, next) {
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableFinished) controller.abort(new AppError('Query cancelled', 499));
  });
  return scope.run({ user: req.user.id, signal: controller.signal }, next);
}

async function execute(work, options = {}) {
  const request = scope.getStore();
  const user = request?.user ?? options.ownerId ?? 'background';
  const client = options.signal ?? request?.signal;
  const count = active.get(user) || 0;
  if (count >= 2 || total >= 16) throw new AppError('Query capacity reached. Try again shortly.', 429);
  const controller = new AbortController();
  const cancel = () => controller.abort(new AppError('Query cancelled', 499));
  const timeout = setTimeout(() => controller.abort(new AppError('Query timed out', 504)), options.timeoutMs ?? 30000);
  client?.addEventListener('abort', cancel, { once: true });
  active.set(user, count + 1);
  total++;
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
    total--;
    const remaining = active.get(user) - 1;
    if (remaining) active.set(user, remaining);
    else active.delete(user);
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
