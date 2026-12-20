const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const tls = require('node:tls');

function createTestCertificate() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'litabase-smtp-'));
  const config = path.join(directory, 'openssl.cnf');
  const certificate = path.join(directory, 'server.crt');
  const key = path.join(directory, 'server.key');
  fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\n[ext]\nsubjectAltName=IP:127.0.0.1\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-config', config, '-keyout', key, '-out', certificate], { stdio: 'ignore' });
  return { directory, certificate, key };
}

function createSmtpSink({ certificate, key, rejectRecipient, advertiseStartTls = true } = {}) {
  const messages = [];
  const sockets = new Set();
  const secureContext = certificate && key
    ? tls.createSecureContext({ cert: fs.readFileSync(certificate), key: fs.readFileSync(key) })
    : null;
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('220 local-test-sink ESMTP\r\n');
    let buffer = '';
    let data = null;
    let channel = socket;
    let encrypted = false;

    const handleData = chunk => {
      buffer += chunk.toString('utf8');
      let end;
      while ((end = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data !== null) {
          if (line === '.') {
            messages.push(data.join('\n'));
            data = null;
            channel.write('250 message accepted\r\n');
          } else {
            data.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }

        const command = line.split(' ')[0].toUpperCase();
        if (command === 'EHLO' || command === 'HELO') {
          channel.write(encrypted
            ? '250-local-test-sink\r\n250 PIPELINING\r\n'
            : `250-local-test-sink\r\n${advertiseStartTls ? '250-STARTTLS\r\n' : ''}250 PIPELINING\r\n`);
        } else if (command === 'STARTTLS' && !encrypted && secureContext) {
          channel.write('220 ready to start TLS\r\n');
          channel.removeListener('data', handleData);
          const secureSocket = new tls.TLSSocket(socket, { isServer: true, secureContext });
          sockets.add(secureSocket);
          secureSocket.on('close', () => sockets.delete(secureSocket));
          secureSocket.on('error', () => {});
          channel = secureSocket;
          buffer = '';
          encrypted = true;
          secureSocket.on('data', handleData);
          return;
        } else if (command === 'STARTTLS' && !secureContext) {
          channel.write('454 TLS unavailable in this test sink\r\n');
        } else if (command === 'MAIL') {
          channel.write('250 sender accepted\r\n');
        } else if (command === 'RCPT' && rejectRecipient && line.toLowerCase().includes(rejectRecipient.toLowerCase())) {
          channel.write('550 recipient rejected by test sink\r\n');
        } else if (command === 'RCPT') {
          channel.write('250 recipient accepted\r\n');
        } else if (command === 'DATA') {
          data = [];
          channel.write('354 end with dot\r\n');
        } else if (command === 'RSET' || command === 'NOOP') {
          channel.write('250 ok\r\n');
        } else if (command === 'QUIT') {
          channel.end('221 bye\r\n');
        } else {
          channel.write('250 ok\r\n');
        }
      }
    };

    channel.on('data', handleData);
  });
  return { server, messages, sockets };
}

module.exports = { createSmtpSink, createTestCertificate };
