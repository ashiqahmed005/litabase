const fs = require('node:fs');
const { createSmtpSink, createTestCertificate } = require('../helpers/starttlsSmtpSink');

let sink;
let sendReport;
let certificate;

beforeAll(async () => {
  certificate = createTestCertificate();
  sink = createSmtpSink(certificate);
  await new Promise(resolve => sink.server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(sink.server.address().port);
  process.env.SMTP_CA_FILE = certificate.certificate;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  process.env.EMAIL_FROM = 'reports@example.test';
  ({ sendReport } = require('../../src/services/emailer'));
});

afterAll(async () => {
  for (const socket of sink.sockets) socket.destroy();
  await new Promise(resolve => sink.server.close(resolve));
  delete process.env.SMTP_CA_FILE;
  fs.rmSync(certificate.directory, { recursive: true, force: true });
});

test('sends multiple recipients, escaped HTML and CSV over local STARTTLS SMTP', async () => {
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
  const failing = createSmtpSink({ ...certificate, rejectRecipient: 'blocked@example.test' });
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

test('SMTP delivery fails closed when the relay does not advertise STARTTLS', async () => {
  const plaintext = createSmtpSink({ advertiseStartTls: false });
  await new Promise(resolve => plaintext.server.listen(0, '127.0.0.1', resolve));
  process.env.SMTP_PORT = String(plaintext.server.address().port);
  jest.resetModules();
  const plaintextSendReport = require('../../src/services/emailer').sendReport;

  try {
    await expect(plaintextSendReport({ to: 'one@example.test', subject: 'No TLS', html: 'H' }))
      .rejects.toThrow(/STARTTLS/);
  } finally {
    for (const socket of plaintext.sockets) socket.destroy();
    await new Promise(resolve => plaintext.server.close(resolve));
    process.env.SMTP_PORT = String(sink.server.address().port);
  }
});

test('SMTP delivery rejects an untrusted relay certificate', async () => {
  const untrusted = createTestCertificate();
  process.env.SMTP_CA_FILE = untrusted.certificate;
  process.env.SMTP_PORT = String(sink.server.address().port);
  jest.resetModules();
  const untrustedSendReport = require('../../src/services/emailer').sendReport;

  try {
    await expect(untrustedSendReport({ to: 'one@example.test', subject: 'Untrusted', html: 'H' }))
      .rejects.toThrow(/certificate|self.signed|issuer/i);
  } finally {
    fs.rmSync(untrusted.directory, { recursive: true, force: true });
    process.env.SMTP_CA_FILE = certificate.certificate;
  }
});
