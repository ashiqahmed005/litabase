import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EMBED_SDK_VERSION,
  EmbedSdkError,
  LITABASE_EMBED_ELEMENT,
  LitabaseDashboardElement,
  buildEmbedUrl,
  mountDashboard,
  parseSignedEmbedLink,
} from '../../sdk/litabase-embed.js';

const grantId = '11111111-1111-4111-8111-111111111111';
const dashboardId = '22222222-2222-4222-8222-222222222222';
const token = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature';
const baseUrl = 'https://litabase.example.com';
const link = `${baseUrl}/embed/${grantId}/${dashboardId}#${token}`;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('embedding SDK link validation', () => {
  it('parses and canonicalizes a signed embed link without moving the token into the query', () => {
    expect(EMBED_SDK_VERSION).toBe('1.0.0');
    const parsed = parseSignedEmbedLink(`${baseUrl}/embed/${grantId}/${dashboardId}/#${token}`);
    expect(parsed).toEqual({
      baseUrl,
      grantId,
      dashboardId,
      href: link,
    });
    const url = new URL(parsed.href);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#${token}`);
    expect(url.pathname).toBe(`/embed/${grantId}/${dashboardId}`);
  });

  it('builds the same URL from structured credentials and permits localhost development origins', () => {
    expect(buildEmbedUrl({ baseUrl, grantId, dashboardId, token })).toBe(link);
    expect(buildEmbedUrl({
      baseUrl: 'http://localhost:5173',
      grantId,
      dashboardId,
      token,
    })).toBe(`http://localhost:5173/embed/${grantId}/${dashboardId}#${token}`);
  });

  it.each([
    [`http://litabase.example.com/embed/${grantId}/${dashboardId}#${token}`, 'HTTPS'],
    [`${baseUrl}/embed/${grantId}/${dashboardId}?token=${token}`, 'query parameters'],
    [`${baseUrl}/embed/${grantId}/not-a-dashboard#${token}`, '/embed/<grant>/<dashboard>'],
    [`${baseUrl}/embed/${grantId}/${dashboardId}`, 'missing its capability token'],
    [`${baseUrl}/embed/${grantId}/${dashboardId}#bad token`, 'capability token is invalid'],
    [`${baseUrl}/embed/${grantId}/${dashboardId}#${token}?leak=1`, 'capability token is invalid'],
    [`https://user:secret@litabase.example.com/embed/${grantId}/${dashboardId}#${token}`, 'credentials'],
  ])('rejects unsafe or malformed links without echoing the token: %s', (candidate, message) => {
    let error;
    try {
      parseSignedEmbedLink(candidate);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EmbedSdkError);
    expect(error.message).toContain(message);
    expect(error.message).not.toContain(token);
    expect(error.message).not.toContain('secret');
  });
});

function dispatchFrameMessage(iframe, data, options = {}) {
  window.dispatchEvent(new MessageEvent('message', {
    data: { grantId, dashboardId, ...data },
    origin: options.origin ?? baseUrl,
    source: options.source ?? iframe.contentWindow,
  }));
}

