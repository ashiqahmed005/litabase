const crypto = require('node:crypto');
const { ValidationError } = require('../errors/AppError');
const { runQuery, quoteIdentifier, normalizeColumnType } = require('./queryRunner');

const MAX_PROFILE_COLUMNS = 24;
const PROFILE_SAMPLE_SIZE = 1000;
const MAX_CATEGORY_VALUES = 12;
const VALUE_QUERY_LIMIT = 25;
const MAX_VALUE_COLUMNS = 6;
const TREND_LIMIT = 240;
const BREAKDOWN_LIMIT = 12;
const DETAIL_ROW_LIMIT = 100;
const PREVIEW_MAX_ROWS = 300;
const PROFILE_TIMEOUT_MS = 10000;
const AGGREGATIONS = ['count', 'sum', 'avg', 'min', 'max'];

function quote(conn, identifier) {
  return quoteIdentifier(identifier, conn.type);
}

function tableReference(conn, schema, table) {
  const tableSql = quote(conn, table);
  return schema ? `${quote(conn, schema)}.${tableSql}` : tableSql;
}

function toDateString(value) {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function cutoffFor(dateString, days) {
  const base = toDateString(dateString);
  if (!base) return null;
  const date = new Date(base + 'T00:00:00.000Z');
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function quoteLiteral(value) {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ValidationError('Filter values must be finite numbers.');
    return String(value);
  }
  if (value == null) throw new ValidationError('Filter values cannot be empty.');
  const text = String(value);
  if (text.includes('\u0000')) throw new ValidationError('Filter values cannot contain NUL characters.');
  if (text.includes('\\')) throw new ValidationError('Filter values cannot contain backslashes.');
  return `'${text.replace(/'/g, "''")}'`;
}

function rawColumnType(column) {
  return `${column.data_type || ''} ${column.udt_name || ''}`.trim().toLowerCase();
}

function canProbeDateValues(column) {
  const raw = rawColumnType(column);
  if (!raw) return true;
  return !/uuid|user-defined|enum/.test(raw);
}

function classifyColumns(columns) {
  return columns.map(column => {
    const type = normalizeColumnType(column.data_type, column.udt_name);
    const identifier = Boolean(column.is_primary_key)
      || /(^|_)(id|key)$/i.test(column.name)
      || /uuid/.test(rawColumnType(column));
    let role = 'other';
    if (identifier) role = 'identifier';
    else if (type === 'date') role = 'date';
    else if (type === 'number') role = 'measure';
    else if (type === 'boolean') role = 'boolean';
    else if (type === 'string') role = 'category';
    return {
      name: column.name,
      data_type: column.data_type ?? null,
      type,
      role,
      nullable: column.nullable ?? null,
      is_primary_key: Boolean(column.is_primary_key),
    };
  });
}

function compareValues(left, right) {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);
  const leftText = String(left);
  const rightText = String(right);
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
}

function collectSampleValues(values) {
  const counts = new Map();
  for (const value of values) {
    if (value == null) continue;
    const key = `${typeof value}:${String(value)}`;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { value, count: 1 });
  }
  return counts;
}

function selectProfileValues(profiled, sampleCounts) {
  const lowCardinality = profiled
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => ['category', 'boolean'].includes(column.role)
      && Number(column.distinct_count) > 0
      && Number(column.distinct_count) <= MAX_CATEGORY_VALUES)
    .sort((left, right) => {
      const weight = name => (/status|state/i.test(name) ? 1 : 0);
      return weight(right.column.name) - weight(left.column.name) || left.index - right.index;
    })
    .slice(0, MAX_VALUE_COLUMNS)
    .map(({ column }) => column);
  const valueColumns = [];
  for (const column of lowCardinality) {
    const counts = sampleCounts.get(column);
    const values = counts
      ? [...counts.values()]
        .sort((left, right) => right.count - left.count || compareValues(left.value, right.value))
        .slice(0, VALUE_QUERY_LIMIT)
      : [];
    column.values = values;
    valueColumns.push({ name: column.name, role: column.role, values });
  }
  return valueColumns;
}

