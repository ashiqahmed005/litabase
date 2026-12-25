# Litabase embedding SDK sample

This folder contains a small host application that mounts an authorized Litabase
dashboard through the browser embedding SDK. It uses the same signed embed
contract as `/embed/<grant-uuid>/<dashboard-uuid>#<token>`:

1. Configure Litabase with the exact HTTPS origin that will host this sample:

   ```bash
   export EMBED_ALLOWED_ORIGINS="https://localhost:4173"
   ```

   With Docker Compose, recreate the backend after changing the variable so the
   container receives it. The variable is forwarded by the base and development
   Compose configuration as well as production.

2. Sign in to Litabase as an administrator and open **Administration →
   Dashboards → Manage embeds** for a legacy dashboard. Create a signed link with
   parent origin `https://localhost:4173`. The token is shown once.

3. Start the sample HTTPS server from the repository root, pointing it at the
   exact Litabase origin(s) it may mount:

   ```bash
   export LITABASE_ORIGINS="http://localhost:5173"
   node examples/embed-sample/serve.mjs
   ```

   `LITABASE_ORIGINS` is a space-separated list of exact Litabase origins and
   defaults to `http://localhost:5173` for local development. The sample exposes
   these origins to the browser SDK as `allowedOrigins`, so links from any other
   origin are rejected.

   Open `https://localhost:4173/examples/embed-sample/` and accept the
   self-signed certificate warning for this local sample. The host origin must
   match the grant's parent origin exactly, including `localhost` versus
   `127.0.0.1` and the port.

4. Paste the one-time signed embed link into the sample and choose **Render
   dashboard**. The sample clears the input, mounts the dashboard frame, and
   keeps the previous dashboard visible if a later link is invalid. The status
   announces loaded only after the embed shell reports ready, and reports an error
   if the frame cannot load.

The sample server serves only the sample assets, the generated `config.js`, and
`/sdk/litabase-embed.js`. It does not proxy Litabase. For a real host application,
copy `frontend/sdk/litabase-embed.js` into the host bundle (or import it from
`https://<litabase-origin>/sdk/litabase-embed.js`, which is served with
`Access-Control-Allow-Origin: *`), serve the host over HTTPS, and allow the
Litabase origin in the host's `frame-src` Content Security Policy.

The sample demonstrates:

- `mountDashboard(container, { link, allowedOrigins, title, height })` for a
  single authorized dashboard frame pinned to configured Litabase origins.
- Link validation before mounting: HTTPS origin (localhost HTTP is allowed only
  for local development), UUID-shaped grant and dashboard IDs, a bounded token
  character set, and no query parameters or credentials.
- A fixed least-privilege iframe sandbox (`allow-scripts allow-same-origin`)
  with `referrerpolicy="no-referrer"`.
- Accessible loading, error, empty, and loaded states driven by the verified
  embed-shell handshake, with the token kept in page memory and never written to
  browser storage.
