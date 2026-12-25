const schemas = require('../../src/validation/schemas');

const card = {
  id: 'suggested-metric',
  kind: 'metric',
  title: 'Summary',
  chart_type: 'metric',
  measure: { column: 'amount', aggregation: 'sum' },
  unit: '',
  number_format: 'number',
  date_column: 'order_date',
  date_range: { kind: 'all', days: null },
  status_column: 'status',
  status_value: 'completed',
  category_column: null,
  columns: null,
};
const body = {
  create_key: '123e4567-e89b-42d3-a456-426614174000',
  project_id: '123e4567-e89b-42d3-a456-426614174001',
  connection_id: '7f3c7b8a-2b1c-4d5e-8f90-123456789abc',
  schema: 'public',
  table: 'orders',
  name: 'Orders draft',
  reviewed: true,
  cards: [card],
};

it('accepts a reviewed draft with a safe card definition', () => {
  const { value, error } = schemas.dashboardDraft.validate(body);
  expect(error).toBeUndefined();
  expect(value.cards[0]).toMatchObject({ kind: 'metric', status_value: 'completed' });
  expect(schemas.tableDraftPreview.validate({
    schema: 'public', table: 'orders', project_id: body.project_id, card,
  }).error).toBeUndefined();
});

it('requires confirmation and rejects malformed draft identifiers or cards', () => {
  expect(schemas.dashboardDraft.validate({ ...body, reviewed: false }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({ ...body, reviewed: undefined }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({ ...body, create_key: 'not-a-uuid' }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({ ...body, project_id: undefined }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({ ...body, cards: [] }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({ ...body, cards: Array(9).fill(card) }).error)
    .toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, kind: 'unknown' }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, chart_type: 'scatter' }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, chart_type: 'combo' }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body,
    cards: [
      { ...card, id: 'trend-area', kind: 'trend', chart_type: 'area' },
      { ...card, id: 'breakdown-horizontal', kind: 'breakdown', chart_type: 'bar_horizontal' },
    ],
  }).error).toBeUndefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, measure: { column: 'amount', aggregation: 'median' } }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, status_value: 'bad\\value' }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, columns: Array(21).fill('id') }],
  }).error).toBeDefined();
  expect(schemas.dashboardDraft.validate({
    ...body, cards: [{ ...card, title: 'x'.repeat(121) }],
  }).error).toBeDefined();
  expect(schemas.tableDraftInspect.validate({ schema: 'public' }).error).toBeDefined();
});