describe('mountDashboard', () => {
  it('mounts a sandboxed, no-referrer iframe and reports verified ready details', () => {
    const target = document.createElement('div');
    document.body.append(target);
    target.textContent = 'Replace me';
    const onLoad = vi.fn();
    const events = [];
    target.addEventListener('litabase-load', event => events.push(event.detail));

    const mounted = mountDashboard(target, {
      link,
      title: 'Revenue dashboard',
      height: 720,
      loading: 'lazy',
      onLoad,
    });

    const { iframe } = mounted;
    expect(target.textContent).toBe('');
    expect(iframe).toBe(target.querySelector('iframe'));
    expect(iframe.getAttribute('src')).toBe(link);
    expect(iframe.getAttribute('title')).toBe('Revenue dashboard');
    expect(iframe.getAttribute('loading')).toBe('lazy');
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(iframe.getAttribute('height')).toBe('720');
    expect(iframe.style.height).toBe('720px');
    expect(iframe.getAttribute('src')).not.toContain('?');

    iframe.dispatchEvent(new Event('load'));
    expect(events).toEqual([]);
    expect(onLoad).not.toHaveBeenCalled();

    dispatchFrameMessage(iframe, { type: 'litabase-embed-ready' }, { origin: 'https://evil.example.com' });
    dispatchFrameMessage(iframe, { type: 'litabase-embed-ready' }, { source: window });
    dispatchFrameMessage(iframe, { type: 'litabase-embed-ready', dashboardId: '33333333-3333-4333-8333-333333333333' });
    expect(events).toEqual([]);
    expect(onLoad).not.toHaveBeenCalled();

    dispatchFrameMessage(iframe, { type: 'litabase-embed-ready' });
    expect(events).toEqual([{ grantId, dashboardId }]);
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onLoad.mock.calls[0][1]).toEqual({ grantId, dashboardId });

    mounted.destroy();
    expect(target.querySelector('iframe')).toBeNull();
    dispatchFrameMessage(iframe, { type: 'litabase-embed-ready' });
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it('reports an error when a frame loads without the embed shell handshake and forwards verified shell errors', () => {
    vi.useFakeTimers();
    try {
      const target = document.createElement('div');
      document.body.append(target);
      const onError = vi.fn();
      const errors = [];
      target.addEventListener('litabase-error', event => errors.push(event.detail));

      const mounted = mountDashboard(target, { link, onError });
      mounted.iframe.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(499);
      expect(errors).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(errors).toEqual([{
        grantId,
        dashboardId,
        message: 'Unable to load this embedded dashboard.',
      }]);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][1]).toEqual(errors[0]);
      mounted.destroy();

      const secondTarget = document.createElement('div');
      document.body.append(secondTarget);
      const secondErrors = [];
      secondTarget.addEventListener('litabase-error', event => secondErrors.push(event.detail));
      const second = mountDashboard(secondTarget, { link });
      dispatchFrameMessage(second.iframe, {
        type: 'litabase-embed-error',
        message: 'Invalid or expired embed capability',
      });
      expect(secondErrors).toEqual([{
        grantId,
        dashboardId,
        message: 'Invalid or expired embed capability',
      }]);
      second.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('pins allowed Litabase origins when configured', () => {
    const target = document.createElement('div');
    document.body.append(target);

    expect(() => mountDashboard(target, {
      link,
      allowedOrigins: ['https://other.example.com'],
    })).toThrow('origin is not allowed');
    expect(() => mountDashboard(target, { link, allowedOrigins: [] })).toThrow('non-empty array');
    expect(() => mountDashboard(target, {
      link,
      allowedOrigins: ['http://litabase.example.com'],
    })).toThrow('valid Litabase origins');
    expect(target.children).toHaveLength(0);

    const mounted = mountDashboard(target, { link, allowedOrigins: [baseUrl] });
    expect(mounted.iframe.getAttribute('src')).toBe(link);
    mounted.destroy();
  });

  it('accepts structured credentials and rejects ambiguous or invalid options before replacing content', () => {
    const target = document.createElement('div');
    target.textContent = 'Existing content';
    document.body.append(target);

    expect(() => mountDashboard(target, {
      link,
      baseUrl,
      grantId,
      dashboardId,
      token,
    })).toThrow('Provide either link');
    expect(() => mountDashboard(target, { link })).not.toThrow();
    expect(target.querySelector('iframe')).not.toBeNull();

    const second = document.createElement('div');
    second.textContent = 'Keep this';
    expect(() => mountDashboard(second, {
      baseUrl,
      grantId,
      dashboardId,
      token: 'bad token',
    })).toThrow('capability token is invalid');
    expect(second.textContent).toBe('Keep this');
    expect(() => mountDashboard(second, { baseUrl, grantId, dashboardId })).toThrow('Provide a signed embed link');
    expect(() => mountDashboard(second, { link, height: 40 })).toThrow('height must be an integer');
    expect(() => mountDashboard(second, { link, loading: 'fast' })).toThrow('loading must be');
    expect(() => mountDashboard(null, { link })).toThrow('Embed target must be an element');
  });
});

describe('litabase-dashboard custom element', () => {
  it('mounts and updates from attributes and exposes the mounted iframe', () => {
    const element = document.createElement(LITABASE_EMBED_ELEMENT);
    expect(element).toBeInstanceOf(LitabaseDashboardElement);
    element.setAttribute('link', link);
    element.setAttribute('title', 'Signed dashboard');
    element.setAttribute('height', '800');
    document.body.append(element);

    const iframe = element.iframe;
    expect(iframe).toBe(element.querySelector('iframe'));
    expect(iframe.getAttribute('src')).toBe(link);
    expect(iframe.getAttribute('title')).toBe('Signed dashboard');
    expect(iframe.getAttribute('height')).toBe('800');

    const structured = document.createElement(LITABASE_EMBED_ELEMENT);
    structured.baseUrl = baseUrl;
    structured.grantId = grantId;
    structured.dashboardId = dashboardId;
    structured.token = token;
    structured.loading = 'lazy';
    document.body.append(structured);
    expect(structured.iframe.getAttribute('src')).toBe(link);
    expect(structured.iframe.getAttribute('loading')).toBe('lazy');

    element.title = 'Updated dashboard';
    element.height = '900';
    element.loading = 'lazy';
    expect(element.iframe).toBe(iframe);
    expect(iframe.getAttribute('title')).toBe('Updated dashboard');
    expect(iframe.getAttribute('height')).toBe('900');
    expect(iframe.style.height).toBe('900px');
    expect(iframe.getAttribute('loading')).toBe('lazy');
    expect(element.querySelectorAll('iframe')).toHaveLength(1);

    element.allowedOrigins = 'https://other.example.com';
    expect(element.iframe).toBeNull();
    expect(element.querySelector('[role="alert"]').textContent).toContain('origin is not allowed');
    element.allowedOrigins = baseUrl;
    expect(element.iframe).not.toBeNull();
    const pinnedFrame = element.iframe;

    element.link = `${baseUrl}/embed/${grantId}/${dashboardId}#renewed-token`;
    expect(element.iframe).not.toBe(pinnedFrame);
    expect(element.iframe.getAttribute('src')).toContain('#renewed-token');
    expect(element.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('renders an accessible, token-free fallback and emits litabase-error for invalid configuration', () => {
    const element = document.createElement(LITABASE_EMBED_ELEMENT);
    const errors = [];
    element.addEventListener('litabase-error', event => errors.push(event.detail));
    const badToken = 'secret?token=leak';
    element.setAttribute('link', `${baseUrl}/embed/${grantId}/${dashboardId}#${badToken}`);
    document.body.append(element);

    expect(element.iframe).toBeNull();
    expect(element.querySelector('iframe')).toBeNull();
    const alert = element.querySelector('[role="alert"]');
    expect(alert.textContent).toContain('capability token is invalid');
    expect(alert.textContent).not.toContain(badToken);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).not.toContain(badToken);

    element.removeAttribute('link');
    element.setAttribute('base-url', baseUrl);
    element.setAttribute('grant-id', grantId);
    element.setAttribute('dashboard-id', dashboardId);
    element.setAttribute('token', token);
    element.setAttribute('link', link);
    expect(element.querySelector('[role="alert"]').textContent).toContain('Use either link');

    const empty = document.createElement(LITABASE_EMBED_ELEMENT);
    document.body.append(empty);
    expect(empty.children).toHaveLength(0);
    expect(empty.iframe).toBeNull();
  });
});
