const crypto = require('node:crypto');
const { deserialize, serialize } = require('node:v8');

const TTL_MS = 10_000;
const MAX_ENTRIES = 100;
const MAX_BYTES = 10 * 1024 * 1024;
const entries = new Map();
let cachedBytes = 0;

function makeKey({ userId, sourceId, queryId, revisionId, source, sql, values }) {
  const identity = JSON.stringify({
    userId,
    sourceId,
    queryId,
    revisionId,
    source: {
      type: source.type,
      host: source.host,
      port: source.port,
      database: source.database_name,
      username: source.username,
      password: source.password_encrypted,
      ssl: source.ssl_enabled,
    },
    sql,
    values: values ?? [],
  });
  return crypto.createHash('sha256').update(identity).digest('hex');
}

function remove(key) {
  const entry = entries.get(key);
  if (!entry) return;
  cachedBytes -= entry.size;
  entries.delete(key);
}

function pruneExpired(now) {
  for (const [key, entry] of entries) {
    if (entry.expiresAt <= now) remove(key);
  }
}

async function runCachedQuery(identity, load) {
  const key = makeKey(identity);
  const now = Date.now();
  pruneExpired(now);

  const cached = entries.get(key);
  if (cached) {
    // Refresh insertion order for LRU eviction and deserialize a private copy
    // so callers cannot mutate the shared cached value.
    entries.delete(key);
    entries.set(key, cached);
    return { result: deserialize(cached.value), cacheHit: true };
  }

  const result = await load();
  if (result?.truncated) return { result, cacheHit: false };

  let value;
  try {
    value = serialize(result);
  } catch {
    return { result, cacheHit: false };
  }
  const size = value.byteLength;
  if (size > MAX_BYTES) return { result, cacheHit: false };

  pruneExpired(Date.now());
  // Another request for the same key may have populated the cache while this
  // query was running. Remove it first so replacing the value cannot leave its
  // byte count behind.
  remove(key);
  while (entries.size >= MAX_ENTRIES || cachedBytes + size > MAX_BYTES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    remove(oldest);
  }
  entries.set(key, { value, size, expiresAt: Date.now() + TTL_MS });
  cachedBytes += size;
  return { result, cacheHit: false };
}

function clear() {
  entries.clear();
  cachedBytes = 0;
}

module.exports = { runCachedQuery, clear, TTL_MS, MAX_ENTRIES, MAX_BYTES };
