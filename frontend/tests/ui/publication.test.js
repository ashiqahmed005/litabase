import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Http } from '../../js/core/http.js';
import { reviewRevision } from '../../js/features/publication.js';
import { Modal } from '../../js/ui/modal.js';
import { Toast } from '../../js/ui/toast.js';

const widget = { dashboard_id: 'dashboard', id: 'widget' };
const path = '/dashboards/dashboard/widgets/widget/revisions';
const versions = [
  { id: 'r2', revision: 2, name: 'Orders', source: 'Sales', sql_text: "SELECT '<b>orders</b>'" },
  { id: 'r1', revision: 1, name: 'Orders', source: 'Sales', sql_text: 'SELECT 1', published: true },
];

let dialog;
let reload;

beforeEach(() => {
  document.body.innerHTML = '<dialog id="modal"><h2 id="modal-title"></h2><div id="modal-body"></div></dialog>';
  dialog = document.getElementById('modal');
  dialog.showModal = vi.fn(() => { dialog.open = true; });
  dialog.close = vi.fn(() => { dialog.open = false; });
  vi.spyOn(Http, 'get').mockResolvedValue(versions);
  vi.spyOn(Http, 'put').mockResolvedValue({});
  vi.spyOn(Toast, 'success').mockImplementation(() => {});
  vi.spyOn(Toast, 'error').mockImplementation(() => {});
  reload = vi.fn().mockResolvedValue();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('previews SQL as text and publishes the selected revision against the current one', async () => {
  await reviewRevision(widget, reload);
  const select = dialog.querySelector('select');
  const sql = dialog.querySelector('pre');
  const publish = dialog.querySelector('button');
  expect(Http.get).toHaveBeenCalledWith(path);
  expect(sql.textContent).toBe(versions[0].sql_text);
  expect(sql.querySelector('b')).toBeNull();

  select.value = 'r1';
  select.dispatchEvent(new Event('change'));
  expect(sql.textContent).toBe('SELECT 1');
  expect(publish.disabled).toBe(true);
  select.value = 'r2';
  select.dispatchEvent(new Event('change'));
  publish.click();

  await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(Http.put).toHaveBeenCalledExactlyOnceWith(path, { expected: 'r1', revision: 'r2' });
  expect(dialog.open).toBe(false);
});

it('does not offer publishing if the current revision is unavailable', async () => {
  Http.get.mockResolvedValueOnce([versions[0]]);
  await reviewRevision(widget, reload);
  expect(dialog.open).toBe(false);
  expect(Toast.error).toHaveBeenCalledWith('Refresh the dashboard to review changes.');
  expect(Http.put).not.toHaveBeenCalled();
});

it('keeps the dialog open and allows retry after a publish conflict', async () => {
  Http.put.mockRejectedValueOnce(new Error('Published revision changed'));
  await reviewRevision(widget, reload);
  const publish = dialog.querySelector('button');
  publish.click();

  await vi.waitFor(() => expect(Toast.error).toHaveBeenCalledWith('Published revision changed'));
  expect(dialog.open).toBe(true);
  expect(publish.disabled).toBe(false);
  expect(reload).not.toHaveBeenCalled();
});

it.each(['closed', 'replaced'])('ignores a publish response after its dialog was %s', async action => {
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  Http.put.mockReturnValueOnce(pending);
  await reviewRevision(widget, reload);
  const publish = dialog.querySelector('button');
  publish.click();
  expect(publish.disabled).toBe(true);

  if (action === 'closed') Modal.close();
  else Modal.open('Another dialog', document.createElement('p'));
  dialog.close.mockClear();
  complete({});
  await vi.waitFor(() => expect(publish.disabled).toBe(false));

  expect(dialog.close).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(Toast.success).not.toHaveBeenCalled();
});
