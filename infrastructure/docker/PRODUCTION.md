# AquaOps — Production Docker Compose

Runs on a single small VPS (sized for a **2 GB RAM** instance): `caddy`,
`frontend`, `backend`, `redis`. **PostgreSQL/PostGIS is not run here —
Supabase is the production database.** Kafka and the event worker are not
deployed here either — see "Kafka and the worker are not deployed here"
below.

## 0. VPS setup (one-time, before the first deploy)

This section assumes a fresh Ubuntu 24.04 VPS (e.g. from AIC Cloud) with only
root/initial access. Do this once per VPS.

### 0.1 Create a non-root user

```bash
adduser deploy
usermod -aG sudo deploy
# Copy your SSH public key so you can log in as `deploy` directly, then:
su - deploy
```

Do the rest of this section, and every later deploy, as `deploy` — not root.

### 0.2 Firewall (ufw)

Only SSH and HTTP need to be reachable from the internet — every other
service in this Compose file is internal-only (see "Only Caddy publishes
ports" below). AIC Cloud's own edge proxy terminates HTTPS and forwards
plain HTTP to this VPS, so port 443 does not need to be open here at all
(see §7).

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw enable
sudo ufw status
```

### 0.3 Install Docker

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker deploy
# Log out and back in (or `newgrp docker`) so the group membership takes effect
docker --version
docker compose version
```

### 0.4 Add swap

A 2 GB VPS has little headroom once Docker, the OS, and this stack's own
container memory limits are all accounted for — `docker compose build`
(especially compiling/installing the backend's scientific Python
dependencies: numpy, scipy, pandas) and simultaneous container startup can
both briefly spike above physical RAM. A swap file absorbs that without the
OOM killer taking down a container mid-deploy.

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h   # confirm swap is active
```

### 0.5 Get the code onto the server

```bash
git clone https://github.com/samyaksand/AquaOps.git
cd AquaOps
```

(Or `scp`/rsync the repository if it isn't on GitHub.)

### 0.6 Point DNS at the VPS

This deployment uses AIC Cloud's custom-domain setup rather than an A
record pointed directly at the VPS: AIC's own edge proxy terminates HTTPS
(its own certificate) and forwards plain HTTP to this VPS's port 80, so the
VPS's IP is never exposed to DNS at all, and Caddy here does not manage TLS
(see §7 and `infrastructure/docker/Caddyfile`).

In the AIC Cloud dashboard, attach `aquaops.samyaksand.com` as a custom
domain for this deployment. AIC provides two DNS records to create at your
domain registrar (exact record contents come from the AIC dashboard, not
from this document):

- A **TXT** record, `_aic-verify.aquaops.samyaksand.com`, proving domain
  ownership to AIC.
- A **CNAME** record, `aquaops.samyaksand.com` → `qs5gy.aiccloud.online`
  (AIC's own edge hostname for this deployment), which is what actually
  routes traffic.

No A record is created or needed. If the domain's nameservers are
Cloudflare, set the proxy status to **DNS only** (grey cloud, not orange)
for this record — AIC's edge is already the TLS-terminating, routing layer;
proxying it through Cloudflare on top would add a second proxy hop with no
actual certificate for Caddy to present, and nothing here to make "Full
(strict)" mode work against (see the note in the Caddyfile).

DNS propagation can take a few minutes; Caddy will retry its certificate
request automatically, so there's no need to wait before starting the stack.

### 0.7 Create `backend/.env.production`

```bash
cp backend/.env.production.example backend/.env.production
# then edit backend/.env.production and fill in the real Supabase DATABASE_URL
```

See §1 below for what each field means. Never commit this file — it's
gitignored.

### 0.8 Daily Supabase keep-alive ping

Supabase's free tier pauses a project after about a week of no database
activity, which this app would otherwise never trigger on its own at low
traffic (it only queries Supabase when a request actually needs the
network state). A lightweight daily cron job prevents that by making one
trivial query through the backend's own `/api/v1/network` endpoint (an
existing route, not a new one), which reaches the database like any other
request:

```bash
crontab -e
```

Add:

```
0 6 * * * curl -fsS https://aquaops.samyaksand.com/api/v1/network >/dev/null 2>&1
```

This runs once a day at 06:00 server time. It's a plain read against the
already-seeded network, so it has no side effects — if the project is on a
paid tier (or Supabase changes this pause policy), this cron job is
harmless to leave in place.

## 1. Required environment variables

Create `backend/.env.production` (not committed) from
`backend/.env.production.example`. All fields are read by
`backend/app/core/config.py`:

| Variable | Notes |
|---|---|
| `ENVIRONMENT` | `production` |
| `DEBUG` | `false` |
| `DATABASE_URL` | Supabase connection string, `postgresql+asyncpg://...` |
| `DATABASE_ECHO` | `false` |
| `CORS_ORIGINS` | `["https://aquaops.samyaksand.com"]` — only matters if the frontend is ever split to a different origin than the backend; the default same-origin setup below never hits CORS |
| `REDIS_URL` | `redis://redis:6379/0` (the `redis` service on this same Compose network) |
| `KAFKA_BOOTSTRAP_SERVERS` | Unused while `KAFKA_ENABLED=false` (default) — see "Kafka and the worker are not deployed here" below |
| `KAFKA_ENABLED` | `false` |

Frontend variables are **optional build args**, not runtime env vars (Vite
inlines them at build time) — see `frontend/.env.production.example`. Leave
both unset for the default, recommended single-origin setup described below.
Only set them (via shell env before `docker compose build`) if the frontend
and backend are ever deployed on different domains.

## 2. Start production

Use `scripts/deploy-production.sh` (run from the repository root on the VM)
rather than calling `docker compose` by hand — it fails fast on a missing
`backend/.env.production`, pulls the latest code safely (fast-forward only,
no force reset), builds/starts the stack, runs migrations, and verifies
every service's health before printing a summary. It is safe to rerun after
every code update.

**Normal deployment** (every deploy after the first):

```bash
./scripts/deploy-production.sh
```

**First deployment only** — after the script finishes once on a brand-new
(empty) database, run the one-time seed it prints in its summary:

```bash
cd infrastructure/docker
docker compose -f docker-compose.production.yml exec -T backend python -m app.db.seed
```

The seed is idempotent (it only inserts rows that don't already exist), so
it is safe to run again if you're ever unsure whether it already ran — but
`deploy-production.sh` never runs it automatically, so an existing
production database is never silently reseeded or reset by a routine deploy.

If you prefer to run the steps manually instead of the script:

```bash
cd infrastructure/docker
docker compose -f docker-compose.production.yml up -d --build
docker compose -f docker-compose.production.yml exec -T backend alembic upgrade head
```

(No `--env-file` flag is needed for `docker compose` itself unless you are
also overriding `VITE_API_BASE_URL`/`VITE_WS_BASE_URL` as shell variables at
build time — the backend container already reads `backend/.env.production`
directly via `env_file:` in the compose file.)

## 3. Stop production

```bash
docker compose -f docker-compose.production.yml down
```

Add `-v` only if you intentionally want to drop the named network (there is
no database volume here to lose — Supabase holds that data).

## 4. View logs

```bash
docker compose -f docker-compose.production.yml logs -f            # all services
docker compose -f docker-compose.production.yml logs -f backend    # one service
```

## 5. Check service health

`scripts/deploy-production.sh` already checks all of this at the end of
every deployment and prints a summary. To check independently at any time:

```bash
docker compose -f docker-compose.production.yml ps          # health/state column
curl https://aquaops.samyaksand.com/                         # frontend, via Caddy + DNS
curl https://aquaops.samyaksand.com/api/v1/health             # backend, via Caddy + frontend proxy
```

Only Caddy publishes a port to the host (see "Only Caddy publishes ports"
below), so there is no `localhost:8080` to curl directly from outside the
VM — the two checks above go through the real public domain and TLS. From
inside the VM, the same checks work against the internal network too:

```bash
docker compose -f docker-compose.production.yml exec frontend wget -qO- http://127.0.0.1:8080/
docker compose -f docker-compose.production.yml exec frontend wget -qO- http://aquaops-backend:8000/api/v1/health
```

All four services (`caddy`, `frontend`, `backend`, `redis`) define a
`healthcheck`; `docker compose ps` shows `healthy`/`unhealthy` once each has
passed its `start_period`.

Rollback considerations are covered in one place — §8.7, at the end of this
document.

## 6. Supabase vs. the VM

| Runs on Supabase | Runs on the VM (this Compose file) |
|---|---|
| PostgreSQL + PostGIS (the only persistent store) | caddy (TLS termination, reverse proxy, the only published port) |
| | frontend (nginx + static SPA) |
| | backend (FastAPI, stateless) |
| | redis (short-TTL cache + pub/sub fanout — not persisted) |

Redis stays on the VM rather than moving to a managed service: the backend
already treats it as best-effort infrastructure (a cache fault degrades to
"no live relay", never a failed request — see `CLAUDE.md`, "Events &
Cache"), so there is no data-loss risk in running it as a plain, unpersisted
container here.

### Kafka and the worker are not deployed here

`app/events/` (Kafka transport) and `app/worker.py` (the standalone
Kafka → Redis relay process) exist fully in the codebase and still run in
local dev (`docker-compose.yml`) and the Kubernetes/Helm path, but neither
is deployed on this single-VPS Compose file, and `KAFKA_ENABLED=false` by
default in `.env.production.example`.

This is safe because of **what the worker actually does**: it relays
Kafka-published events into Redis pub/sub so that a WebSocket client
connected to one backend **process** still sees a result computed by a
**different** backend process (e.g. another replica, or an HTTP request
handled by a different worker). With exactly one `backend` container here,
there is only one process — a command sent over `/api/v1/ws` is broadcast
directly, in-process, to every connected client by
`app/realtime/handlers.py` the moment the result is computed, with no Kafka
or Redis relay involved at all. Live updates work identically with Kafka off.

To restore the full event-relay pipeline later (e.g. if this ever scales to
multiple backend replicas), add the `kafka` service back to
`docker-compose.production.yml` (copy it from `docker-compose.yml`), add a
`worker` service (same image as `backend`, `command: ["python", "-m",
"app.worker"]`), add both to `backend`'s `depends_on`, and set
`KAFKA_ENABLED=true` in `backend/.env.production`.

## 7. Caddy, AIC Cloud's edge proxy, and domain assumptions

- One public domain, `aquaops.samyaksand.com`, attached to this deployment
  via AIC Cloud's custom-domain feature (see §0.6). AIC's own edge proxy
  terminates HTTPS with its own certificate and forwards plain HTTP to this
  VPS's port 80. **Only the `caddy` service publishes a port to the host**
  (80) — `frontend`, `backend`, and `redis` are reachable only on the
  internal `aquaops` Docker network, never from outside the VM. See
  `infrastructure/docker/Caddyfile`.
- Caddy does **not** manage TLS or redirect HTTP to HTTPS here
  (`auto_https off`, listening on `:80` only) — there is no certificate for
  it to present, since AIC's edge is the actual TLS-terminating layer.
  Caddy's only job is reverse-proxying everything, including the
  `/api/v1/ws` WebSocket upgrade, to `frontend:8080`, which in turn
  reverse-proxies `/api/` to `backend` on the same internal network
  (`frontend/nginx.conf`, unchanged from the existing dev/Kubernetes setup).
- Caddy's `trusted_proxies private_ranges` directive trusts
  `X-Forwarded-For`/`X-Forwarded-Proto` from the actual upstream hop
  (AIC's edge proxy reaching this container over the Docker-internal
  network) and forwards that same trusted value onward. The backend runs
  `uvicorn ... --proxy-headers`, so it reads those headers and sees the
  real client IP rather than AIC's edge proxy's own address.
- **If this domain is ever also proxied through Cloudflare** on top of
  AIC's edge, set it to **DNS only** (grey cloud), not proxied. AIC's edge
  is already the TLS-terminating, routing layer for this domain; a second
  proxied layer in front of it has no real certificate to validate against
  and no reason to exist here.

## 8. Backup and recovery

**What is backed up, and where:**

| Data | Where it lives | Lost if the VM is destroyed? |
|---|---|---|
| PostgreSQL + PostGIS (the network, allocations persisted to it, everything `app/db/seed.py` creates) | Supabase | **No** — the VM never holds this database; see §8.1 |
| Application/infrastructure code | Git (GitHub or wherever `origin` is hosted) | No — `git clone` recovers it in full |
| `backend/.env.production` (real production secrets) | Wherever it is stored outside the repo (see §8.3) — **not** this VM alone, **not** Git | **Yes, if it has no copy elsewhere** — see §8.3 |
| Redis cache (this VM's container) | Only on the VM, unpersisted | Yes — but see §8.1: this is short-TTL cache data the backend already treats as best-effort, never authoritative, so its loss is not a data-loss event. A restart simply means the cache repopulates on the next request; allocation/scenario results themselves are computed synchronously and returned directly to the requesting client regardless of Redis's state. |
| Docker named volumes on this VM | — | N/A — this production Compose file defines no named volumes. Caddy has no TLS/ACME state to lose: AIC Cloud's edge proxy terminates HTTPS, and Caddy here runs with `auto_https off`, so it never performs ACME at all (see §7). |

### 8.1 Database — Supabase, not the VM

Production PostgreSQL/PostGIS runs on Supabase, reached via `DATABASE_URL`
in `backend/.env.production` — the VM never runs Postgres itself (see §6,
"Supabase vs. the VM"). **Losing the VM does not mean losing the database.**
This repository does not document a specific Supabase backup/retention
policy — none is configured or verified from this codebase; check Supabase's
own project settings/dashboard for whatever backup policy is actually
enabled there.

### 8.2 Application recovery — if the VPS is lost

1. Provision a replacement VM (any machine capable of running Docker).
2. Install Docker and Git on it.
3. `git clone` this repository.
4. Recreate `backend/.env.production` from the securely stored production
   configuration (see §8.3 — **never** from Git, since it is not there).
5. Run `./scripts/deploy-production.sh` from the repository root.
6. Run the initial seed (`docker compose -f docker-compose.production.yml
   exec -T backend python -m app.db.seed`) **only if** the Supabase database
   is genuinely empty — it is idempotent, but there is no reason to run it
   against a database that already has data, since the deploy script already
   ran migrations.
7. Verify using the checklist in §8.6 below.
8. Point AIC Cloud's custom-domain attachment at the replacement VM/deployment (§8.5).

### 8.3 Configuration recovery — secrets are never in Git

`backend/.env.production` is gitignored (`.gitignore`) specifically so it
can never be committed — see `backend/.env.production.example` and
`frontend/.env.production.example` for the *shape* of what it needs, with
placeholder values only. The real file must be stored securely outside this
repository (a password manager, a secrets manager, or equivalent — whichever
your team already uses) so it can be restored onto a replacement VM. This
document does not invent or store any actual credential.

### 8.4 Code recovery — Git is the source of truth

All application and infrastructure code (backend, frontend, Dockerfiles,
Compose files, this script) is recovered in full by cloning the Git
repository — nothing on the VM itself is authoritative for code. Docker
named volumes on this VM are **not** backups of production data: this
production Compose file defines no named volumes at all, and even where a
named volume exists elsewhere (e.g. the *development* Compose's
`postgres_data`), a Docker volume living only on one VM is a single point of
failure, not a backup, and is never where production data lives.

### 8.5 DNS recovery

`aquaops.samyaksand.com` is attached as a custom domain to this deployment
through AIC Cloud's dashboard (see §0.6), routed via a CNAME to
`qs5gy.aiccloud.online` rather than an A record pointed at the VM's IP
directly. After replacing the VM, re-point AIC's custom-domain attachment at
the new deployment in the AIC dashboard; the CNAME and TXT verification
records at the domain registrar do not need to change, since they target
AIC's edge hostname, not the VM's own IP.

### 8.6 Recovery verification checklist

After any recovery (VM replacement, redeploy, or rollback), confirm:

- [ ] VM is reachable (SSH / network access works)
- [ ] `docker compose -f docker-compose.production.yml ps` shows all four
      services (`caddy`/`frontend`/`backend`/`redis`) `healthy`
- [ ] Backend can reach Supabase (migrations applied without a connection
      error — `scripts/deploy-production.sh` already fails loudly here)
- [ ] Migrations are at `head` (`alembic current` matches `alembic heads`
      inside the `backend` container)
- [ ] `curl https://aquaops.samyaksand.com/api/v1/health` returns `{"status":"ok"}`
- [ ] Frontend loads over HTTPS (`curl -I https://aquaops.samyaksand.com/` → `200`)
- [ ] WebSocket connects — open the app in a browser and confirm the header
      shows "Live updates: Live", not "offline"/"connecting"
- [ ] The browser shows a valid padlock on `https://aquaops.samyaksand.com`
      (this comes from AIC Cloud's edge certificate, not Caddy; Caddy itself
      has no certificate to check here — see §7)
- [ ] `aquaops.samyaksand.com`'s custom-domain attachment still points at
      this deployment in the AIC Cloud dashboard, and its CNAME (to
      `qs5gy.aiccloud.online`) and TXT verification record are both still
      present at the domain registrar (§0.6)
- [ ] Demo Mode runs end-to-end in the browser (Launch Demo → Run Allocation
      → Scenario → Reallocate → Decision Analysis) against the real
      recovered backend

### 8.7 Rollback principle

- **Code**: to roll back the application, use Git — identify the last
  known-good commit or tag, check it out on the VM
  (`git checkout <previous-commit-or-tag>`), and redeploy
  (`./scripts/deploy-production.sh`, or the manual steps in §2). The
  script's fast-forward-only pull will refuse to silently overwrite a
  rollback you've checked out locally — it only pulls when your current
  branch is behind `origin`, so check out the older revision explicitly
  before rerunning it.
- **Database**: **never** run `alembic downgrade` automatically, as part of
  any script — `scripts/deploy-production.sh` does not and will not do
  this. Rolling back a migration against the production Supabase database
  is a deliberate, manual, data-aware decision: a code rollback does not
  imply a schema rollback is safe, or even necessary — confirm whether the
  older application revision is compatible with the current (possibly
  newer) schema before deciding whether `alembic downgrade <revision>` is
  actually warranted, and only then run it by hand.
- **Containers**: `docker compose -f docker-compose.production.yml down`
  stops everything without removing the Supabase data (there is no local
  database volume to lose) or the named Docker network's configuration.
