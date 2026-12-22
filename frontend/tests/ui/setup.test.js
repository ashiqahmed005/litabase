import { it, vi, expect, afterEach } from 'vitest';
import { Http } from '../../js/core/http.js';
import { Modal } from '../../js/ui/modal.js';
import { Events } from '../../js/framework/events.js';
import { initSetup } from '../../js/features/setup.js';
import { DashboardFeature } from '../../js/features/dashboard.js';

afterEach(() => vi.restoreAllMocks());

it('shows admin setup only and resumes the saved source without creating it again', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Modal,'close').mockImplementation(()=>{});
  const open = vi.spyOn(DashboardFeature,'open').mockResolvedValue();
  const get = vi.spyOn(Http,'get').mockImplementation(async path => {
    if (path === '/setup') return {connection_id:'sample'};
    if (path.endsWith('tables')) return {tables:[{schema:'main',name:'orders'}]};
    return {columns:[{name:'region',data_type:'TEXT'}]};
  });
  const post = vi.spyOn(Http,'post').mockResolvedValue({dashboard_id:'dashboard'});
  initSetup();
  Events.emit('auth:login',{role:'viewer'});
  expect(get).not.toHaveBeenCalled();
  Events.emit('auth:login',{role:'admin'});
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.textContent).toContain('region (TEXT)'));
  content.querySelector('[type=submit]').click();
  await vi.waitFor(()=>expect(open).toHaveBeenCalledWith('dashboard'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/setup/finish',{connection:'sample',schema:'main',table:'orders'});
});

it('offers ClickHouse with the correct HTTP TLS port defaults', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal,'open').mockImplementation((title,form)=>content.replaceChildren(form));
  vi.spyOn(Http,'get').mockResolvedValue({fresh:true});
  initSetup();
  Events.emit('auth:login',{role:'admin'});
  document.getElementById('setup-btn').click();
  await vi.waitFor(()=>expect(content.querySelector('[aria-label="Data source"]')).not.toBeNull());

  const type = content.querySelector('[aria-label="Data source"]');
  type.value = 'clickhouse';
  type.dispatchEvent(new Event('change'));
  expect(content.querySelector('[aria-label="Port"]').value).toBe('8443');
  expect(content.querySelector('[aria-label="Host"]')).not.toBeNull();
  expect(content.querySelector('[aria-label="Database or mounted file path"]')).not.toBeNull();

  const tls = content.querySelector('[aria-label="Verify TLS"]');
  tls.checked = false;
  tls.dispatchEvent(new Event('change'));
  expect(content.querySelector('[aria-label="Port"]').value).toBe('8123');
});

it('offers DuckDB setup with a file path and without network fields', async () => {
  document.body.innerHTML = '<button id="setup-btn"></button><div id="body"></div>';
  const content = document.getElementById('body');
  vi.spyOn(Modal, 'open').mockImplementation((title, form) => content.replaceChildren(form));
  vi.spyOn(Http, 'get').mockResolvedValue({ fresh: true });
  initSetup();
  Events.emit('auth:login', { role: 'admin' });
  document.getElementById('setup-btn').click();
  await vi.waitFor(() => expect(content.querySelector('[aria-label="Data source"]')).not.toBeNull());

  const type = content.querySelector('[aria-label="Data source"]');
  expect([...type.options].map(option => option.value)).toContain('duckdb');
  type.value = 'duckdb';
  type.dispatchEvent(new Event('change'));
  expect(content.querySelector('[aria-label="Host"]')).toBeNull();
  expect(content.querySelector('[aria-label="Database or mounted file path"]')).not.toBeNull();
  expect(content.textContent).toContain('Read-only DuckDB file path inside the API container');
});
