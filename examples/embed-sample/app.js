import { mountDashboard } from '/sdk/litabase-embed.js';

export function initEmbedSample({ documentRef = document, windowRef = window } = {}) {
  const root = documentRef.getElementById('embed-sample');
  if (!root || root.dataset.initialized === 'true') return null;
  root.dataset.initialized = 'true';

  const form = root.querySelector('#embed-form');
  const input = root.querySelector('#embed-link');
  const submit = root.querySelector('#render-embed-btn');
  const error = root.querySelector('#embed-error');
  const status = root.querySelector('#embed-status');
  const empty = root.querySelector('#embed-empty');
  const stage = root.querySelector('#embed-stage');
  let mounted = null;

  const frameHeight = () => (
    windowRef.matchMedia?.('(max-width: 640px)')?.matches ? 560 : 720
  );

  const onSubmit = event => {
    event.preventDefault();
    error.textContent = '';
    const link = input.value.trim();
    if (!link) {
      error.textContent = 'Paste a signed embed link to render a dashboard.';
      input.focus();
      return;
    }
    submit.disabled = true;
    try {
      const next = mountDashboard(stage, {
        link,
        title: 'Authorized Litabase dashboard',
        height: frameHeight(),
        loading: 'eager',
        onLoad: () => {
          status.textContent = 'Dashboard frame loaded.';
        },
      });
      mounted?.destroy();
      mounted = next;
      input.value = '';
      empty.hidden = true;
      stage.hidden = false;
      status.textContent = 'Loading authorized dashboard…';
    } catch (err) {
      error.textContent = err && typeof err.message === 'string'
        ? err.message
        : 'Unable to render this signed embed link.';
    } finally {
      submit.disabled = false;
    }
  };

  form.addEventListener('submit', onSubmit);
  return {
    destroy() {
      form.removeEventListener('submit', onSubmit);
      mounted?.destroy();
      mounted = null;
      delete root.dataset.initialized;
    },
  };
}

if (typeof document !== 'undefined' && document.getElementById('embed-sample')) {
  initEmbedSample();
}
