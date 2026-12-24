// Litabase browser embedding SDK. Zero-dependency ES module.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9._~-]+$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_TOKEN_LENGTH = 2048;
const MAX_LINK_LENGTH = 4096;
const DEFAULT_TITLE = 'Litabase dashboard';
const DEFAULT_HEIGHT = 640;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 5000;
const ELEMENT_NAME = 'litabase-dashboard';

export const EMBED_SDK_VERSION = '1.0.0';
export const LITABASE_EMBED_ELEMENT = ELEMENT_NAME;

export class EmbedSdkError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmbedSdkError';
  }
}

function normalizeBaseUrl(value) {
  if (typeof value !== 'string') {
    throw new EmbedSdkError('Litabase base URL must be an absolute HTTPS URL.');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new EmbedSdkError('Litabase base URL must be an absolute HTTPS URL.');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new EmbedSdkError('Litabase base URL must be an origin without a path, query, or fragment.');
  }
  const localHttp = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) {
    throw new EmbedSdkError('Litabase base URL must use HTTPS.');
  }
  return url.origin;
}

function normalizeId(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new EmbedSdkError(`${label} must be a valid embed UUID.`);
  }
  return value.toLowerCase();
}

function normalizeToken(value) {
  if (typeof value !== 'string' || value.length === 0 ||
      value.length > MAX_TOKEN_LENGTH || !TOKEN.test(value)) {
    throw new EmbedSdkError('Embed capability token is invalid.');
  }
  return value;
}

function targetFromParts({ baseUrl, grantId, dashboardId, token }) {
  const origin = normalizeBaseUrl(baseUrl);
  const grant = normalizeId(grantId, 'Grant ID');
  const dashboard = normalizeId(dashboardId, 'Dashboard ID');
  const capability = normalizeToken(token);
  return {
    baseUrl: origin,
    grantId: grant,
    dashboardId: dashboard,
    href: `${origin}/embed/${grant}/${dashboard}#${capability}`,
  };
}

export function parseSignedEmbedLink(link) {
  if (typeof link !== 'string' || !link.trim() || link.length > MAX_LINK_LENGTH) {
    throw new EmbedSdkError('Paste a signed embed link from Litabase.');
  }
  let url;
  try {
    url = new URL(link.trim());
  } catch {
    throw new EmbedSdkError('Signed embed link must be a valid URL.');
  }
  if (url.username || url.password) {
    throw new EmbedSdkError('Signed embed link must not include credentials.');
  }
  if (url.search) {
    throw new EmbedSdkError('Signed embed link must not include query parameters.');
  }
  const baseUrl = normalizeBaseUrl(url.origin);
  const match = /^\/embed\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/?$/i.exec(url.pathname);
  if (!match) {
    throw new EmbedSdkError('Signed embed link must point to /embed/<grant>/<dashboard>.');
  }
  if (!url.hash.startsWith('#') || url.hash.length < 2) {
    throw new EmbedSdkError('Signed embed link is missing its capability token.');
  }
  return targetFromParts({
    baseUrl,
    grantId: match[1],
    dashboardId: match[2],
    token: url.hash.slice(1),
  });
}

export function buildEmbedUrl(options = {}) {
  return targetFromParts(options).href;
}

function resolveTarget(options = {}) {
  const linkProvided = options.link !== undefined && options.link !== null;
  const structuredProvided = ['baseUrl', 'grantId', 'dashboardId', 'token']
    .some(key => options[key] !== undefined && options[key] !== null);
  if (linkProvided && structuredProvided) {
    throw new EmbedSdkError('Provide either link or baseUrl, grantId, dashboardId, and token.');
  }
  if (linkProvided) {
    if (typeof options.link !== 'string') {
      throw new EmbedSdkError('Paste a signed embed link from Litabase.');
    }
    return parseSignedEmbedLink(options.link);
  }
  const missing = ['baseUrl', 'grantId', 'dashboardId', 'token']
    .filter(key => options[key] === undefined || options[key] === null || options[key] === '');
  if (missing.length) {
    throw new EmbedSdkError('Provide a signed embed link or all of baseUrl, grantId, dashboardId, and token.');
  }
  return targetFromParts(options);
}

function normalizeTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  return title ? title.slice(0, 200) : DEFAULT_TITLE;
}

function normalizeHeight(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_HEIGHT;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(numeric) || numeric < MIN_HEIGHT || numeric > MAX_HEIGHT) {
    throw new EmbedSdkError(`height must be an integer between ${MIN_HEIGHT} and ${MAX_HEIGHT} pixels.`);
  }
  return numeric;
}

function normalizeLoading(value) {
  if (value === undefined || value === null || value === '') return 'eager';
  if (value !== 'eager' && value !== 'lazy') {
    throw new EmbedSdkError('loading must be "eager" or "lazy".');
  }
  return value;
}

