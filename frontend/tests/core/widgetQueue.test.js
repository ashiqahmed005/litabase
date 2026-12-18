import { it, expect, vi } from 'vitest';
import { createWidgetQueue } from '../../js/core/widgetQueue.js';

it('starts at most two of five refreshes, drains FIFO and recovers after rejection', async () => {
  const enqueue = createWidgetQueue();
  const starts = [];
  const finish = [];
  const jobs = Array.from({length:5}, (_,i) => enqueue(() => new Promise((resolve,reject) => {
    starts.push(i);
    finish[i] = () => i === 1 ? reject(new Error('unavailable')) : resolve(i);
  })));
  const results = Promise.allSettled(jobs);
  expect(starts).toEqual([0,1]);
  for (const id of [1,2,3]) {
    finish[id]();
    await vi.waitFor(() => expect(starts).toHaveLength(id+2));
  }
  expect(starts).toEqual([0,1,2,3,4]);
  finish[4]();
  finish[0]();
  const settled = await results;
  expect(settled[1].reason.message).toBe('unavailable');
  expect(settled.filter(s => s.status === 'fulfilled').map(s => s.value)).toEqual([0,2,3,4]);
});

it('releases the slot on synchronous exceptions', async () => {
  const enqueue = createWidgetQueue();
  await expect(enqueue(() => { throw new Error('test'); })).rejects.toThrow('test');
  expect(await enqueue(() => 42)).toBe(42);
});