async function analyzeTable(conn, { schema, table, columns }) {
  const ref = tableReference(conn, schema, table);
  const columnsWithRoles = classifyColumns(columns);
  const profiled = columnsWithRoles.slice(0, MAX_PROFILE_COLUMNS);
  const sampleColumns = profiled.filter(column => ['date', 'category', 'boolean'].includes(column.role));
  const sampleSelect = sampleColumns.length
    ? sampleColumns.map(column => quote(conn, column.name)).join(', ')
    : '1 AS "__sample"';
  const sample = await runQuery(conn, `SELECT ${sampleSelect} FROM ${ref} LIMIT ${PROFILE_SAMPLE_SIZE + 1}`, {
    maxRows: PROFILE_SAMPLE_SIZE + 1,
    timeoutMs: PROFILE_TIMEOUT_MS,
  });
  const fetchedRows = Array.isArray(sample.rows) ? sample.rows : [];
  const sampled = fetchedRows.length > PROFILE_SAMPLE_SIZE;
  const rows = sampled ? fetchedRows.slice(0, PROFILE_SAMPLE_SIZE) : fetchedRows;
  const rowCount = rows.length;
  const sampleIndexes = new Map(sampleColumns.map((column, index) => [column, index]));
  const sampleCounts = new Map();

  for (const column of sampleColumns) {
    const index = sampleIndexes.get(column);
    const values = rows.map(row => row[index]);
    if (column.role === 'date') {
      let min = null;
      let max = null;
      for (const value of values) {
        const date = toDateString(value);
        if (!date) continue;
        if (!min || date < min) min = date;
        if (!max || date > max) max = date;
      }
      column.min = min;
      column.max = max;
    } else if (column.role === 'category') {
      const counts = collectSampleValues(values);
      const nonNullValues = [...counts.values()].map(entry => entry.value);
      const dateValues = canProbeDateValues(column) && nonNullValues.length > 0
        ? nonNullValues.map(value => toDateString(value))
        : [];
      if (dateValues.length > 0 && dateValues.every(Boolean)) {
        column.role = 'date';
        column.min = dateValues.reduce((min, date) => (!min || date < min ? date : min), null);
        column.max = dateValues.reduce((max, date) => (!max || date > max ? date : max), null);
        continue;
      }
      column.distinct_count = counts.size;
      sampleCounts.set(column, counts);
    } else if (column.role === 'boolean') {
      const counts = collectSampleValues(values);
      column.distinct_count = counts.size;
      sampleCounts.set(column, counts);
    }
  }

  const dateColumns = columnsWithRoles.filter(column => column.role === 'date');
  const measureColumns = columnsWithRoles.filter(column => column.role === 'measure');
  const categoryColumns = columnsWithRoles.filter(column => column.role === 'category');
  const valueColumns = selectProfileValues(profiled, sampleCounts);
  const firstDate = dateColumns[0] || null;
  const warnings = [];
  if (rowCount === 0) {
    warnings.push('This table has no rows yet. Suggested cards will stay empty until data is added.');
  }
  if (sampled) {
    warnings.push(`Profiled the first ${PROFILE_SAMPLE_SIZE} rows only; previews still calculate totals from the full authorized input.`);
    const sampledDateColumns = profiled.filter(column => column.role === 'date');
    if (sampledDateColumns.length) {
      try {
        const maxSelect = sampledDateColumns
          .map((column, index) => `MAX(${quote(conn, column.name)}) AS "__max_${index}"`)
          .join(', ');
        const maxResult = await runQuery(conn, `SELECT ${maxSelect} FROM ${ref}`, {
          maxRows: 1,
          timeoutMs: PROFILE_TIMEOUT_MS,
        });
        const maxRow = Array.isArray(maxResult.rows) ? maxResult.rows[0] : null;
        sampledDateColumns.forEach((column, index) => {
          column.max = toDateString(maxRow?.[index]);
        });
      } catch {
        sampledDateColumns.forEach((column) => {
          column.max = null;
        });
        warnings.push(
          `Could not read the latest dates from the full table within ${PROFILE_TIMEOUT_MS / 1000} seconds, ` +
          'so last-N-days windows are unavailable. Use all available dates instead.'
        );
      }
    }
  }
  if (!dateColumns.length) {
    warnings.push('No date column was found. No trend card was suggested.');
  }
  if (!measureColumns.length) {
    warnings.push('No numeric measure column was found. Identifier columns are never summed, so suggested cards use row counts.');
  }
  if (!categoryColumns.length) {
    warnings.push('No low-cardinality text column was found, so no breakdown card is suggested.');
  }
  return {
    schema: schema ?? null,
    table,
    row_count: rowCount,
    sampled,
    sample_limit: PROFILE_SAMPLE_SIZE,
    columns: columnsWithRoles,
    date_columns: dateColumns.map(column => column.name),
    measure_columns: measureColumns.map(column => column.name),
    category_columns: categoryColumns.map(column => column.name),
    value_columns: valueColumns,
    date_range: firstDate
      ? { column: firstDate.name, min: firstDate.min ?? null, max: firstDate.max ?? null }
      : null,
    warnings,
  };
}

