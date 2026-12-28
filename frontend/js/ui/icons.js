// ===== Icon Set =====
// Authored stroke icons rendered as inline SVG so product controls do not
// depend on Unicode glyphs or emoji stand-ins.

const NS = 'http://www.w3.org/2000/svg';

const SHAPES = {
  logo: [
    ['path', { d: 'M12 2.75 21.25 12 12 21.25 2.75 12 12 2.75Z' }],
    ['path', { d: 'M12 8.25 15.75 12 12 15.75 8.25 12 12 8.25Z' }],
  ],
  sun: [
    ['circle', { cx: 12, cy: 12, r: 4 }],
    ['path', { d: 'M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77' }],
  ],
  moon: [
    ['path', { d: 'M20 15.2A8.5 8.5 0 0 1 8.8 4a8.5 8.5 0 1 0 11.2 11.2Z' }],
  ],
  menu: [
    ['path', { d: 'M4 7h16M4 12h16M4 17h16' }],
  ],
  close: [
    ['path', { d: 'm6 6 12 12M18 6 6 18' }],
  ],
  chevron: [
    ['path', { d: 'm6 9 6 6 6-6' }],
  ],
  more: [
    ['circle', { cx: 5, cy: 12, r: 1.25 }],
    ['circle', { cx: 12, cy: 12, r: 1.25 }],
    ['circle', { cx: 19, cy: 12, r: 1.25 }],
  ],
  table: [
    ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }],
    ['path', { d: 'M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15' }],
  ],
  dashboard: [
    ['rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
    ['rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 }],
    ['rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 }],
    ['rect', { x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.5 }],
  ],
  editor: [
    ['path', { d: 'm8 8-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12' }],
  ],
  builder: [
    ['path', { d: 'M4 7h16M4 12h16M4 17h16' }],
    ['circle', { cx: 9, cy: 7, r: 2 }],
    ['circle', { cx: 15, cy: 12, r: 2 }],
    ['circle', { cx: 10, cy: 17, r: 2 }],
  ],
  query: [
    ['path', { d: 'M6 4.5h12a1 1 0 0 1 1 1V20l-7-4-7 4V5.5a1 1 0 0 1 1-1Z' }],
  ],
  model: [
    ['path', { d: 'm12 3 8 4-8 4-8-4 8-4Z' }],
    ['path', { d: 'm4 12 8 4 8-4M4 17l8 4 8-4' }],
  ],
  connection: [
    ['path', { d: 'M10 13a5 5 0 0 0 7.07 0l2-2a5 5 0 0 0-7.07-7.07l-1.15 1.15' }],
    ['path', { d: 'M14 11a5 5 0 0 0-7.07 0l-2 2a5 5 0 0 0 7.07 7.07l1.15-1.15' }],
  ],
  schedule: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M12 7v5l3.5 2' }],
  ],
  alert: [
    ['path', { d: 'M5 21V4M5 5h11l-2 4 2 4H5' }],
  ],
  agent: [
    ['rect', { x: 4, y: 7, width: 16, height: 12, rx: 3 }],
    ['path', { d: 'M12 7V4M9 16h6' }],
    ['circle', { cx: 12, cy: 3, r: 1 }],
    ['circle', { cx: 9, cy: 12.5, r: 1.25 }],
    ['circle', { cx: 15, cy: 12.5, r: 1.25 }],
  ],
  settings: [
    ['circle', { cx: 12, cy: 12, r: 3.25 }],
    ['path', { d: 'M12 2.75v3M12 18.25v3M2.75 12h3M18.25 12h3M5.46 5.46l2.12 2.12M16.42 16.42l2.12 2.12M18.54 5.46l-2.12 2.12M7.58 16.42l-2.12 2.12' }],
  ],
};

export function icon(name, { size = 18, className = '' } = {}) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-icon', name);
  svg.setAttribute('class', ['icon', className].filter(Boolean).join(' '));

  for (const [tag, attrs] of SHAPES[name] || []) {
    const shape = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      shape.setAttribute(key, String(value));
    }
    svg.appendChild(shape);
  }
  return svg;
}

export function setIcon(container, name) {
  if (!container) return null;
  const svg = icon(name);
  container.replaceChildren(svg);
  return svg;
}

export function hydrateIcons(root = document) {
  const isPlaceholder = element => element.tagName.toLowerCase() !== 'svg'
    && !element.querySelector('svg[data-icon]');
  const targets = [];
  if (root instanceof Element && root.matches('[data-icon]') && isPlaceholder(root)) {
    targets.push(root);
  }
  root.querySelectorAll?.('[data-icon]').forEach(element => {
    if (isPlaceholder(element)) targets.push(element);
  });
  for (const element of targets) {
    setIcon(element, element.dataset.icon);
  }
  return targets.length;
}

export const IconNames = Object.freeze(Object.keys(SHAPES));
