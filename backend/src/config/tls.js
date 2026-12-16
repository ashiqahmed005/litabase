const fs = require('node:fs');
const tls = require('node:tls');

function verifiedTls(file) {
  if (!file) return { rejectUnauthorized: true };
  const defaults = tls.getCACertificates?.('default') ?? tls.rootCertificates;
  return { rejectUnauthorized: true, ca: [...defaults, fs.readFileSync(file, 'utf8')] };
}

module.exports = { verifiedTls };
