import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { AdminFeature } from '../../js/features/admin.js';
import { Store } from '../../js/core/store.js';
import { Http } from '../../js/core/http.js';
import { Router } from '../../js/core/router.js';
import { Modal } from '../../js/ui/modal.js';

let enter;
beforeEach(() => {
  document.body.innerHTML = '<div id="admin-tabs"></div><div id="admin-content"></div><button id="invite-member"></button>';
  vi.spyOn(Router, 'onEnter').mockImplementation((_,fn) => { enter = fn; });
  vi.spyOn(Router,'navigate').mockImplementation(() => {});
  vi.spyOn(Http,'get').mockResolvedValue({
    accounts:[{id:'one',role:'admin',name:'Me',email:'self@example.org'},
      {id:'two',role:'viewer',name:'<test>',email:'viewer@example.org'}],
    invites:[],resources:[],grants:[],events:[],
  });
  AdminFeature.init();
});
afterEach(() => { vi.restoreAllMocks(); Store.clearUser(); });

it('redirects viewers without fetching the roster', () => {
  Store.setUser({role:'viewer'});
  enter();
  expect(Http.get).not.toHaveBeenCalled();
  expect(Router.navigate).toHaveBeenCalledWith('dashboards',{replace:true});
});
it('protects the current administrator and requires role confirmation', async () => {
  Store.setUser({id:'one',role:'admin'});
  const confirm = vi.spyOn(Modal,'confirm').mockImplementation(() => {});
  enter();
  await vi.waitFor(() => expect(document.querySelectorAll('select')).toHaveLength(1));
  expect(document.body.textContent).toContain('<test>');
  const role = document.querySelector('select');
  role.value='editor';
  role.dispatchEvent(new Event('change'));
  document.querySelector('.admin-actions select + button').click();
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringContaining('editor')}));
});
