import { h } from '../core/dom.js';
import { formatNumber } from './format.js';
import { boxSeries, extractChartData, matrixSeries, sankeySeries } from './data.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null) continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function truncate(text, max = 18) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatted(value, config) {
  return formatNumber(value, config.numberFormat, config.currencyCode, config.unit);
}

function hexLuminance(color) {
  const value = String(color || '').trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (!match) return null;
  const hex = match[1].length === 3
    ? match[1].split('').map(char => char + char).join('')
    : match[1];
  const channels = [0, 2, 4].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map(channel =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastText(color, theme) {
  const luminance = hexLuminance(color);
  if (luminance == null) return theme.text;
  return luminance > 0.42 ? '#151b26' : '#ffffff';
}

function interactiveGroup(attrs, onActivate) {
  const group = el('g', {
    ...attrs,
    tabindex: onActivate ? 0 : null,
    role: onActivate ? 'button' : null,
    style: onActivate ? 'cursor: pointer; outline: none;' : null,
  });
  if (onActivate) {
    group.addEventListener('click', onActivate);
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onActivate(event);
      }
    });
  }
  return group;
}

function emptyVisual(message) {
  return h('div', { class: 'chart-visual-empty', role: 'status' }, message);
}

function makeSvg(label, theme) {
  const svg = el('svg', {
    viewBox: '0 0 720 360',
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': label,
    class: 'chart-svg',
  });
  svg.appendChild(el('rect', { x: 0, y: 0, width: 720, height: 360, fill: theme.surface, opacity: 0 }));
  return svg;
}

function addReferenceLine(svg, { x1, x2, y, label, theme }) {
  svg.appendChild(el('line', {
    x1, x2, y1: y, y2: y, stroke: theme.subtext, 'stroke-width': 1.5,
    'stroke-dasharray': '6 5', class: 'chart-reference-line',
  }));
  if (label) {
    svg.appendChild(el('text', {
      x: x2, y: Math.max(14, y - 7), 'text-anchor': 'end', fill: theme.subtext,
      'font-size': 12, 'font-weight': 600, class: 'chart-reference-label',
    }, label));
  }
}

function valueTicks(min, max, count = 4) {
  if (!(Number.isFinite(min) && Number.isFinite(max))) return [0];
  if (min === max) return [min];
  const range = max - min;
  const rawStep = range / Math.max(1, count);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const candidates = [1, 2, 5, 10];
  const nice = candidates.reduce((best, candidate) =>
    Math.abs(candidate - normalized) < Math.abs(best - normalized) ? candidate : best, 10);
  const step = nice * magnitude;
  const start = Math.ceil((min - step * 1e-9) / step) * step;
  const ticks = [];
  for (let value = start; value <= max + step * 1e-9; value += step) {
    ticks.push(Number(value.toFixed(10)));
  }
  return ticks.length ? ticks : [min, max];
}