function findColumn(analysis, name, label) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new ValidationError(`${label} column is required.`);
  }
  const column = analysis.columns.find(item => item.name === name);
  if (!column) throw new ValidationError(`${label} column "${name}" is not available in this table.`);
  return column;
}

function monthExpression(conn, columnSql, column) {
  const textDate = column?.type === 'string';
  switch (conn.type) {
    case 'postgres':
      return textDate ? `substr(CAST(${columnSql} AS TEXT), 1, 7)` : `TO_CHAR(${columnSql}, 'YYYY-MM')`;
    case 'mysql':
      return textDate ? `SUBSTRING(CAST(${columnSql} AS CHAR), 1, 7)` : `DATE_FORMAT(${columnSql}, '%Y-%m')`;
    case 'sqlite':
      return `substr(CAST(${columnSql} AS TEXT), 1, 7)`;
    case 'clickhouse':
      return textDate ? `substring(toString(${columnSql}), 1, 7)` : `formatDateTime(${columnSql}, '%Y-%m')`;
    default:
      throw new ValidationError('This source type does not support monthly trends.');
  }
}

function displayValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function renderCard(conn, { schema, table, analysis, card }) {
  if (!card || typeof card !== 'object') throw new ValidationError('Card definition is required.');
  const kind = card.kind;
  if (!['metric', 'trend', 'breakdown', 'detail'].includes(kind)) {
    throw new ValidationError('Choose a supported card kind.');
  }
  const title = typeof card.title === 'string' ? card.title.trim() : '';
  if (!title) throw new ValidationError('Each card needs a title.');
  if (title.length > 120) throw new ValidationError('Card titles must be 120 characters or fewer.');
  const defaultChart = { metric: 'metric', trend: 'line', breakdown: 'bar', detail: 'table' }[kind];
  const chartType = card.chart_type || defaultChart;
  const allowedCharts = {
    metric: ['metric'],
    trend: ['line', 'bar', 'area'],
    breakdown: ['line', 'bar', 'pie', 'bar_horizontal'],
    detail: ['table'],
  }[kind];
  if (!allowedCharts.includes(chartType)) {
    throw new ValidationError('Chart type is not available for this card kind.');
  }
  const unit = typeof card.unit === 'string' ? card.unit.trim() : '';
  if (unit.length > 16) throw new ValidationError('Unit must be 16 characters or fewer.');
  const numberFormat = card.number_format || 'number';
  if (!['number', 'compact'].includes(numberFormat)) {
    throw new ValidationError('Choose a supported number format.');
  }

  let aggregation = 'count';
  let measureColumn = null;
  if (kind !== 'detail') {
    aggregation = card.measure?.aggregation || 'count';
    if (!AGGREGATIONS.includes(aggregation)) {
      throw new ValidationError('Choose a supported aggregation.');
    }
    if (aggregation !== 'count') {
      const column = findColumn(analysis, card.measure?.column, 'Measure');
      if (column.role === 'identifier') {
        throw new ValidationError('Identifier columns cannot be aggregated. Use row count or a non-identifier numeric column.');
      }
      if (column.role !== 'measure') {
        throw new ValidationError('Measure column must be a visible numeric column that is not an identifier.');
      }
      measureColumn = column.name;
    }
  }

  let statusColumn = null;
  let statusValue = null;
  if (card.status_column) {
    const column = findColumn(analysis, card.status_column, 'Status');
    if (column.role === 'identifier') {
      throw new ValidationError('Identifier columns cannot be used as a status filter.');
    }
    if (card.status_value === undefined || card.status_value === null || card.status_value === '') {
      throw new ValidationError('Choose a status value or clear the status filter.');
    }
    statusColumn = column.name;
    statusValue = card.status_value;
  } else if (card.status_value !== undefined && card.status_value !== null && card.status_value !== '') {
    throw new ValidationError('Choose a status column for the status filter.');
  }

  let dateColumn = null;
  if (card.date_column) {
    const column = findColumn(analysis, card.date_column, 'Date');
    if (column.role !== 'date') {
      throw new ValidationError('Date column must be a visible date or timestamp column.');
    }
    dateColumn = column.name;
  }
  const range = card.date_range || { kind: 'all', days: null };
  if (!['all', 'last_days'].includes(range.kind)) {
    throw new ValidationError('Choose a supported time window.');
  }
  let days = null;
  let cutoff = null;
  if (range.kind === 'last_days') {
    if (!dateColumn) throw new ValidationError('Choose a date column to use a relative time window.');
    const parsedDays = Number(range.days);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
      throw new ValidationError('Choose a time window between 1 and 3650 days.');
    }
    const sourceDate = analysis.columns.find(column => column.name === dateColumn);
    if (!sourceDate?.max) {
      throw new ValidationError('The selected date column has no date values to anchor this time window.');
    }
    cutoff = cutoffFor(sourceDate.max, parsedDays);
    if (!cutoff) throw new ValidationError('The selected date column has no usable date values.');
    days = parsedDays;
  }

  let categoryColumn = null;
  if (kind === 'breakdown') {
    const column = findColumn(analysis, card.category_column, 'Category');
    if (column.role === 'identifier') {
      throw new ValidationError('Identifier columns cannot be used as a category.');
    }
    if (!['category', 'boolean'].includes(column.role)) {
      throw new ValidationError('Category column must be a visible text or boolean column.');
    }
    categoryColumn = column.name;
  }

  let detailColumns = null;
  if (kind === 'detail') {
    if (!Array.isArray(card.columns) || !card.columns.length) {
      throw new ValidationError('Choose at least one column for the detail table.');
    }
    detailColumns = [];
    const seen = new Set();
    for (const name of card.columns) {
      const column = findColumn(analysis, name, 'Detail');
      if (seen.has(column.name)) continue;
      seen.add(column.name);
      detailColumns.push(column.name);
    }
    if (detailColumns.length > 20) {
      throw new ValidationError('Choose no more than 20 columns for the detail table.');
    }
  }

  const ref = tableReference(conn, schema, table);
  const filters = [];
  const filterDescriptions = [];
  if (statusColumn) {
    const literal = quoteLiteral(statusValue);
    filters.push(`${quote(conn, statusColumn)} = ${literal}`);
    filterDescriptions.push(`${statusColumn} = ${displayValue(statusValue)}`);
  }
  if (cutoff) {
    filters.push(`${quote(conn, dateColumn)} >= ${quoteLiteral(cutoff)}`);
  }
  const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
  const aggregateExpression = aggregation === 'count'
    ? 'COUNT(*)'
    : `${aggregation.toUpperCase()}(${quote(conn, measureColumn)})`;
  const measureLabel = aggregation === 'count' ? 'row count' : `${aggregation} of ${measureColumn}`;
  const displayUnit = unit || 'not set';
  const statusText = statusColumn ? `only rows where ${filterDescriptions[0]}` : 'all rows';
  const timeText = cutoff
    ? `dates from ${cutoff} onward (the last ${days} days up to the latest ${dateColumn} value)`
    : (dateColumn ? 'all available dates' : 'all rows');
  const unitSentence = `Unit: ${displayUnit}; currency and units are not inferred from column names.`;
  const fullInputSentence = 'Totals and counts use the full authorized input with the same filters, not the preview sample.';

  let sql;
  let chartConfig;
  let explanation;
  if (kind === 'metric') {
    sql = `SELECT ${aggregateExpression} AS "value" FROM ${ref}${where}`;
    chartConfig = { y_column: 'value', unit, number_format: numberFormat };
    const scope = [];
    if (statusColumn) scope.push(statusText);
    if (cutoff) scope.push(`using ${timeText}`);
    else if (dateColumn) scope.push('across all available dates');
    explanation = `Shows ${measureLabel}${scope.length ? ` for ${scope.join(' ')}` : ' across all rows'}. ` +
      `${fullInputSentence} ${unitSentence}`;
  } else if (kind === 'trend') {
    if (!dateColumn) throw new ValidationError('Trend cards need a date column.');
    const dateSource = analysis.columns.find(column => column.name === dateColumn);
    const monthSql = monthExpression(conn, quote(conn, dateColumn), dateSource);
    sql = `SELECT ${monthSql} AS "month", ${aggregateExpression} AS "value" FROM ${ref}${where} ` +
      `GROUP BY ${monthSql} ORDER BY ${monthSql} ASC LIMIT ${TREND_LIMIT}`;
    chartConfig = {
      x_column: 'month',
      y_column: 'value',
      x_label: 'Month',
      y_label: unit ? `${measureLabel} (${unit})` : measureLabel,
      number_format: numberFormat,
    };
    explanation = `Groups ${statusText} by calendar month of ${dateColumn} and shows ${measureLabel} for each month. ` +
      `Time window: ${timeText}. Ordered oldest to newest, up to ${TREND_LIMIT} months. ${fullInputSentence} ${unitSentence}`;
  } else if (kind === 'breakdown') {
    const categorySql = quote(conn, categoryColumn);
    sql = `SELECT ${categorySql} AS "category", ${aggregateExpression} AS "value" FROM ${ref}${where} ` +
      `GROUP BY ${categorySql} ORDER BY ${aggregateExpression} DESC, ${categorySql} ASC LIMIT ${BREAKDOWN_LIMIT}`;
    chartConfig = {
      x_column: 'category',
      y_column: 'value',
      x_label: categoryColumn,
      y_label: unit ? `${measureLabel} (${unit})` : measureLabel,
      number_format: numberFormat,
    };
    explanation = `Groups ${statusText} by ${categoryColumn} and shows ${measureLabel} for each value. ` +
      `Time window: ${timeText}. Shows up to ${BREAKDOWN_LIMIT} groups, largest first. ${fullInputSentence} ${unitSentence}`;
  } else {
    const selectedSql = detailColumns.map(column => quote(conn, column)).join(', ');
    const orderSql = dateColumn
      ? `${quote(conn, dateColumn)} DESC${detailColumns[0] && detailColumns[0] !== dateColumn
        ? `, ${quote(conn, detailColumns[0])} ASC` : ''}`
      : `${quote(conn, detailColumns[0])} ASC`;
    sql = `SELECT ${selectedSql} FROM ${ref}${where} ORDER BY ${orderSql} LIMIT ${DETAIL_ROW_LIMIT}`;
    chartConfig = {};
    explanation = `Lists up to ${DETAIL_ROW_LIMIT} rows with ${detailColumns.join(', ')}, sorted by ` +
      `${dateColumn ? `${dateColumn} newest first` : `${detailColumns[0]} ascending`}. Includes ${statusText}. ` +
      `Time window: ${timeText}. ${fullInputSentence}`;
  }

  const countSql = `SELECT COUNT(*) AS "row_count" FROM ${ref}${where}`;
  const referencedColumns = [];
  const addReference = name => {
    if (name && !referencedColumns.includes(name)) referencedColumns.push(name);
  };
  addReference(measureColumn);
  addReference(statusColumn);
  addReference(dateColumn);
  addReference(categoryColumn);
  if (detailColumns) detailColumns.forEach(addReference);

  const normalizedCard = {
    ...(typeof card.id === 'string' && card.id.trim() ? { id: card.id.trim() } : {}),
    kind,
    title,
    chart_type: chartType,
    measure: { column: measureColumn, aggregation },
    unit,
    number_format: numberFormat,
    date_column: dateColumn,
    date_range: { kind: range.kind === 'last_days' ? 'last_days' : 'all', days },
    status_column: statusColumn,
    status_value: statusValue,
    category_column: categoryColumn,
    columns: detailColumns,
  };

  return {
    card: normalizedCard,
    title,
    kind,
    chart_type: chartType,
    chart_config: chartConfig,
    sql,
    count_sql: countSql,
    explanation,
    referenced_columns: referencedColumns,
  };
}

