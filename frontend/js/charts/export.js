function sanitizeFilename(name, extension) {
  const base = String(name || 'chart')
    .trim()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'chart';
  return `${base}.${extension}`;
}

function csvCell(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function rowsToCsv(columns, rows) {
  const safeColumns = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const lines = [safeColumns.map(csvCell).join(',')];
  for (const row of safeRows) {
    const cells = Array.isArray(row) ? row : [];
    lines.push(safeColumns.map((_, index) => csvCell(cells[index])).join(','));
  }
  return lines.join('\r\n');
}

function download(blob, filename) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function themeSurface() {
  if (typeof getComputedStyle === 'undefined') return '#ffffff';
  return getComputedStyle(document.documentElement).getPropertyValue('--chart-surface').trim() || '#ffffff';
}

export function exportCsv(columns, rows, name = 'chart') {
  const csv = `\uFEFF${rowsToCsv(columns, rows)}`;
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), sanitizeFilename(name, 'csv'));
  return csv;
}

export function serializeSvg(svg) {
  if (!svg) return '';
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!clone.getAttribute('width')) clone.setAttribute('width', '720');
  if (!clone.getAttribute('height')) clone.setAttribute('height', '360');
  const background = clone.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
  background.setAttribute('x', '0');
  background.setAttribute('y', '0');
  background.setAttribute('width', '100%');
  background.setAttribute('height', '100%');
  background.setAttribute('fill', themeSurface());
  clone.insertBefore(background, clone.firstChild);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`;
}

export function exportSvg(host, name = 'chart') {
  if (!host) return false;
  const svg = host.querySelector('.chart-visual svg');
  if (svg) {
    const markup = serializeSvg(svg);
    download(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), sanitizeFilename(name, 'svg'));
    return true;
  }
  const canvas = host.querySelector('canvas');
  if (!canvas || typeof canvas.toDataURL !== 'function') return false;
  const png = canvas.toDataURL('image/png');
  const width = canvas.width || 720;
  const height = canvas.height || 360;
  const markup = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="${themeSurface()}"/><image href="${png}" width="${width}" height="${height}"/></svg>`;
  download(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), sanitizeFilename(name, 'svg'));
  return true;
}

function canvasPngBlob(canvas, background) {
  return new Promise((resolve, reject) => {
    const out = document.createElement('canvas');
    out.width = canvas.width || canvas.clientWidth || 720;
    out.height = canvas.height || canvas.clientHeight || 360;
    const ctx = out.getContext('2d');
    if (!ctx) return reject(new Error('Canvas export is unavailable'));
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    out.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not export PNG')), 'image/png');
  });
}

function svgPngBlob(svg, background) {
  return new Promise((resolve, reject) => {
    const markup = serializeSvg(svg);
    const image = new Image();
    image.onload = () => {
      try {
        const out = document.createElement('canvas');
        out.width = 1440;
        out.height = 720;
        const ctx = out.getContext('2d');
        if (!ctx) return reject(new Error('Canvas export is unavailable'));
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, out.width, out.height);
        ctx.drawImage(image, 0, 0, out.width, out.height);
        out.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not export PNG')), 'image/png');
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error('Could not render SVG for PNG export'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

export async function exportPng(host, name = 'chart') {
  if (!host) return false;
  const background = themeSurface();
  const svg = host.querySelector('.chart-visual svg');
  if (svg) {
    const blob = await svgPngBlob(svg, background);
    download(blob, sanitizeFilename(name, 'png'));
    return true;
  }
  const canvas = host.querySelector('canvas');
  if (!canvas) return false;
  const blob = await canvasPngBlob(canvas, background);
  download(blob, sanitizeFilename(name, 'png'));
  return true;
}

export { sanitizeFilename };
