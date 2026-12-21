const { verifiedTls } = require('./tls');

function metadataConfig(env = process.env) {
  const connectionString = env.DATABASE_URL;
  const production = env.NODE_ENV === 'production';
  const bundled = env.BUNDLED_METADATA === 'internal' && connectionString
    && new URL(connectionString).hostname === 'postgres';
  const mode = env.METADATA_TLS || (production && !bundled ? 'verify' : 'disable');
  if (!['verify', 'disable'].includes(mode)) throw new Error('Invalid METADATA_TLS');
  // pg parses URL options after explicit client options. Do not let them
  // silently replace the certificate policy or the configured host.
  if (connectionString) {
    const url = new URL(connectionString);
    for (const key of url.searchParams.keys()) {
      if (/^(ssl|host|uselibpqcompat)/i.test(key)) throw new Error('Use METADATA_TLS and METADATA_CA_FILE');
    }
    if (production && mode === 'disable' && !['postgres', 'localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('Production external metadata connections require verified TLS');
    }
  } else if (production) {
    throw new Error('DATABASE_URL is required in production');
  }
  const ca = env.METADATA_CA_FILE;
  return {
    connectionString,
    ssl: mode === 'verify' ? verifiedTls(ca) : false,
  };
}

module.exports = { metadataConfig };