function findCompletedStatus(analysis) {
  const columns = analysis.value_columns || [];
  const preferred = columns.find(column => /status|state/i.test(column.name));
  const ordered = preferred ? [preferred, ...columns.filter(column => column !== preferred)] : columns;
  for (const column of ordered) {
    if (column.role !== 'category') continue;
    const match = (column.values || []).find(item =>
      typeof item.value === 'string' && item.value.trim().toLowerCase() === 'completed');
    if (match) return { column: column.name, value: match.value };
  }
  return null;
}

function chooseCategoryColumn(analysis, statusColumn) {
  const profiledCategories = analysis.columns.filter(column => column.role === 'category');
  if (!profiledCategories.length) return null;
  const lowCardinality = profiledCategories.filter(column =>
    Number(column.distinct_count) > 0 && Number(column.distinct_count) <= MAX_CATEGORY_VALUES);
  const candidates = [
    ...lowCardinality,
    ...profiledCategories.filter(column => !lowCardinality.includes(column)),
  ];
  const preferred = candidates.find(column => column.name !== statusColumn);
  return (preferred || candidates[0]).name;
}

function buildSuggestions(analysis, conn, schema, table) {
  const measureColumn = analysis.measure_columns[0] || null;
  const hasRows = analysis.row_count > 0;
  const aggregation = measureColumn && hasRows ? 'sum' : 'count';
  const status = findCompletedStatus(analysis);
  const dateColumn = analysis.date_range?.column || analysis.date_columns[0] || null;
  const categoryColumn = chooseCategoryColumn(analysis, status?.column || null);
  const base = {
    measure: { column: measureColumn, aggregation },
    unit: '',
    number_format: 'number',
    date_column: dateColumn,
    date_range: { kind: 'all', days: null },
    status_column: status?.column || null,
    status_value: status?.value ?? null,
    category_column: null,
    columns: null,
  };
  const candidates = [
    { ...base, id: 'suggested-metric', kind: 'metric', chart_type: 'metric', title: 'Summary' },
  ];
  if (dateColumn) {
    candidates.push({
      ...base, id: 'suggested-trend', kind: 'trend', chart_type: 'line', title: 'Monthly trend',
    });
  }
  if (categoryColumn) {
    candidates.push({
      ...base, id: 'suggested-breakdown', kind: 'breakdown', chart_type: 'bar',
      title: `By ${categoryColumn}`, category_column: categoryColumn,
    });
  }
  candidates.push({
    ...base, id: 'suggested-detail', kind: 'detail', chart_type: 'table', title: `${table} detail`,
    columns: analysis.columns.slice(0, 12).map(column => column.name),
  });
  const cards = [];
  for (const candidate of candidates) {
    const rendered = renderCard(conn, { schema, table, analysis, card: candidate });
    cards.push({ ...rendered.card, explanation: rendered.explanation });
  }
  return cards;
}

