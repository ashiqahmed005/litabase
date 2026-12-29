import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '../../js/framework/signal.js';
import { ScheduleList } from '../../js/components/ScheduleList.js';

const schedule = {
  id: 'schedule-1',
  name: 'Weekly sales report',
  dashboard_name: 'Revenue',
  cron_expression: '0 9 * * 1',
  recipients: ['alice@example.com', 'bob@example.com'],
  is_active: true,
};

beforeEach(() => { document.body.innerHTML = '<div id="root"></div>'; });

describe('ScheduleList', () => {
  it('describes the schedule in plain language with a next-run estimate', () => {
    const items$ = signal([schedule]);
    const list = new ScheduleList({
      items$, onTrigger: vi.fn(), onEdit: vi.fn(), onToggle: vi.fn(), onDelete: vi.fn(),
    });
    list.mount(document.getElementById('root'));

    const text = document.body.textContent;
    expect(text).toContain('Weekly sales report');
    expect(text).toContain('Weekly on Monday at 9:00 AM');
    expect(text).toContain('0 9 * * 1');
    expect(text).toContain('Next run');
    expect(text).toContain('alice@example.com, bob@example.com');
    list.destroy();
  });

  it('shows a paused schedule without a next-run estimate and offers resume', () => {
    const items$ = signal([{ ...schedule, is_active: false }]);
    const onToggle = vi.fn();
    const list = new ScheduleList({
      items$, onTrigger: vi.fn(), onEdit: vi.fn(), onToggle, onDelete: vi.fn(),
    });
    list.mount(document.getElementById('root'));

    expect(document.body.textContent).toContain('Paused — no scheduled delivery');
    expect(document.body.textContent).not.toContain('Next run');
    document.querySelector('[aria-label="Resume Weekly sales report"]').click();
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'schedule-1' }));
    list.destroy();
  });

  it('exposes edit, pause, run, and delete actions', () => {
    const items$ = signal([schedule]);
    const onEdit = vi.fn();
    const onToggle = vi.fn();
    const onTrigger = vi.fn();
    const onDelete = vi.fn();
    const list = new ScheduleList({ items$, onTrigger, onEdit, onToggle, onDelete });
    list.mount(document.getElementById('root'));

    document.querySelector('[aria-label="Edit Weekly sales report"]').click();
    document.querySelector('[aria-label="Pause Weekly sales report"]').click();
    document.querySelector('.list-item-actions button').click();
    document.querySelector('[aria-label="Delete Weekly sales report"]').click();
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'schedule-1' }));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'schedule-1' }));
    expect(onTrigger).toHaveBeenCalledWith('schedule-1');
    expect(onDelete).toHaveBeenCalledWith('schedule-1');
    list.destroy();
  });

  it('renders an empty state and loading state', async () => {
    const empty$ = signal([]);
    const emptyList = new ScheduleList({ items$: empty$, onDelete: vi.fn() });
    emptyList.mount(document.getElementById('root'));
    await Promise.resolve();
    expect(document.body.textContent).toContain('No scheduled reports yet.');
    emptyList.destroy();

    document.body.innerHTML = '<div id="root"></div>';
    const loading$ = signal(null);
    const loadingList = new ScheduleList({ items$: loading$, onDelete: vi.fn() });
    loadingList.mount(document.getElementById('root'));
    await Promise.resolve();
    expect(document.body.textContent).toContain('Loading');
    loadingList.destroy();
  });
});
