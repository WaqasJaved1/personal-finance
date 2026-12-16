# Personal finance

Local, single-user personal finance app: React + TypeScript, FastAPI and PostgreSQL.
The backend APIs are not application-authenticated. Keep this stack local.

## Deploy locally with Docker and Nginx

Requires Docker Desktop (or Docker Engine) with Compose v2 supporting
`up --wait`. Start Docker before deploying.
On macOS, the deploy script also finds Docker Desktop at its standard application
path if the CLI is not on `PATH`. Manual `docker` commands below still require
the CLI on `PATH`.

1. Configure `backend/.env` using the [backend setup](./backend/README.md).
   Keep your existing bank credentials and `BANK_TOKEN_ENCRYPTION_KEY`; do not
   replace that key when switching to Docker.
2. In the root `.env`, keep the existing `POSTGRES_PASSWORD` and add
   `DOCKER_DATABASE_URL`, following [.env.example](./.env.example). Its hostname
   must be `db`, database/user `finance`, and password must match the existing
   database. Percent-encode special characters in the URL password. Do not copy
   the example over an existing `.env` or change an initialized database's password
   merely by changing environment variables.
3. Register **http://localhost:8080/auth/callback** as the bank OAuth redirect URI.
   The app deployment overrides `BANK_REDIRECT_URI` and `FRONTEND_URL` to use
   Nginx on localhost:8080. Use `localhost` consistently in your browser.
4. From the project root, run:

   ```sh
   bash scripts/deploy.sh
   ```

5. Open **http://localhost:8080**. Settings opens the admin pages.

The deploy pipeline validates Compose configuration without printing resolved
secrets, builds images (running frontend tests/build and backend regression
tests), then starts the stack and waits for health checks. PostgreSQL integration
tests are not run against your financial database during image builds.
If validation, tests, builds or health checks fail, deployment exits with an
error; it does not claim success.

### Deployment layout

- Nginx serves the static frontend and falls back to `index.html` for browser
  routes such as `/admin/transactions` and `/admin/categories`.
- `/api/*` is proxied to FastAPI with `/api` removed.
- `/auth/*` is proxied without rewriting, including the bank callback.
  The OAuth cookie's `/auth/callback` path is preserved. Tokens never reach
  the frontend; successful callbacks return to the Dashboard.
- By default, Nginx is published only on **127.0.0.1:8080**. The backend has no host port.
  PostgreSQL retains its existing localhost-only port for local development.
- Both app containers run as non-root users. Secrets are supplied only at
  runtime; allowlisted build contexts exclude environment files, financial
  exports, virtual environments and node_modules.
- Nginx request/error logs and Uvicorn access logs are disabled because URLs
  may contain account keys or OAuth codes. HTTP failures still reach clients;
  application/startup errors remain available in backend/container logs.
- Health checks gate startup. `/healthz` checks Nginx, while `/api/health`
  checks the backend. Neither endpoint verifies bank credentials or database
  permissions; check the app for those failures.

This is a local deployment, not a public hosting configuration. No TLS, login
gateway, remote publishing or registry uploads are added.

### Trusted-LAN access (optional)

To access the app from other devices on your trusted home network, add this Mac's
current LAN IPv4 address to the root `.env`, for example:

```dotenv
LAN_BIND_ADDRESS=192.168.1.50
```

Then run:

```sh
bash scripts/deploy.sh --lan
```

The optional [compose.lan.yaml](./compose.lan.yaml) overlay adds that specific
address on port 8080 while preserving localhost access. Other devices open
`http://<LAN_BIND_ADDRESS>:8080`; the backend and database are not published on
the LAN. No wildcard `0.0.0.0` binding is added.

Complete bank authorization on the hosting Mac at **http://localhost:8080**.
The registered bank callback and frontend return URL remain localhost-only.
Once connected, other devices can view/manage stored data and manually sync
using the backend's existing bank connection; do not start bank login from them.

The app still has no authentication or HTTPS. Any device able to reach this
address can read or modify financial data. Use only a trusted network, do not
enable router port forwarding, and use firewall restrictions if needed. Guest
Wi-Fi isolation or the Mac firewall may prevent other devices from connecting.

The IP can change unless your router reserves it for this Mac. Update
`LAN_BIND_ADDRESS` and redeploy if it changes. Binding an IP is not a Wi-Fi-name
restriction: another network could assign the same address.

Use `--lan` for subsequent LAN deployments. Running `bash scripts/deploy.sh`
without it removes the additional LAN binding and restores localhost-only access.

### Updates and operations

Re-run `bash scripts/deploy.sh` after changing code. The overlay
[compose.app.yaml](./compose.app.yaml) extends the original database-only
[compose.yaml](./compose.yaml); existing `docker compose up -d db` usage is unchanged.
The deployment reuses the same `postgres_data` volume and does not delete data.
Back up the database and encryption key separately before significant updates.

```sh
# Show status without revealing environment values.
docker compose -f compose.yaml -f compose.app.yaml ps

# Check the reverse proxy and backend.
curl --fail http://localhost:8080/healthz
curl --fail http://localhost:8080/api/health

# Stop only the app containers, leaving PostgreSQL available.
docker compose -f compose.yaml -f compose.app.yaml stop web backend
```

Do not use `down -v` unless you explicitly intend to delete stored financial data.
If port 8080 is occupied, stop the known conflicting service before deploying.

For Vite development rather than Docker, see the [frontend README](./frontend/README.md).
