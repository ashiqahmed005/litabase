const net = require('net');

function createSmtpSink({ rejectRecipient } = {}) {
  const messages = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.write('220 local-test-sink ESMTP\r\n');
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
            socket.write('250 message accepted\r\n');
          } else {
            data.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }

        const command = line.split(' ')[0].toUpperCase();
        if (command === 'EHLO' || command === 'HELO') socket.write('250-local-test-sink\r\n250 PIPELINING\r\n');
        else if (command === 'MAIL') socket.write('250 sender accepted\r\n');
        else if (command === 'RCPT' && rejectRecipient && line.toLowerCase().includes(rejectRecipient.toLowerCase())) {
          socket.write('550 recipient rejected by test sink\r\n');
        } else if (command === 'RCPT') socket.write('250 recipient accepted\r\n');
        else if (command === 'DATA') {
          data = [];
          socket.write('354 end with dot\r\n');
        } else if (command === 'RSET' || command === 'NOOP') socket.write('250 ok\r\n');
        else if (command === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return { server, messages, sockets };
}

let sink;
let sendReport;

beforeAll(async () => {
  sink = createSmtpSink();
  await new Promise(resolve => sink.server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(sink.server.address().port);
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  process.env.EMAIL_FROM = 'reports@example.test';
  ({ sendReport } = require('../../src/services/emailer'));
});

afterAll(async () => {
  for (const socket of sink.sockets) socket.destroy();
  await new Promise(resolve => sink.server.close(resolve));
});

test('Nodemailer 8 sends multiple recipients, escaped HTML and CSV over local SMTP', async () => {
  await sendReport({
    to: ['one@example.test', 'two@example.test'],
    subject: 'Local report',
    html: '<p>&lt;safe&gt;</p>',
    csvAttachment: { filename: 'report.csv', content: 'name,value\nAlice,42' },
  });

  expect(sink.messages).toHaveLength(1);
  expect(sink.messages[0]).toContain('To: one@example.test, two@example.test');
  expect(sink.messages[0]).toContain('Subject: Local report');
  expect(sink.messages[0]).toContain('&lt;safe&gt;');
  expect(sink.messages[0]).toContain('report.csv');
  expect(Buffer.from(sink.messages[0].match(/\r?\n([A-Za-z0-9+/=]+)\r?\n----_NmP/)[1], 'base64').toString('utf8')).toBe('name,value\nAlice,42');
});

test('SMTP delivery failures reject to the caller', async () => {
  await new Promise(resolve => sink.server.close(resolve));

  const failing = createSmtpSink({ rejectRecipient: 'blocked@example.test' });
  await new Promise(resolve => failing.server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_PORT = String(failing.server.address().port);
  jest.resetModules();
  const failingSendReport = require('../../src/services/emailer').sendReport;

  try {
    await expect(failingSendReport({ to: 'blocked@example.test', subject: 'Failure', html: '<p>no</p>' }))
      .rejects.toThrow(/recipient rejected/);
  } finally {
    for (const socket of failing.sockets) socket.destroy();
    await new Promise(resolve => failing.server.close(resolve));
  }
});
