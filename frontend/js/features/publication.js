import { Http } from '../core/http.js';
import { h } from '../core/dom.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';

export async function reviewRevision(widget, reload) {
  const path = `/dashboards/${widget.dashboard_id}/widgets/${widget.id}/revisions`;
  try {
    const versions = await Http.get(path);
    const published = versions.find(r => r.published);
    if (!published) return Toast.error('Refresh the dashboard to review changes.');
    const select = h('select', { class: 'select', 'aria-label': 'Query revision' },
      versions.map(r => h('option', { value: r.id },
        `Revision ${r.revision} · ${r.name} · ${r.source}${r.published ? ' (published)' : ''}`)));
    const sql = h('pre', { style: 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:40vh;overflow:auto' });
    const publish = h('button', { type: 'button', class: 'btn btn-primary', onClick: async () => {
      publish.disabled = true;
      try {
        await Http.put(path, { expected: published.id, revision: select.value });
        if (!Modal.owns(publish)) return;
        Modal.close();
        await reload();
        Toast.success('Published revision updated');
      } catch (error) { Toast.error(error.message); }
      finally { publish.disabled = false; }
    } }, 'Publish selected revision');
    function preview() {
      sql.textContent = versions.find(r => r.id === select.value).sql_text;
      publish.disabled = select.value === published.id;
    }
    select.addEventListener('change', preview);
    preview();
    Modal.open('Review query revisions', h('div', { class: 'form' },
      h('p', {}, `Currently published: revision ${published.revision}. Publishing changes this widget and its scheduled reports. Check chart columns before switching.`),
      select, sql, publish));
  } catch (error) { Toast.error(error.message); }
}
