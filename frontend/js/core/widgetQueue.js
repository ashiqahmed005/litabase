// One queue per tab, shared by every refresh and dashboard in that tab.
export function createWidgetQueue() {
  const waiting = [];
  let active = 0;

  async function pump() {
    if (active >= 2 || !waiting.length) return;
    const job = waiting.shift();
    active++;
    try {
      job.resolve(await job.load());
    } catch (error) {
      job.reject(error);
    } finally {
      active--;
      if (waiting.length) queueMicrotask(pump);
    }
  }

  return load => new Promise((resolve, reject) => {
    waiting.push({ load, resolve, reject });
    pump();
  });
}
