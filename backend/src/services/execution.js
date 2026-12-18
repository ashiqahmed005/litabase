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
  const user = request?.user ?? 'scheduled';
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

// Keep the original connection open until the cancellation command completes.
// Never reuse the connection for another statement during cancellation.
async function interruptible(signal, work, interrupt, disconnect) {
  signal.throwIfAborted();
  let cancellation;
  function cancel() {
    const fallback = setTimeout(disconnect, 3000);
    cancellation = interrupt().catch(() => disconnect()).finally(() => clearTimeout(fallback));
  }
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await work();
  } finally {
    signal.removeEventListener('abort', cancel);
    await cancellation;
  }
}

module.exports = { execute, bindRequest, interruptible };