function renderHeatmap(context) {
  const { type, columns, rows, config, theme } = context;
  const matrix = matrixSeries(columns, rows, config.xColumn, config.rowColumn, config.valueColumn);
  if (!matrix || !matrix.cells.length || !matrix.xLabels.length || !matrix.rowLabels.length) {
    return emptyVisual('This heatmap needs a column label, a row label, and a numeric value column.');
  }
  const finite = matrix.cells.map(cell => cell.value).filter(value => value != null);
  if (!finite.length) return emptyVisual('No numeric values were returned for this heatmap.');
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const diverging = min < 0 && max > 0;
  const absMax = Math.max(Math.abs(min), Math.abs(max), 1);
  const label = `${context.label}: ${matrix.rowLabels.length} rows by ${matrix.xLabels.length} columns`;
  const svg = makeSvg(label, theme);
  const left = 118;
  const top = 18;
  const right = 22;
  const bottom = 64;
  const width = 720 - left - right;
  const height = 360 - top - bottom;
  const cellWidth = width / matrix.xLabels.length;
  const cellHeight = height / matrix.rowLabels.length;

  const colorFor = value => {
    if (value == null) return theme.grid;
    if (diverging) {
      if (value === 0) return theme.diverging.neutral;
      const token = value < 0 ? theme.diverging.negative : theme.diverging.positive;
      return token;
    }
    const ratio = max === min ? 1 : (value - min) / (max - min);
    const index = Math.min(theme.sequential.length - 1, Math.max(0, Math.floor(ratio * theme.sequential.length)));
    return theme.sequential[index];
  };

  matrix.xLabels.forEach((xLabel, columnIndex) => {
    const x = left + columnIndex * cellWidth + cellWidth / 2;
    svg.appendChild(el('text', {
      x, y: top + height + 18, 'text-anchor': 'end', fill: theme.subtext, 'font-size': 11,
      transform: `rotate(-28 ${x} ${top + height + 18})`,
    }, truncate(xLabel, 14)));
  });
  matrix.rowLabels.forEach((rowLabel, rowIndex) => {
    svg.appendChild(el('text', {
      x: left - 10, y: top + rowIndex * cellHeight + cellHeight / 2 + 4,
      'text-anchor': 'end', fill: theme.text, 'font-size': 12,
    }, truncate(rowLabel, 16)));
  });

  for (const cell of matrix.cells) {
    const columnIndex = matrix.xLabels.indexOf(cell.x);
    const rowIndex = matrix.rowLabels.indexOf(cell.y);
    const x = left + columnIndex * cellWidth;
    const y = top + rowIndex * cellHeight;
    const fill = colorFor(cell.value);
    const opacity = diverging && cell.value != null
      ? 1 - 0.45 * (1 - Math.min(1, Math.abs(cell.value) / absMax))
      : 1;
    const group = interactiveGroup({
      class: 'chart-mark chart-mark--heatmap',
      'data-label': cell.x,
      'data-row': cell.y,
      'aria-label': `${cell.x}, ${cell.y}: ${cell.value == null ? 'no data' : formatted(cell.value, config)}`,
    }, context.onPoint ? () => context.onPoint({
      label: cell.x,
      value: cell.value,
      index: rowIndex * matrix.xLabels.length + columnIndex,
      xCol: config.xColumn,
      yCol: config.valueColumn,
      datasetIndex: 0,
      filters: [{ column: config.rowColumn, value: cell.y }],
    }) : null);
    group.appendChild(el('rect', {
      x: x + 1.5, y: y + 1.5, width: Math.max(1, cellWidth - 3), height: Math.max(1, cellHeight - 3),
      rx: 4, fill, 'fill-opacity': opacity, stroke: theme.surface, 'stroke-width': 1,
    }));
    if (cellWidth > 46 && cellHeight > 24 && cell.value != null) {
      group.appendChild(el('text', {
        x: x + cellWidth / 2, y: y + cellHeight / 2 + 4, 'text-anchor': 'middle',
        fill: contrastText(fill, theme), 'font-size': 11, 'font-weight': 600,
        'pointer-events': 'none',
      }, truncate(formatted(cell.value, config), 10)));
    }
    group.appendChild(el('title', {}, `${cell.x} · ${cell.y}: ${cell.value == null ? 'no data' : formatted(cell.value, config)}`));
    svg.appendChild(group);
  }

  const legendY = 338;
  const legendX = left;
  if (diverging) {
    const items = [
      [theme.diverging.negative, formatted(min, config)],
      [theme.diverging.neutral, '0'],
      [theme.diverging.positive, formatted(max, config)],
    ];
    items.forEach(([fill, text], index) => {
      svg.appendChild(el('rect', { x: legendX + index * 74, y: legendY - 10, width: 18, height: 10, rx: 2, fill }));
      svg.appendChild(el('text', { x: legendX + index * 74 + 24, y: legendY, fill: theme.subtext, 'font-size': 10 }, text));
    });
  } else {
    theme.sequential.forEach((fill, index) => {
      svg.appendChild(el('rect', { x: legendX + index * 26, y: legendY - 10, width: 24, height: 10, rx: 2, fill }));
    });
    svg.appendChild(el('text', { x: legendX + theme.sequential.length * 26 + 6, y: legendY, fill: theme.subtext, 'font-size': 10 },
      `${formatted(min, config)} – ${formatted(max, config)}`));
  }
  if (type === 'cohort_heatmap') {
    svg.appendChild(el('text', { x: 710, y: legendY, 'text-anchor': 'end', fill: theme.subtext, 'font-size': 10 },
      `cohort: ${config.rowColumn} · period: ${config.xColumn}`));
  }
  return svg;
}

