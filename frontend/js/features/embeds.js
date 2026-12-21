import { h } from '../core/dom.js';
import { Http } from '../core/http.js';
import { Modal } from '../ui/modal.js';
import { Toast } from '../ui/toast.js';

function button(label, onClick, style = 'secondary') {
  return h('button', { type: 'button', class: `btn btn-sm btn-${style}`, onClick }, label);
}

function grantRow(grant, dashboard, refresh) {
  const detail = `${grant.parent_origin} · ${grant.status} · expires ${new Date(grant.expires_at).toLocaleString()}`;
  const actions = grant.status === 'active' ? [button('Disable', () => Modal.confirm({
    title: 'Disable this embed link?',
    message: 'Requests using this capability will stop working immediately.',
    confirmLabel: 'Disable embed',
    onConfirm: async () => {
      try {
        await Http.delete(`/dashboards/${encodeURIComponent(dashboard.id)}/embed-grants/${encodeURIComponent(grant.id)}`);
        Toast.success('Embed link disabled');
        await refresh();
      } catch (error) { Toast.error(error.message); }
    },
  }), 'danger')] : [];
  return h('div', { class: 'admin-row' },
    h('div', {}, h('strong', {}, grant.id), h('div', { class: 'admin-meta' }, detail)),
    h('div', { class: 'admin-actions' }, actions));
}

export function manageDashboardEmbeds(dashboard) {
  const root = h('div', { class: 'form' });
  const title = 'Dashboard embeds · ' + dashboard.name;
  const show = () => Modal.open(title, root);

  async function refresh() {
    const form = h('form', { class: 'form', onSubmit: async event => {
      event.preventDefault();
      submit.disabled = true;
      error.textContent = '';
      try {
        const created = await Http.post(`/dashboards/${encodeURIComponent(dashboard.id)}/embed-grants`, {
          parent_origin: origin.value.trim(),
          expires_in_seconds: Number(ttl.value),
        });
        form.reset();
        link.value = `${location.origin}/embed/${created.id}/${dashboard.id}#${created.token}`;
        generated.hidden = false;
        Toast.success('Embed link created. Copy it now; the token is not stored for display later.');
        await refreshList();
      } catch (err) {
        error.textContent = err.message;
      } finally { submit.disabled = false; }
    } });
    const origin = h('input', { id: 'embed-parent-origin', class: 'form-input', type: 'url', required: '',
      placeholder: 'https://reports.example.com', autocomplete: 'url' });
    const ttl = h('select', { id: 'embed-ttl', class: 'select', 'aria-label': 'Embed link expiry' },
      h('option', { value: '900' }, '15 minutes'),
      h('option', { value: '3600', selected: '' }, '1 hour'),
      h('option', { value: '21600' }, '6 hours'),
      h('option', { value: '86400' }, '24 hours'));
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Create signed link');
    const error = h('p', { role: 'alert', class: 'error-text' });
    const link = h('input', { class: 'form-input', readonly: '', 'aria-label': 'Signed embed link' });
    const generated = h('section', { hidden: '' },
      h('strong', {}, 'Copy this one-time link'), link,
      button('Copy link', async () => {
        try { await navigator.clipboard.writeText(link.value); Toast.success('Copied embed link'); }
        catch { link.focus(); link.select(); error.textContent = 'Copy the selected link manually.'; }
      }, 'primary'),
      h('p', { class: 'admin-meta' }, 'The token is in the URL fragment. It is removed from the address bar when the embed opens and is not shown again here.'));
    form.append(
      h('label', { for: 'embed-parent-origin' }, 'Configured HTTPS parent origin'), origin,
      h('label', { for: 'embed-ttl' }, 'Link expiry'), ttl,
      h('p', { class: 'admin-meta' }, 'Only origins in EMBED_ALLOWED_ORIGINS can be selected. Links are read-only and limited to this dashboard.'),
      error, submit, generated);
    async function refreshList() {
      try {
        const latest = await Http.get(`/dashboards/${encodeURIComponent(dashboard.id)}/embed-grants`);
        list.replaceChildren(...latest.map(grant => grantRow(grant, dashboard, refresh)));
        if (!latest.length) list.replaceChildren(h('p', { class: 'admin-row admin-meta' }, 'No embed grants yet.'));
      } catch (err) { list.replaceChildren(h('p', { class: 'admin-row error-text', role: 'alert' }, err.message)); }
    }
    const list = h('div', { class: 'admin-list', 'aria-label': 'Dashboard embed grants' },
      h('p', { class: 'admin-row admin-meta', role: 'status' }, 'Loading embed grants…'));
    root.replaceChildren(
      h('p', { class: 'admin-summary' }, 'Active links grant read-only access to published widget results for this dashboard.'),
      h('div', { class: 'admin-list' }, form),
      h('h3', {}, 'Existing grants'), list,
      button('Done', Modal.close));
    show();
    await refreshList();
  }
  refresh();
}
