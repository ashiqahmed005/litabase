import { afterEach, expect, it, vi } from 'vitest';
import { ConnectionsFeature } from '../../js/features/connections.js';
import { Modal } from '../../js/ui/modal.js';
import { Router } from '../../js/core/router.js';
import { ConnectionService } from '../../js/services/connection.service.js';
import { Toast } from '../../js/ui/toast.js';

afterEach(() => vi.restoreAllMocks());

it('offers ClickHouse in the normal connection form with matching HTTP defaults', () => {
  document.body.innerHTML = `
    <input id="connections-search">
    <button id="new-connection-btn"></button>
    <div id="connections-list"></div>
    <div id="modal-content"></div>`;
  const modalContent = document.getElementById('modal-content');
  vi.spyOn(Modal, 'open').mockImplementation((title, form) => modalContent.replaceChildren(form));
  vi.spyOn(Router, 'onEnter').mockImplementation(() => {});

  ConnectionsFeature.init();
  document.getElementById('new-connection-btn').click();

  const type = modalContent.querySelector('#conn-type');
  expect([...type.options].map(option => option.value)).toContain('clickhouse');
  type.value = 'clickhouse';
  type.dispatchEvent(new Event('change'));
  expect(modalContent.querySelector('#conn-host-fields').classList.contains('hidden')).toBe(false);
  expect(modalContent.querySelector('#conn-port').placeholder).toBe('8123');
  expect(modalContent.querySelector('#conn-database').placeholder).toBe('default');

  const tls = modalContent.querySelector('#conn-tls');
  tls.checked = true;
  tls.dispatchEvent(new Event('change'));
  expect(modalContent.querySelector('#conn-port').placeholder).toBe('8443');
});

it('offers DuckDB as a local file source and saves only its file path', async () => {
  document.body.innerHTML = `
    <input id="connections-search">
    <button id="new-connection-btn"></button>
    <div id="connections-list"></div>
    <div id="modal-content"></div>`;
  const modalContent = document.getElementById('modal-content');
  vi.spyOn(Modal, 'open').mockImplementation((title, form) => modalContent.replaceChildren(form));
  vi.spyOn(Modal, 'close').mockImplementation(() => {});
  vi.spyOn(Router, 'onEnter').mockImplementation(() => {});
  vi.spyOn(Toast, 'success').mockImplementation(() => {});
  vi.spyOn(Toast, 'error').mockImplementation(() => {});
  vi.spyOn(ConnectionService, 'list').mockResolvedValue([]);
  const create = vi.spyOn(ConnectionService, 'create').mockResolvedValue({ id: 'duck' });

  ConnectionsFeature.init();
  document.getElementById('new-connection-btn').click();

  const type = modalContent.querySelector('#conn-type');
  expect([...type.options].map(option => option.value)).toContain('duckdb');
  type.value = 'duckdb';
  type.dispatchEvent(new Event('change'));
  expect(modalContent.querySelector('#conn-host-fields').classList.contains('hidden')).toBe(true);
  expect(modalContent.querySelector('#conn-sqlite-fields').classList.contains('hidden')).toBe(false);
  expect(modalContent.querySelector('#conn-sqlite-path').placeholder).toBe('/data/analytics.duckdb');

  modalContent.querySelector('#conn-name').value = 'Local analytics';
  modalContent.querySelector('#conn-sqlite-path').value = '/data/analytics.duckdb';
  modalContent.querySelector('#save-conn-btn').click();
  await vi.waitFor(() => expect(create).toHaveBeenCalledWith({
    name: 'Local analytics',
    type: 'duckdb',
    host: undefined,
    port: undefined,
    database_name: '/data/analytics.duckdb',
    username: undefined,
    password: undefined,
    ssl_enabled: false,
  }));
});
