const net = require('node:net');

function createSmtpSink() {
  const messages = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.write('220 local-alert-sink ESMTP\r\n');
    let buffer = '';
    let data = null;
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let end;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === '.') {
            messages.push(data.join('\n'));
            data = null;
            socket.write('250 accepted\r\n');
          } else data.push(line.startsWith('..') ? line.slice(1) : line);
          continue;
        }
        const command = line.split(' ')[0].toUpperCase();
        if (command === 'EHLO' || command === 'HELO') socket.write('250-local-alert-sink\r\n250 PIPELINING\r\n');
        else if (command === 'DATA') { data = []; socket.write('354 end with dot\r\n'); }
        else if (command === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return { server, messages, sockets };
}

jest.mock('node-cron', () => ({ validate: jest.fn(), schedule: jest.fn() }));
jest.mock('../../src/repositories/alertRepository');
jest.mock('../../src/services/queryRunner');
jest.mock('../../src/repositories/adminRepository', () => ({ recordEvent: jest.fn() }));

let sink;
let alertRepo;
let runQuery;
let adminRepo;
let alertScheduler;
const scheduledFor = new Date('2026-12-20T12:00:00Z');
const alert = {
  alert_id: 'a1', alert_name: 'Revenue is low', query_id: 'q1', revision_id: 'r1',
  column_name: 'revenue', operator: 'lt', threshold: 100, last_triggered: false,
  updated_at: new Date('2026-12-20T11:00:00Z'), source_version: '12', created_by: 'u1',
  sql_text: 'SELECT revenue FROM sales', type: 'postgres', host: 'db.internal',
  port: 5432, database_name: 'analytics', username: 'reader',
  password_encrypted: 'encrypted', ssl_enabled: true,
};

beforeAll(async () => {
  sink = createSmtpSink();
  await new Promise(resolve => sink.server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(sink.server.address().port);
  process.env.EMAIL_FROM = 'alerts@example.test';
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  alertRepo = require('../../src/repositories/alertRepository');
  runQuery = require('../../src/services/queryRunner').runQuery;
  adminRepo = require('../../src/repositories/adminRepository');
  alertScheduler = require('../../src/services/alertScheduler');
});

afterAll(async () => {
  for (const socket of sink.sockets) socket.destroy();
  await new Promise(resolve => sink.server.close(resolve));
});

beforeEach(() => {
  jest.clearAllMocks();
  alertRepo.findByIdForExecution.mockResolvedValue(alert);
  alertRepo.claimScheduledRun.mockResolvedValue(true);
  alertRepo.canDeliver.mockResolvedValue('owner@example.test');
  alertRepo.recordEvaluation.mockResolvedValue(true);
  runQuery.mockResolvedValue({ columns: ['revenue'], rows: [[80]], rowCount: 1 });
  adminRepo.recordEvent.mockResolvedValue(undefined);
});

test('sends an alert to the authorized owner through a local SMTP sink', async () => {
  await expect(alertScheduler.runAlert('a1', scheduledFor)).resolves.toBe('notified');
  expect(sink.messages).toHaveLength(1);
  expect(sink.messages[0]).toContain('To: owner@example.test');
  expect(sink.messages[0]).toContain('Subject: Litabase threshold alert');
  expect(sink.messages[0]).toContain('Condition met: revenue &lt; 100');
  expect(sink.messages[0]).not.toContain('SELECT revenue');
  const body = sink.messages[0].split('\r\n\r\n').at(-1);
  expect(body).not.toMatch(/(?:^|[\s>])80(?:[\s<]|$)/);
});