function renderFunnel(context) {
  const { data, config, theme } = context;
  if (!data || !data.labels.length) return emptyVisual('No rows were returned for this funnel.');
  const items = data.labels.map((label, index) => ({
    label, value: data.values[index], index,
  })).filter(item => item.value != null && item.value >= 0);
  if (!items.length) return emptyVisual('No non-negative values were returned for this funnel.');
  const max = Math.max(...items.map(item => item.value), 1);
  const svg = makeSvg(`${context.label}: funnel with ${items.length} stages`, theme);
  const top = 18;
  const bottom = 22;
  const left = 90;
  const right = 90;
  const width = 720 - left - right;
  const rowHeight = (360 - top - bottom) / items.length;
  const gap = Math.min(8, rowHeight * 0.15);
  items.forEach((item, index) => {
    const y = top + index * rowHeight;
    const itemWidth = Math.max(16, (item.value / max) * width);
    const next = items[index + 1];
    const nextWidth = next ? Math.max(16, (next.value / max) * width) : itemWidth * 0.86;
    const xTop = left + (width - itemWidth) / 2;
    const xBottom = left + (width - nextWidth) / 2;
    const yBottom = y + rowHeight - gap;
    const fill = theme.colors[index % theme.colors.length];
    const group = interactiveGroup({
      class: 'chart-mark chart-mark--funnel',
      'data-label': item.label,
      'aria-label': `${item.label}: ${formatted(item.value, config)}`,
    }, context.onPoint ? () => context.onPoint({
      label: item.label, value: item.value, index: item.index,
      xCol: config.xColumn, yCol: config.yColumn, datasetIndex: 0,
    }) : null);
    group.appendChild(el('polygon', {
      points: `${xTop},${y + gap / 2} ${xTop + itemWidth},${y + gap / 2} ${xBottom + nextWidth},${yBottom} ${xBottom},${yBottom}`,
      fill, stroke: theme.surface, 'stroke-width': 1.5, rx: 3,
    }));
    group.appendChild(el('title', {}, `${item.label}: ${formatted(item.value, config)}`));
    svg.appendChild(group);
    svg.appendChild(el('text', {
      x: 10, y: y + rowHeight / 2 + 4, fill: theme.text, 'font-size': 12, 'font-weight': 600,
      'pointer-events': 'none',
    }, truncate(item.label, 12)));
    svg.appendChild(el('text', {
      x: 710, y: y + rowHeight / 2 + 4, 'text-anchor': 'end', fill: theme.subtext,
      'font-size': 12, 'font-variant-numeric': 'tabular-nums', 'pointer-events': 'none',
    }, formatted(item.value, config)));
  });
  return svg;
}

function layoutTreemap(items, x, y, width, height, vertical = true, out = []) {
  if (!items.length) return out;
  if (items.length === 1) {
    out.push({ ...items[0], x, y, width, height });
    return out;
  }
  const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
  let running = 0;
  let split = 1;
  for (let index = 0; index < items.length - 1; index += 1) {
    running += items[index].value;
    split = index + 1;
    if (running / total >= 0.5) break;
  }
  const ratio = running / total;
  if (vertical) {
    const firstWidth = width * ratio;
    layoutTreemap(items.slice(0, split), x, y, firstWidth, height, !vertical, out);
    layoutTreemap(items.slice(split), x + firstWidth, y, width - firstWidth, height, !vertical, out);
  } else {
    const firstHeight = height * ratio;
    layoutTreemap(items.slice(0, split), x, y, width, firstHeight, !vertical, out);
    layoutTreemap(items.slice(split), x, y + firstHeight, width, height - firstHeight, !vertical, out);
  }
  return out;
}

