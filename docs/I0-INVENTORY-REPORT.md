# I0 · Clean install inventory (#18)

Tested b11755e60ed7bd155e9103065623a22a1a428aa5 on Darwin arm64, Node 22.14.0, npm 10.9.2, Docker 29.7.2 and Compose 5.5.1. From the repository root with Docker running, run

```sh
sh backend/tests/clean-install.sh b11755e
```

The script exports the committed tree into a temporary directory, runs npm ci and npm run build in frontend, then builds and starts production Compose with fresh storage and host ports disabled. Requires Compose support for !reset, openssl and network access. Only use trusted commits. Omit the argument to test HEAD.

**Observed exit 0 in 41 seconds**, including teardown. Local caches were available. Vite warned about the 675.49 kB JS chunk. nginx served the title, same-origin JS and CSS with correct MIME types. Proxy health passed. Bootstrap returned 201 and the authenticated admin endpoint returned 200 with one account. Compose removed the test volume, network, containers and local API image.

| Area | Finding and follow-up |
| --- | --- |
| Startup | The README clone placeholder is corrected in I0. Operators still need a host frontend build. nginx mounts frontend/dist. PostgreSQL and API have health checks. nginx has no readiness probe. |
| TLS | Production publishes 443 but docker/nginx.conf listens on 80 only. Terminate TLS upstream before external use. Verify actual HTTPS separately. |
| Credentials | The harness generates fresh database, JWT, encryption and bootstrap secrets, excludes checkout .env files and disables SMTP. Production injects secrets through environment variables visible to container administrators. Preserve the matching encryption key for recovery. |
| Packaging | nginx:alpine, postgres:16-alpine and node:20-alpine are mutable. Pin release artifacts in I1. Verify offline startup and all browser requests separately. |

This run did not exercise public ports, browser interactions, upgrades, restores or email delivery.
