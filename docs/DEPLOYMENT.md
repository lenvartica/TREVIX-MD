# ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ — Render deployment guide

This guide assumes a GitHub/GitLab repository containing this project and a
Render account with access to paid instance types (required for persistent
disks).

---

## 1. Provision the database

1. Render Dashboard → **New → PostgreSQL**.
2. Name: `trevix-xd-db`.
3. Region: choose the same region as the worker (lower latency).
4. Plan: `basic` or higher (production workloads should use a plan with
   backups/point-in-time recovery).
5. Create the database and copy the **Internal Database URL**.

The URL looks like:

```
postgresql://trevix:password@dpg-xxxxxxxx-a:5432/trevix_xd
```

Use the internal hostname for the worker (same region). Keep the external URL
only for administrative access from your machine.

---

## 2. Provision the background worker

### Option A — Blueprint (recommended)

1. Push `render.yaml` to the default branch (`main`).
2. Render Dashboard → **New → Blueprint**.
3. Select the repository. Render reads `render.yaml` and proposes:
   - a worker `trevix-xd`,
   - a PostgreSQL database `trevix-xd-db`,
   - a 1 GB disk mounted at `/var/data`.
4. Apply the blueprint.

`render.yaml` sets `numInstances: 1`. Do not scale the worker horizontally:
꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ uses per-session advisory locks, but a single instance is the
supported topology.

### Option B — Manual

Create a **Background Worker**:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build command | `npm ci` |
| Start command | `npm start` |
| Node version | `22.24.0` (environment variable `NODE_VERSION`) |
| Region | Same as the database |
| Instance type | Starter or higher (disk support) |

Add a **Disk**:

| Setting | Value |
| --- | --- |
| Name | `trevix-data` |
| Mount path | `/var/data` |
| Size | 1 GB (increase for long log retention) |

---

## 3. Configure environment variables

Open the worker's **Environment** tab and set:

```dotenv
NODE_VERSION=22.24.0
NODE_ENV=production
DATABASE_URL=<Internal Database URL>
DATABASE_SSL=true
STORAGE_DIR=/var/data
ADMIN_TOKEN=<openssl rand -hex 24>
AUTH_ENCRYPTION_KEY=<openssl rand -hex 32>
OWNER_JIDS=254712345678
LOG_LEVEL=info
MAX_ACTIVE_SESSIONS=5
AUTO_START_SESSIONS=true
DEFAULT_PREFIX=.
MEMORY_LIMIT_MB=512
```

Generate secrets locally:

```bash
openssl rand -hex 24   # ADMIN_TOKEN
openssl rand -hex 32   # AUTH_ENCRYPTION_KEY
```

**Critical:** store `AUTH_ENCRYPTION_KEY` in a password manager or offline
vault. It is not recoverable from the database. If it is lost, every session
must be re-authenticated.

Optional integrations default to enabled and use free public APIs. Disable them
if your egress policy requires it:

```dotenv
TRANSLATE_ENABLED=false
WEATHER_ENABLED=false
SHORTLINK_ENABLED=false
DEFINE_ENABLED=false
TIME_ENABLED=false
```

---

## 4. Deploy

1. Commit and push to `main` (or trigger **Manual Deploy → Deploy latest
   commit**).
2. Render runs `npm ci`, then `npm start`.
3. The worker connects to PostgreSQL, applies migrations and starts enabled
   sessions.

Expected startup log lines:

```
PostgreSQL connected
Database migration applied        (first deploy only)
Storage directories ready
Command registry loaded
Session manager started
꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ is running
```

---

## 5. Add the first WhatsApp account

Use **Render Shell** (worker → Shell) so the CLI runs in the same environment as
the worker.

### Pairing code (recommended on Render)

```bash
npm run session:add -- --id=main --phone=254712345678
```

The terminal prints an 8-character pairing code. On the phone:
**WhatsApp → Linked devices → Link with phone number** → enter the code.

When the CLI reports success, the credentials are in PostgreSQL. The running
worker connects the session within 30 seconds; if it does not, restart the
worker from the dashboard.

### QR code

```bash
npm run session:add -- --id=main
```

The QR is printed in the shell. Scan it with **WhatsApp → Linked devices →
Link a device**. Note that Render Shell sessions may time out; if the shell
disconnects before you scan, re-run the command.

Verify:

```bash
npm run session:list
npm run session:info -- --id=main
npm run health
```

---

## 6. Set the owner

Either set `OWNER_JIDS` before adding sessions, or send this from the owner's
WhatsApp account after the bot is connected:

```text
.setowner 254712345678
```

Confirm:

```text
.owner
.stats
.sessions
```

---

## 7. Verify the deployment

1. Send `.ping` from the linked account. The bot replies with latency.
2. Send `.menu` and `.runtime`.
3. Check logs for `WhatsApp connection established`.
4. Check the disk usage: `df -h /var/data` in the shell.
5. Run a backup: `npm run backup` and confirm a `.json.gz` file appears in
   `/var/data/backups`.

---

## 8. Operational commands on Render

Run these in the worker Shell:

```bash
npm run session:list
npm run session:info -- --id=main
npm run session:start -- --id=main
npm run session:stop -- --id=main
npm run session:remove -- --id=main --yes
npm run maintenance
npm run backup
npm run health
npm run migrate
```

The worker reconciles `enabled` sessions every 30 seconds. `session:start` and
`session:stop` take effect without a restart.

---

## 9. Deploy updates

```bash
git add .
git commit -m "Update ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂"
git push
```

Render builds and restarts the worker. Migrations run automatically at startup.
Check the logs for `Shutdown complete` from the previous instance before the new
one starts.

For zero-downtime maintenance of a single worker, accept a short disconnect:
WhatsApp sessions reconnect automatically from PostgreSQL credentials.

---

## 10. Scaling and multiple instances

Do **not** run more than one worker instance for the same sessions. If you
experiment with multiple instances:

- each session is protected by a PostgreSQL advisory lock and a lease;
- a session is only started by the instance that acquires its lock;
- the supported and tested configuration is `numInstances: 1`.

---

## 11. Cost and sizing notes

- A starter instance with 512 MB is sufficient for a handful of sessions with
  history sync disabled.
- Increase `MAX_ACTIVE_SESSIONS` only after observing memory usage via
  `.stats` or `npm run health`.
- The 1 GB disk is usually enough for media (3-day retention), rotated logs
  (14-day retention) and 7 compressed backups. Increase the disk if you raise
  retention.