function renderTreemap(context) {
  const { data, config, theme } = context;
  if (!data || !data.labels.length) return emptyVisual('No rows were returned for this treemap.');
  const items = data.labels.map((label, index) => ({
    label, value: data.values[index], index,
  })).filter(item => item.value != null && item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (!items.length) return emptyVisual('No positive values were returned for this treemap.');
  const svg = makeSvg(`${context.label}: treemap with ${items.length} categories`, theme);
  const rects = layoutTreemap(items, 6, 6, 708, 348, true);
  rects.forEach((rect, index) => {
    const fill = theme.colors[index % theme.colors.length];
    const group = interactiveGroup({
      class: 'chart-mark chart-mark--treemap',
      'data-label': rect.label,
      'aria-label': `${rect.label}: ${formatted(rect.value, config)}`,
    }, context.onPoint ? () => context.onPoint({
      label: rect.label, value: rect.value, index: rect.index,
      xCol: config.xColumn, yCol: config.yColumn, datasetIndex: 0,
    }) : null);
    group.appendChild(el('rect', {
      x: rect.x + 1.5, y: rect.y + 1.5, width: Math.max(1, rect.width - 3), height: Math.max(1, rect.height - 3),
      rx: 5, fill, stroke: theme.surface, 'stroke-width': 1.5, opacity: 0.92,
    }));
    if (rect.width > 48 && rect.height > 26) {
      const textColor = contrastText(fill, theme);
      group.appendChild(el('text', {
        x: rect.x + 10, y: rect.y + 20, fill: textColor, 'font-size': 12, 'font-weight': 700,
        'pointer-events': 'none',
      }, truncate(rect.label, Math.max(4, Math.floor(rect.width / 7)))));
      if (rect.height > 44) {
        group.appendChild(el('text', {
          x: rect.x + 10, y: rect.y + 36, fill: textColor, 'font-size': 11,
          'font-variant-numeric': 'tabular-nums', 'pointer-events': 'none',
        }, formatted(rect.value, config)));
      }
    }
    group.appendChild(el('title', {}, `${rect.label}: ${formatted(rect.value, config)}`));
    svg.appendChild(group);
  });
  return svg;
}

function renderSankey(context) {
  const { columns, rows, config, theme } = context;
  const flow = sankeySeries(columns, rows, config.sourceColumn, config.targetColumn, config.valueColumn);
  if (!flow || !flow.links.length) {
    return emptyVisual('This Sankey diagram needs source, target, and positive numeric value columns.');
  }
  const svg = makeSvg(`${context.label}: ${flow.links.length} flows from ${flow.sources.length} sources to ${flow.targets.length} targets`, theme);
  const top = 20;
  const bottom = 20;
  const left = 128;
  const right = 128;
  const nodeWidth = 14;
  const usableHeight = 360 - top - bottom;
  const total = flow.links.reduce((sum, link) => sum + link.value, 0) || 1;
  const nodeMap = new Map();
  const layoutNodes = (names, side, totalsFor) => {
    const values = names.map(name => ({ name, total: totalsFor(name) }));
    const gaps = Math.max(0, values.length - 1) * 10;
    const scale = Math.max(0.0001, (usableHeight - gaps) / total);
    let cursor = top;
    for (const node of values) {
      const height = Math.max(6, node.total * scale);
      nodeMap.set(`${side}:${node.name}`, {
        ...node, x: side === 'source' ? left : 720 - right - nodeWidth,
        y: cursor, width: nodeWidth, height,
      });
      cursor += height + 10;
    }
  };
  const sourceTotal = name => flow.links.filter(link => link.source === name).reduce((sum, link) => sum + link.value, 0);
  const targetTotal = name => flow.links.filter(link => link.target === name).reduce((sum, link) => sum + link.value, 0);
  layoutNodes(flow.sources, 'source', sourceTotal);
  layoutNodes(flow.targets, 'target', targetTotal);
  const sourceOffsets = new Map(flow.sources.map(name => [name, nodeMap.get(`source:${name}`)?.y || top]));
  const targetOffsets = new Map(flow.targets.map(name => [name, nodeMap.get(`target:${name}`)?.y || top]));
  const linkScale = Math.min(...[...nodeMap.values()].map(node => node.total > 0 ? node.height / node.total : 1));
  const flowScale = Number.isFinite(linkScale) && linkScale > 0 ? linkScale : usableHeight / total;

  flow.links.forEach((link, index) => {
    const source = nodeMap.get(`source:${link.source}`);
    const target = nodeMap.get(`target:${link.target}`);
    if (!source || !target) return;
    const sourceY = sourceOffsets.get(link.source) + Math.max(0, link.value * flowScale) / 2;
    sourceOffsets.set(link.source, sourceOffsets.get(link.source) + Math.max(4, link.value * flowScale));
    const targetY = targetOffsets.get(link.target) + Math.max(0, link.value * flowScale) / 2;
    targetOffsets.set(link.target, targetOffsets.get(link.target) + Math.max(4, link.value * flowScale));
    const x1 = source.x + source.width;
    const x2 = target.x;
    const mid = (x1 + x2) / 2;
    const color = theme.colors[flow.sources.indexOf(link.source) % theme.colors.length];
    const strokeWidth = Math.max(2, link.value * flowScale);
    const group = interactiveGroup({
      class: 'chart-mark chart-mark--sankey',
      'data-label': link.source,
      'aria-label': `${link.source} to ${link.target}: ${formatted(link.value, config)}`,
    }, context.onPoint ? () => context.onPoint({
      label: link.source, value: link.value, index,
      xCol: config.sourceColumn, yCol: config.valueColumn, datasetIndex: 0,
      filters: [{ column: config.targetColumn, value: link.target }],
    }) : null);
    group.appendChild(el('path', {
      d: `M ${x1} ${sourceY} C ${mid} ${sourceY}, ${mid} ${targetY}, ${x2} ${targetY}`,
      fill: 'none', stroke: color, 'stroke-width': strokeWidth, 'stroke-opacity': 0.32,
      'stroke-linecap': 'round', class: 'sankey-link',
    }));
    group.appendChild(el('path', {
      d: `M ${x1} ${sourceY} C ${mid} ${sourceY}, ${mid} ${targetY}, ${x2} ${targetY}`,
      fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(12, strokeWidth),
    }));
    group.appendChild(el('title', {}, `${link.source} → ${link.target}: ${formatted(link.value, config)}`));
    svg.appendChild(group);
  });

  for (const node of nodeMap.values()) {
    const side = node.x < 360 ? 'source' : 'target';
    const fill = side === 'source'
      ? theme.colors[flow.sources.indexOf(node.name) % theme.colors.length]
      : theme.colors[(flow.sources.length + flow.targets.indexOf(node.name)) % theme.colors.length];
    svg.appendChild(el('rect', {
      x: node.x, y: node.y, width: node.width, height: node.height, rx: 3, fill,
    }));
    const labelX = side === 'source' ? node.x - 8 : node.x + node.width + 8;
    svg.appendChild(el('text', {
      x: labelX, y: node.y + node.height / 2 + 4,
      'text-anchor': side === 'source' ? 'end' : 'start',
      fill: theme.text, 'font-size': 11, 'font-weight': 600,
    }, truncate(`${node.name} (${formatted(node.total, config)})`, 18)));
  }
  return svg;
}

function renderBoxplot(context) {
  const { columns, rows, config, theme } = context;
  const xIndex = columns.indexOf(config.xColumn);
  const yIndex = columns.indexOf(config.yColumn);
  if (xIndex === -1 || yIndex === -1) {
    return emptyVisual('This box plot needs a category column and a numeric value column.');
  }
  const groups = boxSeries(rows, xIndex, yIndex);
  if (!groups.length) return emptyVisual('No numeric values were returned for this box plot.');
  const allValues = groups.flatMap(group => [group.min, group.max]);
  if (config.referenceValue != null) allValues.push(config.referenceValue);
  let min = Math.min(...allValues);
  let max = Math.max(...allValues);
  if (min === max) { min -= 1; max += 1; }
  const paddedMin = min < 0 ? min : Math.max(0, min - (max - min) * 0.08);
  const paddedMax = max + (max - min) * 0.08;
  const svg = makeSvg(`${context.label}: box plot with ${groups.length} groups`, theme);
  const left = 66;
  const right = 24;
  const top = 24;
  const bottom = 48;
  const width = 720 - left - right;
  const height = 360 - top - bottom;
  const ticks = valueTicks(paddedMin, paddedMax, 4);
  const axisMin = ticks.length > 1 ? Math.min(paddedMin, ticks[0]) : paddedMin;
  const axisMax = ticks.length > 1 ? Math.max(paddedMax, ticks[ticks.length - 1]) : paddedMax;
  const yFor = value => top + height - ((value - axisMin) / (axisMax - axisMin)) * height;

  ticks.forEach(tick => {
    const y = yFor(tick);
    svg.appendChild(el('line', { x1: left, x2: 720 - right, y1: y, y2: y, stroke: theme.grid, 'stroke-width': 1 }));
    svg.appendChild(el('text', {
      x: left - 8, y: y + 4, 'text-anchor': 'end', fill: theme.subtext, 'font-size': 10,
    }, formatted(tick, config)));
  });
  if (config.referenceValue != null) {
    addReferenceLine(svg, {
      x1: left, x2: 720 - right, y: yFor(config.referenceValue),
      label: config.referenceLabel || `Target: ${formatted(config.referenceValue, config)}`, theme,
    });
  }

  const slot = width / groups.length;
  const boxWidth = Math.min(64, slot * 0.5);
  groups.forEach((group, index) => {
    const cx = left + slot * index + slot / 2;
    const color = theme.colors[index % theme.colors.length];
    const yMin = yFor(group.min);
    const yMax = yFor(group.max);
    const yQ1 = yFor(group.q1);
    const yQ3 = yFor(group.q3);
    const yMedian = yFor(group.median);
    const groupEl = interactiveGroup({
      class: 'chart-mark chart-mark--boxplot',
      'data-label': group.label,
      'aria-label': `${group.label}: median ${formatted(group.median, config)}, range ${formatted(group.min, config)} to ${formatted(group.max, config)}`,
    }, context.onPoint ? () => context.onPoint({
      label: group.label, value: group.median, index,
      xCol: config.xColumn, yCol: config.yColumn, datasetIndex: 0,
    }) : null);
    groupEl.appendChild(el('line', { x1: cx, x2: cx, y1: yMax, y2: yMin, stroke: color, 'stroke-width': 1.5 }));
    groupEl.appendChild(el('line', { x1: cx - boxWidth * 0.28, x2: cx + boxWidth * 0.28, y1: yMin, y2: yMin, stroke: color, 'stroke-width': 2 }));
    groupEl.appendChild(el('line', { x1: cx - boxWidth * 0.28, x2: cx + boxWidth * 0.28, y1: yMax, y2: yMax, stroke: color, 'stroke-width': 2 }));
    groupEl.appendChild(el('rect', {
      x: cx - boxWidth / 2, y: yQ3, width: boxWidth, height: Math.max(1, yQ1 - yQ3),
      rx: 3, fill: `${color}`, 'fill-opacity': 0.28, stroke: color, 'stroke-width': 2,
    }));
    groupEl.appendChild(el('line', { x1: cx - boxWidth / 2, x2: cx + boxWidth / 2, y1: yMedian, y2: yMedian, stroke: color, 'stroke-width': 3 }));
    groupEl.appendChild(el('title', {},
      `${group.label}: min ${formatted(group.min, config)}, Q1 ${formatted(group.q1, config)}, median ${formatted(group.median, config)}, Q3 ${formatted(group.q3, config)}, max ${formatted(group.max, config)}`));
    svg.appendChild(groupEl);
    svg.appendChild(el('text', {
      x: cx, y: 342, 'text-anchor': 'middle', fill: theme.subtext, 'font-size': 11,
    }, truncate(group.label, 14)));
  });
  return svg;
}

function renderGauge(context) {
  const { data, config, theme } = context;
  if (!data) return emptyVisual('No value was returned for this gauge.');
  const rawIndex = data.values.findIndex(value => value != null);
  if (rawIndex < 0) return emptyVisual('No numeric value was returned for this gauge.');
  const value = data.values[rawIndex];
  const min = config.minValue != null ? config.minValue : 0;
  const max = config.maxValue != null ? config.maxValue : 100;
  const span = max > min ? max - min : 1;
  const ratio = Math.max(0, Math.min(1, (value - min) / span));
  const centerX = 360;
  const centerY = 250;
  const radius = 150;
  const arcPath = fraction => {
    const end = Math.PI - Math.PI * fraction;
    const x = centerX + radius * Math.cos(end);
    const y = centerY - radius * Math.sin(end);
    return `M ${centerX - radius} ${centerY} A ${radius} ${radius} 0 0 1 ${x} ${y}`;
  };
  const color = ratio >= 0.66 ? theme.success : ratio >= 0.33 ? theme.warning : theme.danger;
  const svg = makeSvg(`${context.label}: ${formatted(value, config)} out of ${formatted(max, config)}`, theme);
  svg.appendChild(el('path', {
    d: arcPath(1), fill: 'none', stroke: theme.grid, 'stroke-width': 30, 'stroke-linecap': 'round',
  }));
  if (ratio > 0.004) {
    svg.appendChild(el('path', {
      d: arcPath(ratio), fill: 'none', stroke: color, 'stroke-width': 30, 'stroke-linecap': 'round',
      class: 'gauge-value-arc',
    }));
  }
  if (config.referenceValue != null && config.referenceValue >= min && config.referenceValue <= max) {
    const referenceRatio = (config.referenceValue - min) / span;
    const angle = Math.PI - Math.PI * referenceRatio;
    const x1 = centerX + (radius - 22) * Math.cos(angle);
    const y1 = centerY - (radius - 22) * Math.sin(angle);
    const x2 = centerX + (radius + 22) * Math.cos(angle);
    const y2 = centerY - (radius + 22) * Math.sin(angle);
    svg.appendChild(el('line', {
      x1, x2, y1, y2, stroke: theme.text, 'stroke-width': 2, 'stroke-dasharray': '4 4',
      class: 'chart-reference-line',
    }));
    svg.appendChild(el('text', {
      x: centerX + (radius + 40) * Math.cos(angle), y: centerY - (radius + 40) * Math.sin(angle),
      'text-anchor': 'middle', fill: theme.subtext, 'font-size': 11, 'font-weight': 600,
      class: 'chart-reference-label',
    }, truncate(config.referenceLabel || `Target ${formatted(config.referenceValue, config)}`, 16)));
  }
  const group = interactiveGroup({
    class: 'chart-mark chart-mark--gauge',
    'aria-label': `${formatted(value, config)} out of ${formatted(max, config)}`,
  }, context.onPoint ? () => context.onPoint({
    label: data.labels[rawIndex] ?? config.yLabel ?? 'value',
    value, index: rawIndex, xCol: config.xColumn, yCol: config.yColumn, datasetIndex: 0,
  }) : null);
  group.appendChild(el('text', {
    x: centerX, y: centerY - 22, 'text-anchor': 'middle', fill: theme.text,
    'font-size': 44, 'font-weight': 750, 'letter-spacing': '-1.5',
  }, formatted(value, config)));
  group.appendChild(el('text', {
    x: centerX, y: centerY + 8, 'text-anchor': 'middle', fill: theme.subtext, 'font-size': 13,
  }, config.yLabel || 'Value'));
  svg.appendChild(group);
  svg.appendChild(el('text', { x: centerX - radius, y: centerY + 34, 'text-anchor': 'middle', fill: theme.subtext, 'font-size': 11 }, formatted(min, config)));
  svg.appendChild(el('text', { x: centerX + radius, y: centerY + 34, 'text-anchor': 'middle', fill: theme.subtext, 'font-size': 11 }, formatted(max, config)));
  return svg;
}

export function renderSvgVisual(context) {
  const root = h('div', {
    class: `chart-visual chart-visual--${context.type}`,
    role: 'group',
    'data-chart-type': context.type,
  });
  let visual;
  switch (context.type) {
    case 'heatmap':
    case 'cohort_heatmap':
      visual = renderHeatmap(context);
      break;
    case 'funnel':
      visual = renderFunnel(context);
      break;
    case 'treemap':
      visual = renderTreemap(context);
      break;
    case 'sankey':
      visual = renderSankey(context);
      break;
    case 'boxplot':
      visual = renderBoxplot(context);
      break;
    case 'gauge':
      visual = renderGauge(context);
      break;
    default:
      visual = emptyVisual('This chart type is not available.');
  }
  root.appendChild(visual);
  root.addEventListener('click', event => {
    const mark = event.target.closest?.('.chart-mark');
    if (!mark) return;
    root.querySelectorAll('.chart-mark--selected').forEach(node => {
      node.classList.remove('chart-mark--selected');
      node.removeAttribute('data-selected');
    });
    mark.classList.add('chart-mark--selected');
    mark.setAttribute('data-selected', 'true');
  });
  return root;
}

export { extractChartData };