export function mountDashboard(target, options = {}) {
  if (!target || typeof target.replaceChildren !== 'function' || !target.ownerDocument) {
    throw new EmbedSdkError('Embed target must be an element.');
  }
  options ??= {};
  const config = resolveTarget(options);
  const title = normalizeTitle(options.title);
  const height = normalizeHeight(options.height);
  const loading = normalizeLoading(options.loading);
  const documentRef = target.ownerDocument;
  const iframe = documentRef.createElement('iframe');

  iframe.className = 'litabase-embed-frame';
  iframe.setAttribute('src', config.href);
  iframe.setAttribute('title', title);
  iframe.setAttribute('width', '100%');
  iframe.setAttribute('height', String(height));
  iframe.setAttribute('frameborder', '0');
  iframe.setAttribute('loading', loading);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  iframe.style.display = 'block';
  iframe.style.width = '100%';
  iframe.style.height = `${height}px`;
  iframe.style.border = '0';
  iframe.style.background = 'transparent';

  let destroyed = false;
  const handleLoad = event => {
    if (destroyed) return;
    const detail = { grantId: config.grantId, dashboardId: config.dashboardId };
    const EventCtor = documentRef.defaultView?.CustomEvent || CustomEvent;
    target.dispatchEvent(new EventCtor('litabase-load', {
      bubbles: true,
      composed: true,
      detail,
    }));
    if (typeof options.onLoad === 'function') options.onLoad(event, detail);
  };
  iframe.addEventListener('load', handleLoad);
  target.replaceChildren(iframe);

  return {
    iframe,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      iframe.removeEventListener('load', handleLoad);
      iframe.remove();
    },
  };
}

const BaseElement = typeof HTMLElement === 'undefined' ? class {} : HTMLElement;

export class LitabaseDashboardElement extends BaseElement {
  static get observedAttributes() {
    return ['link', 'base-url', 'grant-id', 'dashboard-id', 'token', 'title', 'height', 'loading'];
  }

  #mounted = null;

  get iframe() {
    return this.#mounted?.iframe || null;
  }

  get link() { return this.getAttribute('link') || ''; }
  set link(value) { this.#reflect('link', value); }

  get baseUrl() { return this.getAttribute('base-url') || ''; }
  set baseUrl(value) { this.#reflect('base-url', value); }

  get grantId() { return this.getAttribute('grant-id') || ''; }
  set grantId(value) { this.#reflect('grant-id', value); }

  get dashboardId() { return this.getAttribute('dashboard-id') || ''; }
  set dashboardId(value) { this.#reflect('dashboard-id', value); }

  get token() { return this.getAttribute('token') || ''; }
  set token(value) { this.#reflect('token', value); }

  get title() { return this.getAttribute('title') || ''; }
  set title(value) { this.#reflect('title', value); }

  get height() { return this.getAttribute('height') || ''; }
  set height(value) { this.#reflect('height', value); }

  get loading() { return this.getAttribute('loading') || ''; }
  set loading(value) { this.#reflect('loading', value); }

  #reflect(name, value) {
    if (value === null || value === undefined) this.removeAttribute(name);
    else this.setAttribute(name, String(value));
  }

  connectedCallback() {
    this.#render();
  }

  disconnectedCallback() {
    this.#teardown();
  }

  attributeChangedCallback(_name, oldValue, newValue) {
    if (oldValue === newValue || !this.isConnected) return;
    this.#render();
  }

  #readOptions() {
    const link = this.getAttribute('link');
    const parts = {
      baseUrl: this.getAttribute('base-url'),
      grantId: this.getAttribute('grant-id'),
      dashboardId: this.getAttribute('dashboard-id'),
      token: this.getAttribute('token'),
    };
    const hasLink = link !== null && link !== '';
    const hasStructured = Object.values(parts)
      .some(value => value !== null && value !== '');
    if (!hasLink && !hasStructured) return null;
    if (hasLink && hasStructured) {
      throw new EmbedSdkError('Use either link or base-url, grant-id, dashboard-id, and token.');
    }
    return {
      ...(hasLink ? { link } : parts),
      title: this.getAttribute('title') || undefined,
      height: this.getAttribute('height') || undefined,
      loading: this.getAttribute('loading') || undefined,
    };
  }

  #render() {
    this.#teardown();
    let options;
    try {
      options = this.#readOptions();
    } catch (error) {
      this.#showError(error);
      return;
    }
    if (!options) {
      this.replaceChildren();
      return;
    }
    try {
      this.#mounted = mountDashboard(this, options);
    } catch (error) {
      this.#showError(error);
    }
  }

  #teardown() {
    if (!this.#mounted) return;
    this.#mounted.destroy();
    this.#mounted = null;
  }

  #showError(error) {
    const message = error instanceof EmbedSdkError
      ? error.message
      : 'Unable to mount this Litabase dashboard.';
    const documentRef = this.ownerDocument;
    const alert = documentRef.createElement('p');
    alert.className = 'litabase-embed-error';
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    this.replaceChildren(alert);
    const EventCtor = documentRef.defaultView?.CustomEvent || CustomEvent;
    this.dispatchEvent(new EventCtor('litabase-error', {
      bubbles: true,
      composed: true,
      detail: { message },
    }));
  }
}

export function registerEmbedElement(registry = typeof customElements !== 'undefined' ? customElements : null) {
  if (!registry || registry.get(ELEMENT_NAME)) return false;
  registry.define(ELEMENT_NAME, LitabaseDashboardElement);
  return true;
}

registerEmbedElement();
