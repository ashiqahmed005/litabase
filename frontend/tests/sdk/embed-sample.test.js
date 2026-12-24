import { beforeEach, describe, expect, it } from 'vitest';

import { initEmbedSample } from '../../../examples/embed-sample/app.js';

const grantId = '11111111-1111-4111-8111-111111111111';
const dashboardId = '22222222-2222-4222-8222-222222222222';
const token = 'header.payload.signature';
const link = `https://litabase.example.com/embed/${grantId}/${dashboardId}#${token}`;

function buildSample() {
  document.body.innerHTML = `
    <main id="embed-sample">
      <form id="embed-form" novalidate>
        <label for="embed-link">Signed embed link</label>
        <input id="embed-link" type="password" />
        <button id="render-embed-btn" type="submit">Render dashboard</button>
        <p id="embed-error" role="alert"></p>
      </form>
      <p id="embed-status" role="status"></p>
      <div id="embed-empty"><p>No dashboard rendered yet.</p></div>
      <div id="embed-stage" hidden></div>
    </main>`;
}

function submitForm() {
  document.getElementById('embed-form').dispatchEvent(new Event('submit', {
    bubbles: true,
    cancelable: true,
  }));
}

beforeEach(() => {
  localStorage.clear();
  buildSample();
});

describe('embedding SDK sample host app', () => {
  it('renders a valid signed dashboard frame, clears the pasted link, and reports load status', () => {
    const sample = initEmbedSample({ documentRef: document, windowRef: window });
    const input = document.getElementById('embed-link');
    const stage = document.getElementById('embed-stage');
    const empty = document.getElementById('embed-empty');
    const status = document.getElementById('embed-status');

    input.value = link;
    submitForm();

    const iframe = stage.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute('src')).toBe(link);
    expect(iframe.getAttribute('title')).toBe('Authorized Litabase dashboard');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(new URL(iframe.getAttribute('src')).search).toBe('');
    expect(new URL(iframe.getAttribute('src')).hash).toBe(`#${token}`);
    expect(input.value).toBe('');
    expect(empty.hidden).toBe(true);
    expect(stage.hidden).toBe(false);
    expect(status.textContent).toBe('Loading authorized dashboard…');
    expect(JSON.stringify(localStorage)).not.toContain(token);
    expect(document.getElementById('embed-error').textContent).toBe('');

    iframe.dispatchEvent(new Event('load'));
    expect(status.textContent).toBe('Dashboard frame loaded.');
    sample.destroy();
    expect(stage.querySelector('iframe')).toBeNull();
  });

  it('validates empty and malformed links and keeps the current dashboard on failure', () => {
    const sample = initEmbedSample({ documentRef: document, windowRef: window });
    const input = document.getElementById('embed-link');
    const error = document.getElementById('embed-error');
    const stage = document.getElementById('embed-stage');

    submitForm();
    expect(error.textContent).toBe('Paste a signed embed link to render a dashboard.');
    expect(stage.querySelector('iframe')).toBeNull();

    input.value = link;
    submitForm();
    const firstFrame = stage.querySelector('iframe');
    expect(firstFrame).not.toBeNull();

    input.value = `https://litabase.example.com/embed/${grantId}/${dashboardId}?token=leak#${token}`;
    submitForm();
    expect(error.textContent).toContain('query parameters');
    expect(stage.querySelector('iframe')).toBe(firstFrame);
    expect(input.value).not.toBe('');

    input.value = link.split('#')[0];
    submitForm();
    expect(error.textContent).toContain('missing its capability token');
    expect(stage.querySelector('iframe')).toBe(firstFrame);
    sample.destroy();
  });
});
