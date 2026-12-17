# I1 · Internal Docker release

Use a **new installation** for this rehearsal. This bundle uses its own metadata volume. It does not import an existing installation. Use a matching Linux container architecture and Docker with Compose v2.24 or newer.

## Obtain the bundle

Download the Linux amd64 artifact from a successful trusted CI run and unpack it. Alternatively, on a connected build machine with the target architecture, run `sh docker/release/build.sh` from the repository root. The last line names the temporary output directory. Transfer compose.yaml and images.tar together to an empty folder. No source tree or host Node installation is needed on the target.

The builder pins base images by digest and installs dependencies from lockfiles. The generated Compose file references local tags derived from image IDs. Tags are mutable. Use only a trusted archive and load it before startup. The archive contains no installation secrets.

## Start locally

In the bundle folder, create a private .env file. Use a password manager to replace each placeholder with a different random 64-character hexadecimal string. Keep a protected backup. Existing shell variables override .env.

```dotenv
POSTGRES_PASSWORD=<database-password>
JWT_SECRET=<signing-key>
ENCRYPTION_KEY=<credential-key>
BOOTSTRAP_TOKEN=<first-admin-code>
LITABASE_PORT=8080
```

Choose a unique Compose project name if the default litabase is already in use. Keep the same name across restarts.

```sh
docker load -i images.tar
docker compose up -d --wait --pull never --no-build
docker compose ps
```

Open http://127.0.0.1:8080 and register the first administrator using the bootstrap token. Remove only BOOTSTRAP_TOKEN from .env and run the same up command again. Sign in with the original credentials. Losing ENCRYPTION_KEY prevents decryption of stored connection credentials.

Only nginx publishes a loopback port. PostgreSQL and the API stay inside Compose. The API starts listening after migrations and scheduler setup. nginx checks the UI and proxied health endpoint. All three services restart unless stopped. This local HTTP bundle does not provide public HTTPS or SMTP.

## Stop and recreate

Run `docker compose down` without the volume deletion flag. Reuse the same project name, archive and secrets when starting again. Keep the previous bundle for rollback testing. Do not start an older version on migrated data without a compatible backup and a verified restore plan.

## Verification

Run `sh backend/tests/release-smoke.sh` from a development checkout with Node, OpenSSL and Docker. It builds and loads the archive, disables pulls and builds during startup, checks frontend assets, registers an administrator and verifies login after recreation. Only the isolated test project loses its volume. The test reuses the builder daemon. A separate disconnected host and browser walkthrough remain to be qualified.