function buildDraft({ conn, schema, table, analysis, name, cards }) {
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > 8) {
    throw new ValidationError('Choose between 1 and 8 cards to save.');
  }
  const tableLabel = schema ? `${schema}.${table}` : table;
  const widgets = [];
  const referencedColumns = new Set();
  for (const [index, card] of cards.entries()) {
    const rendered = renderCard(conn, { schema, table, analysis, card });
    rendered.referenced_columns.forEach(column => referencedColumns.add(column));
    const queryName = `${name} · ${rendered.title}`.slice(0, 255);
    widgets.push({
      query: {
        name: queryName,
        description: `Table draft from ${tableLabel}. ${rendered.explanation}`,
        sql_text: rendered.sql,
      },
      title: rendered.title,
      chart_type: rendered.chart_type,
      chart_config: rendered.chart_config,
      position: {
        size: rendered.kind === 'detail' || rendered.kind === 'trend' ? 'lg' : 'md',
        order: index,
      },
    });
  }
  return { widgets, referenced_columns: [...referencedColumns] };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function draftRequestFingerprint({ projectId, connectionId, schema, table, name, cards }) {
  const payload = {
    project_id: projectId,
    connection_id: connectionId,
    schema: schema ?? null,
    table,
    name,
    cards: cards.map(card => ({
      id: card.id ?? null,
      kind: card.kind,
      title: card.title,
      chart_type: card.chart_type,
      measure: {
        column: card.measure?.column ?? null,
        aggregation: card.measure?.aggregation,
      },
      unit: card.unit ?? '',
      number_format: card.number_format ?? 'number',
      date_column: card.date_column ?? null,
      date_range: {
        kind: card.date_range?.kind ?? 'all',
        days: card.date_range?.days ?? null,
      },
      status_column: card.status_column ?? null,
      status_value: card.status_value ?? null,
      category_column: card.category_column ?? null,
      columns: Array.isArray(card.columns) ? card.columns : null,
    })),
  };
  return crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

module.exports = {
  analyzeTable,
  buildSuggestions,
  renderCard,
  buildDraft,
  draftRequestFingerprint,
  quoteLiteral,
  PREVIEW_MAX_ROWS,
};
