import { afterEach, expect, it, vi } from 'vitest';
import { ConnectionsFeature } from '../../js/features/connections.js';
import { ConnectionService } from '../../js/services/connection.service.js';
import { ProjectService } from '../../js/services/project.service.js';
import { Store } from '../../js/core/store.js';
import { Toast } from '../../js/ui/toast.js';
import { Modal } from '../../js/ui/modal.js';
import { Router } from '../../js/core/router.js';

afterEach(() => {
  Store.clearUser();
  Store.clearProjectScope();
  vi.restoreAllMocks();
});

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

it('links a saved connection to the project that was active when the save started', async () => {
  document.body.innerHTML = `
    <input id="connections-search">
    <button id="new-connection-btn"></button>
    <div id="connections-list"></div>
    <div id="modal-content"></div>`;
  const modalContent = document.getElementById('modal-content');
  Store.setUser({ id: 'admin-1', role: 'admin' });
  Store.setProjects([{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }]);
  Store.setActiveProjectId('p1');
  Store.setProjectUnavailable(false);

  let resolveCreate;
  const pendingCreate = new Promise(resolve => { resolveCreate = resolve; });
  vi.spyOn(ConnectionService, 'create').mockReturnValue(pendingCreate);
  vi.spyOn(ConnectionService, 'list').mockResolvedValue([]);
  const invalidate = vi.spyOn(ConnectionService, 'invalidate');
  const linkSource = vi.spyOn(ProjectService, 'linkSource').mockResolvedValue();
  const grantSource = vi.spyOn(ProjectService, 'grantSource').mockResolvedValue();
  vi.spyOn(Toast, 'success').mockImplementation(() => {});
  vi.spyOn(Toast, 'error').mockImplementation(() => {});
  vi.spyOn(Modal, 'open').mockImplementation((_title, form) => modalContent.replaceChildren(form));
  vi.spyOn(Modal, 'close').mockImplementation(() => modalContent.replaceChildren());
  vi.spyOn(Router, 'onEnter').mockImplementation(() => {});

  ConnectionsFeature.init();
  document.getElementById('new-connection-btn').click();
  modalContent.querySelector('#conn-name').value = 'Warehouse';
  modalContent.querySelector('#save-conn-btn').click();
  await vi.waitFor(() => expect(ConnectionService.create).toHaveBeenCalledOnce());

  Store.setActiveProjectId('p2');
  resolveCreate({ id: 'connection-42' });

  await vi.waitFor(() => expect(linkSource).toHaveBeenCalledWith('p1', 'connection-42'));
  expect(grantSource).toHaveBeenCalledWith('p1', 'connection-42', 'admin-1');
  expect(linkSource).toHaveBeenCalledTimes(1);
  expect(grantSource).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalled();
});
