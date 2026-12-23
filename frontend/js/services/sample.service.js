// ===== Sample Project Service =====
import { Http } from '../core/http.js';

export const SampleService = {
  open:  () => Http.post('/sample', {}),
  reset: () => Http.post('/sample/reset', {}),
  remove: () => Http.delete('/sample'),
};
