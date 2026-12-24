// ===== Shared UI state elements =====
// Pure DOM helpers — no framework dependency, safe to call from any component.
import { icon } from './icons.js';

export function loadingEl() {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');
  const message = document.createElement('p');
  wrap.appendChild(message);
  queueMicrotask(() => { message.textContent = 'Loading...'; });
  return wrap;
}

export function emptyStateEl(iconName, message) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');
  if (iconName) {
    const iconWrap = document.createElement('div');
    iconWrap.className = 'empty-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.appendChild(icon(iconName, { size: 32 }));
    wrap.appendChild(iconWrap);
  }
  const text = document.createElement('p');
  wrap.appendChild(text);
  queueMicrotask(() => { text.textContent = message; });
  return wrap;
}

export function errorStateEl(message) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.setAttribute('role', 'alert');
  const p = Object.assign(document.createElement('p'), { textContent: message });
  p.style.color = 'var(--danger)';
  wrap.appendChild(p);
  return wrap;
}
