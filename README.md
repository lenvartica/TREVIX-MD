# TREVIX XD

**Multi-session WhatsApp automation platform for DECAN KONNECT**

> Intelligent Automation. Unlimited Possibilities.

TREVIX XD is a production-oriented Node.js worker that connects several WhatsApp
accounts through [Baileys](https://baileys.wiki), stores all authentication
material encrypted in PostgreSQL, and exposes a modular command engine with
per-session settings, group moderation, owner administration and scheduled
maintenance. It runs as a **Render Background Worker** — no web dashboard, no
HTTP server, and no personal computer required.

---

## Table of contents

1. [What TREVIX XD is](#1-what-trevix-xd-is)
2. [Technology stack](#2-technology-stack)
3. [Project architecture](#3-project-architecture)
4. [Prerequisites](#4-prerequisites)
5. [Local installation](#5-local-installation)
6. [Environment variables](#6-environment-variables)
7. [PostgreSQL configuration](#7-postgresql-configuration)
8. [Database migration](#8-database-migration)
9. [Adding WhatsApp accounts](#9-adding-whatsapp-accounts)
10. [QR authentication](#10-qr-authentication)
11. [Pairing-code authentication](#11-pairing-code-authentication)
12. [Adding commands](#12-adding-commands)
13. [Setting the bot owner](#13-setting-the-bot-owner)
14. [Render deployment](#14-render-deployment)
15. [Persistent storage](#15-persistent-storage)
16. [Database backups](#16-database-backups)
17. [Session recovery](#17-session-recovery)
18. [Troubleshooting](#18-troubleshooting)
19. [Security](#19-security)
20. [Updating and redeploying](#20-updating-and-redeploying)
21. [Testing](#21-testing)
22. [Known limitations](#22-known-limitations)
- [Appendix A — Command reference](#appendix-a--command-reference)

---

## 1. What TREVIX XD is

TREVIX XD is a WhatsApp automation backend with:

- **Multiple independent WhatsApp accounts** in one process. Each session has
  its own socket, credentials, Signal keys, reconnect timer, settings, users,
  groups and statistics.
- **PostgreSQL as the source of truth.** Credentials and every Signal key
  category are stored encrypted (AES-256-GCM) in PostgreSQL. There are no local
  JSON auth files.
- **A modular command engine** with 50 commands across general, user, group,
  utility, media and owner categories.
- **Group moderation** (antilink, antispam, antibadword), welcome/goodbye
  messages, admin-only commands and real WhatsApp admin checks.
- **Owner administration from WhatsApp** (`owner` permission commands) and a
  **secure CLI** for session lifecycle, migrations, maintenance and backups.
- **Reliability**: exponential reconnect backoff, logged-out detection,
  per-session isolation, graceful shutdown on `SIGTERM`, and PostgreSQL
  advisory locks so two workers can never own the same session.
- **Resource discipline**: history sync disabled, group metadata cached,
  bounded message deduplication, media downloaded only on demand, rotated logs,
  retention cleanup and compressed operational backups.

---

## 2. Technology stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js 22+ (ES modules) |
| WhatsApp | `@whiskeysockets/baileys` 7.3.1 |
| Database | PostgreSQL 14+ via `pg` 8.23.1 |
| Logging | `pino` 9.13.1 (structured JSON, redaction, rotation) |
| Image processing | `sharp` 0.35.6 |
| QR generation | `qrcode` 1.5.4 |
| Configuration | `dotenv` 16.6.1 |
| Hosting | Render Background Worker + Render PostgreSQL + Render persistent disk |
| Tests | Node.js built-in test runner (`node --test`) |

Critical dependencies are pinned to exact versions. Baileys is pinned because
its authentication and event APIs change between releases.

---

## 3. Project architecture

```
TREVIX-XD/
├── src/
│   ├── index.js                 Worker bootstrap + graceful shutdown
│   ├── config.js                Validated environment configuration
│   ├── logger.js                Pino logger with redaction + rotating file sink
│   ├── bot/
│   │   ├── connection.js        Baileys socket factory + terminal QR rendering
│   │   ├── session-manager.js   Multi-session lifecycle, locks, reconnects
│   │   ├── reconnect.js         Exponential backoff with jitter
│   │   ├── events.js            Socket event wiring (connection, creds, messages, groups)
│   │   ├── message-handler.js   Central incoming-message pipeline
│   │   ├── message-parser.js    Pure message normalisation
│   │   └── moderation.js        Antilink / antispam / antibadword
│   ├── auth/
│   │   ├── auth-store.js        PostgreSQL-backed Baileys auth state
│   │   ├── credentials.js       Credential validation + safe summaries
│   │   └── encryption.js        AES-256-GCM with AAD binding
│   ├── commands/
│   │   ├── registry.js          Automatic discovery + metadata validation
│   │   ├── parser.js            Prefix / argument parsing
│   │   ├── permissions.js       user / admin / owner checks
│   │   ├── cooldown.js          Cooldowns + sliding-window rate limiting
│   │   ├── context.js           Command execution context
│   │   ├── executor.js          Permission → cooldown → handler → statistics
│   │   ├── general/ user/ group/ utility/ media/ owner/
│   ├── database/
│   │   ├── connection.js        Pool, transactions, health checks
│   │   ├── repository.js        All SQL (parameterised)
│   │   ├── migrator.js          Versioned transactional migrations
│   │   ├── locks.js             PostgreSQL advisory locks
│   │   └── migrations/001_init.sql
│   ├── storage/
│   │   ├── manager.js           Storage orchestrator
│   │   ├── media.js             MIME/size-validated, content-addressed media
│   │   ├── cleanup.js           Retention cleanup scheduler
│   │   ├── backups.js           Compressed, verified operational backups
│   │   └── log-stream.js        Size-rotating log sink
│   ├── cli/
│   │   ├── index.js             CLI dispatch (ADMIN_TOKEN required)
│   │   ├── args.js              Argument parsing + validation
│   │   ├── sessions.js          Session / migration / maintenance commands
│   │   └── pairing.js           QR + pairing-code authentication
│   ├── monitoring/
│   │   ├── metrics.js           Counters, gauges, timings
│   │   ├── health.js            Database/session/memory health checks
│   │   └── diagnostics.js       Runtime diagnostics
│   ├── services/
│   │   ├── http.js              Bounded HTTP client for optional integrations
│   │   └── calculator.js        Safe arithmetic evaluator (no eval)
│   └── utils/                   Errors, JIDs, text, retry, TTL cache, paths
├── storage/                     Runtime media, logs, backups, tmp (gitignored)
├── scripts/                     check, migrate, maintenance, backup
├── tests/                       74 automated tests
├── render.yaml
├── package.json / package-lock.json
└── .env.example
```

### Request flow

```
WhatsApp message
  → Baileys messages.upsert
  → parse + validate (ignore own/broadcast/newsletter)
  → in-memory + PostgreSQL deduplication
  → user activity update
  → blocklist check
  → group moderation (antilink/antispam/antibadword)
  → prefix/command parse
  → rate limit → permission → cooldown
  → command handler
  → command history + session statistics + XP
```

### Session lifecycle

```
registered (CLI) → startSession → advisory lock → PostgreSQL auth state
  → Baileys socket → QR/pairing (first time) → open → connected
  → close → logged_out? stop : schedule reconnect (backoff + jitter)
  → stopSession → detach listeners → close socket → flush auth → release lock
```

---

## 4. Prerequisites

- **Node.js 22.0.0 or newer** (developed and tested on 22.24.0).
- **PostgreSQL 14+** (Render PostgreSQL, or a local instance).
- A WhatsApp account per session (each account must be linked as a device).
- On Render: a paid instance type that supports persistent disks.

Check your Node version:

```bash
node --version   # must print v22.x or newer
```

---

## 5. Local installation

```bash
git clone <your-repository-url> trevix-xd
cd trevix-xd

# Install the exact dependency tree from package-lock.json
npm ci

# Create your local configuration
cp .env.example .env
```

Edit `.env` (see section 6). Minimum for local development:

```dotenv
NODE_ENV=development
DATABASE_URL=postgresql://trevix:password@localhost:5432/trevix_xd
DATABASE_SSL=false
ADMIN_TOKEN=replace-with-a-random-token-at-least-16-chars
AUTH_ENCRYPTION_KEY=replace-with-64-hex-characters
OWNER_JIDS=254712345678
STORAGE_DIR=./storage
```

Generate secrets:

```bash
openssl rand -hex 24   # ADMIN_TOKEN
openssl rand -hex 32   # AUTH_ENCRYPTION_KEY
```

Run the database migrations, then add your first WhatsApp account:

```bash
npm run migrate
npm run session:add -- --id=main --phone=254712345678
```

Start the worker:

```bash
npm start
```

Stop it with `Ctrl+C` (graceful shutdown) or `SIGTERM` in production.

---

## 6. Environment variables

All variables are validated at startup. Invalid security-critical values abort
the process instead of falling back to insecure defaults. See
[`.env.example`](.env.example) for the complete annotated list.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development`, `test` or `production` |
| `DATABASE_URL` | **yes** | — | PostgreSQL connection string |
| `DATABASE_SSL` | no | auto | `true` enables TLS (Render). `false` for local trusted DB |
| `DB_POOL_MAX` | no | `10` | Maximum pooled connections |
| `DB_IDLE_TIMEOUT_MS` | no | `30000` | Idle client timeout |
| `DB_CONNECTION_TIMEOUT_MS` | no | `15000` | Connection acquisition timeout |
| `DB_STATEMENT_TIMEOUT_MS` | no | `30000` | Per-statement timeout |
| `APP_NAME` | no | `TREVIX XD` | Display name |
| `LOG_LEVEL` | no | `info` | `trace`…`fatal`, `silent` |
| `ADMIN_TOKEN` | **yes** | — | CLI administration token (≥ 16 chars) |
| `AUTH_ENCRYPTION_KEY` | **yes** | — | 32-byte AES-256-GCM key (64 hex chars) |
| `OWNER_JIDS` | no | — | Comma-separated owner JIDs or phone numbers |
| `MAX_ACTIVE_SESSIONS` | no | `5` | Maximum simultaneously connected sessions |
| `AUTO_START_SESSIONS` | no | `true` | Connect *all* enabled sessions at boot; when `false`, only sessions added or started explicitly connect |
| `DEFAULT_PREFIX` | no | `.` | Command prefix |
| `MESSAGE_DEDUPE_TTL_SECONDS` | no | `86400` | Deduplication retention |
| `MAX_MESSAGE_LENGTH` | no | `4096` | Outgoing message truncation |
| `DEFAULT_COOLDOWN_SECONDS` | no | `2` | Default per-user command cooldown |
| `AUTH_BATCH_WINDOW_MS` | no | `250` | Signal-key write batching window |
| `AUTH_MAX_BATCH_SIZE` | no | `100` | Flush threshold for pending auth writes |
| `MEDIA_MAX_AGE_DAYS` | no | `3` | Media retention |
| `MEDIA_MAX_SIZE_MB` | no | `25` | Maximum downloadable media |
| `MEDIA_ALLOWED_MIME` | no | see example | MIME allow-list |
| `LOG_RETENTION_DAYS` | no | `14` | Rotated log retention |
| `LOG_MAX_SIZE_MB` | no | `20` | Rotation threshold per log file |
| `BACKUP_ENABLED` | no | `true` | Scheduled operational backups |
| `BACKUP_RETENTION_COUNT` | no | `7` | Backups kept |
| `BACKUP_INTERVAL_HOURS` | no | `24` | Backup interval |
| `CLEANUP_INTERVAL_HOURS` | no | `6` | Cleanup interval |
| `COMMAND_HISTORY_RETENTION_DAYS` | no | `30` | Command history retention |
| `AUDIT_LOG_RETENTION_DAYS` | no | `180` | Audit retention |
| `RECONNECT_BASE_DELAY_MS` | no | `2000` | First reconnect delay |
| `RECONNECT_MAX_DELAY_MS` | no | `300000` | Reconnect delay cap |
| `RECONNECT_JITTER_RATIO` | no | `0.2` | Randomised delay spread |
| `RECONNECT_MAX_ATTEMPTS` | no | `12` | Reconnect attempts before error state |
| `RATE_LIMIT_MAX` | no | `15` | Commands per user per window |
| `RATE_LIMIT_WINDOW_MS` | no | `10000` | Rate-limit window |
| `TRANSLATE_ENABLED` … `TIME_ENABLED` | no | `true` | Optional external integrations |
| `MEMORY_LIMIT_MB` | no | `512` | Memory warning threshold |
| `HEALTH_CHECK_INTERVAL_MINUTES` | no | `5` | Health check interval |
| `STORAGE_DIR` | no | `./storage` | Persistent disk path |

**Never commit `.env`.** It is listed in `.gitignore`.

---

## 7. PostgreSQL configuration

TREVIX XD requires a PostgreSQL database. On Render, create a PostgreSQL
instance and use its **Internal Database URL** as `DATABASE_URL`.

Local example:

```bash
createdb trevix_xd
psql trevix_xd -c "CREATE EXTENSION IF NOT EXISTS pgcrypto;"
```

`pgcrypto` is not required (encryption happens in Node.js), but the database
user needs `CREATE`, `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the schema.
Render PostgreSQL grants these to the database owner by default.

Schema highlights:

| Table | Purpose |
| --- | --- |
| `bot_sessions` | Session identity, status, lease, reconnect state |
| `wa_auth_credentials` | Encrypted Baileys credentials (AES-256-GCM) |
| `wa_signal_keys` | Encrypted Signal key categories |
| `bot_users` | Users, XP, level, balance, activity |
| `bot_settings` | Per-session settings (`prefix`, `owners`, …) |
| `message_events` | Deduplication + minimal activity metadata (no bodies) |
| `command_history` | Command execution statistics |
| `bot_audit_log` | Administrative audit trail |
| `group_settings` | Welcome/goodbye/moderation configuration |
| `blocked_users` | Per-session blocklist |
| `premium_users` | Premium access with optional expiry |
| `session_statistics` | Per-session counters |

All statements are parameterised, multi-write operations use transactions, and
the schema includes foreign keys, check constraints and indexes for the actual
access patterns.

---

## 8. Database migration

Migrations run automatically at worker startup. You can also run them manually:

```bash
npm run migrate
```

- Migration files live in `src/database/migrations/` and are named
  `NNN_description.sql` (`001_init.sql` creates the schema, `002_session_start_requested.sql`
  adds the explicit-start flag).
- Applied versions and SHA-256 checksums are recorded in `schema_migrations`.
- Each migration runs in a transaction. A failure rolls back and leaves the
  database untouched.
- A migration that is modified after being applied is rejected (checksum
  mismatch). Create a new migration instead.
- Existing data is never dropped by the runner.

---

## 9. Adding WhatsApp accounts

Every administrative command requires a valid `ADMIN_TOKEN` (validated during
configuration load). The CLI never prints credentials or tokens.

### Register a session

QR authentication (recommended):

```bash
npm run session:add -- --id=main --label="Main Account"
```

Pairing-code authentication:

```bash
npm run session:add -- --id=business --phone=254712345678
```

The session is registered in PostgreSQL, then the CLI opens a temporary Baileys
socket to complete authentication. Credentials are persisted immediately. After
the CLI exits, the worker connects the session using the stored credentials.

### Session administration

```bash
npm run session:list
npm run session:info -- --id=main
npm run session:start -- --id=main
npm run session:stop -- --id=main
npm run session:remove -- --id=main --yes
```

- `session:start` / `session:stop` change the `enabled` flag. The running
  worker reconciles sessions every 30 seconds, so no restart is required.
- `AUTO_START_SESSIONS=false` keeps existing sessions offline after a worker
  restart, while a session added with `session:add` (or explicitly started with
  `session:start`) still connects. This is tracked by `bot_sessions.start_requested`
  and is safe across restarts.
- `session:remove --yes` permanently deletes the session, its credentials,
  Signal keys and data. It refuses to run without `--yes`.

### Session limits

`MAX_ACTIVE_SESSIONS` caps simultaneously connected accounts. Additional enabled
sessions start automatically when slots free up (for example after a session is
stopped or fails).

---

## 10. QR authentication

1. Run `npm run session:add -- --id=main`.
2. The QR code is rendered in the terminal (and therefore in Render logs when
   run from a Render Shell).
3. On the phone: **WhatsApp → Settings → Linked devices → Link a device**.
4. Scan the QR. The CLI detects the successful connection, persists credentials
   and exits.
5. Start the worker: `npm start`.

QR codes expire. If the QR expires, re-run the command; a new QR is generated.

> Baileys 7 deprecated `printQRInTerminal`. TREVIX XD renders QR codes itself
> from the `connection.update` event using the `qrcode` package.

---

## 11. Pairing-code authentication

```bash
npm run session:add -- --id=main --phone=254712345678
```

- The phone number must be in international format without `+` (country code
  included).
- The CLI requests an 8-character pairing code from WhatsApp and displays it in
  the terminal. The code is **not** written to logs.
- On the phone: **WhatsApp → Linked devices → Link with phone number**, then
  enter the code.
- The CLI waits for registration, persists credentials and exits.
- Expired or rejected pairing requests produce a meaningful error; re-run the
  command to request a fresh code.

To force a method explicitly:

```bash
npm run session:add -- --id=main --method=qr
npm run session:add -- --id=main --method=pair --phone=254712345678
```

---

## 12. Adding commands

Commands are auto-discovered from `src/commands/{general,user,group,utility,media,owner}`.

Create `src/commands/utility/hello.js`:

```js
export default {
    name: 'hello',                 // required, lowercase, unique
    aliases: ['hi'],               // optional, unique
    category: 'utility',           // general | user | group | utility | media | owner
    description: 'Greet the sender.',
    usage: '.hello [name]',
    permission: 'user',            // user | admin | owner
    cooldown: 3,                   // optional seconds
    groupOnly: false,              // optional
    async handler(ctx) {
        const name = ctx.args[0] ?? ctx.mention(ctx.senderJid);
        await ctx.reply(`👋 Hello ${name}!`);
    }
};
```

Metadata is validated at startup. Duplicate names or aliases are rejected with a
warning, and a module that throws while loading is skipped without stopping the
worker. The command is available immediately after the next restart.

Useful `ctx` properties: `session`, `manager`, `sock`, `parsed`, `args`,
`rawArgs`, `prefix`, `db` (repository), `logger`, `config`, `metrics`, `storage`,
`reply`, `sendImage`, `sendSticker`, `sendDocument`, `react`, `deleteMessage`,
`getGroupMetadata`, `isGroupAdmin`, `isBotAdmin`, `isOwner`, `isPremium`,
`getOwners`, `getSettings`, `getUser`, `mention`.

Disable a command per session from the CLI settings table or extend the owner
command set; the registry also honours `disabled_commands` in `bot_settings`.

---

## 13. Setting the bot owner

Owner-only commands require an explicitly configured owner JID. TREVIX XD never
treats an arbitrary sender as an administrator.

### Option A — environment variable

```dotenv
OWNER_JIDS=254712345678,254798765432@s.whatsapp.net
```

At startup, these are merged into every session's `owners` setting.

### Option B — WhatsApp owner command

As an existing owner:

```text
.setowner 254712345678
.setowner list
.setowner remove 254798765432
```

The last owner cannot be removed. Owner commands are restricted to the `owner`
permission and are logged in `bot_audit_log` where applicable.

---

## 14. Render deployment

### 14.1 Create the resources

1. Push this repository to GitHub/GitLab.
2. In Render, choose **New → Blueprint** and select the repository containing
   `render.yaml`. Render provisions:
   - a **Background Worker** (`trevix-xd`) running `npm ci` then `npm start`,
   - a **PostgreSQL** database (`trevix-xd-db`),
   - a **persistent disk** mounted at `/var/data` (1 GB).
3. If you prefer manual setup, create:
   - **PostgreSQL** (any paid plan; note the Internal Database URL),
   - **Background Worker** with build command `npm ci` and start command
     `npm start`,
   - a **Disk** mounted at `/var/data`.

### 14.2 Environment variables

Set these in the worker's **Environment** tab:

| Key | Value |
| --- | --- |
| `NODE_VERSION` | `22.24.0` |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Internal Database URL from the PostgreSQL instance |
| `DATABASE_SSL` | `true` |
| `STORAGE_DIR` | `/var/data` |
| `ADMIN_TOKEN` | random 48-hex token (secret) |
| `AUTH_ENCRYPTION_KEY` | `openssl rand -hex 32` (secret — back this up separately) |
| `OWNER_JIDS` | your phone number(s) |
| `LOG_LEVEL` | `info` |
| `MAX_ACTIVE_SESSIONS` | `5` (or your limit) |

Never commit secrets. Render's `sync: false` entries in `render.yaml` are
intentionally left for the dashboard.

### 14.3 Deploy and add a session

The worker starts automatically after deploy and runs migrations. To add the
first WhatsApp account, open a **Render Shell** for the worker:

```bash
npm run migrate
npm run session:add -- --id=main --phone=254712345678
npm start        # the shell runs the worker; keep it open during authentication
```

In practice, run the worker normally (the dashboard starts it) and use the
shell only for `session:add`, which starts its own temporary socket. After the
CLI reports success, the running worker picks up the session within 30 seconds
(or restart the worker).

### 14.4 Verify

```bash
npm run health
npm run session:list
npm run session:info -- --id=main
```

Check the worker logs for `WhatsApp connection established` and
`TREVIX XD is running`. Send `.ping` from the linked account.

### 14.5 Important Render notes

- Use **exactly one worker instance** (`numInstances: 1`). PostgreSQL advisory
  locks also prevent two instances from owning the same session, but a single
  instance is the supported topology.
- Render sends `SIGTERM` on deploys/scaling. TREVIX XD flushes authentication
  writes and closes sockets before exiting.
- Background Workers do not need HTTP health checks or uptime pings. Do not add
  an HTTP server.
- The persistent disk is required for logs, temporary media and operational
  backups. PostgreSQL remains the primary persistent store.

---

## 15. Persistent storage

`STORAGE_DIR` (default `./storage`, `/var/data` on Render) contains:

| Directory | Contents | Retention |
| --- | --- | --- |
| `media/` | Content-addressed temporary media downloaded by commands | `MEDIA_MAX_AGE_DAYS` |
| `logs/` | Structured JSON logs, size-rotated | `LOG_RETENTION_DAYS` |
| `backups/` | Compressed operational backups | `BACKUP_RETENTION_COUNT` |
| `tmp/` | Transient files | Cleanup |

Media rules:

- Only downloaded when a command explicitly requires it (sticker, toimage).
- MIME allow-list and `MEDIA_MAX_SIZE_MB` enforced.
- Identical content is stored once (SHA-256 content addressing).
- Filenames are generated internally; caller input never reaches the path.
- Path traversal is rejected.

Log rules:

- JSON lines to stdout (Render log drain) and a rotating file.
- Secrets are redacted at the logger boundary.
- Rotation by `LOG_MAX_SIZE_MB`; old files deleted after `LOG_RETENTION_DAYS`.

---

## 16. Database backups

There are two complementary strategies:

### 16.1 Render PostgreSQL backups (primary recovery)

Use Render's managed PostgreSQL backup/point-in-time recovery facilities to
restore the database, including encrypted credentials and Signal keys. This is
the primary authentication recovery path.

**Back up `AUTH_ENCRYPTION_KEY` separately** (password manager, Render secret
store, offline vault). Without it, encrypted credentials cannot be decrypted
and every session must be re-authenticated.

### 16.2 Operational backups (application-level)

TREVIX XD creates gzip-compressed JSON exports of operational tables:

```bash
npm run backup
npm run maintenance
```

Scheduled backups run every `BACKUP_INTERVAL_HOURS`; retention is
`BACKUP_RETENTION_COUNT`. Each archive is integrity-checked after writing
(gunzip + JSON parse + SHA-256) and rotated automatically.

Operational backups **never include** `wa_auth_credentials` or
`wa_signal_keys`. They contain sessions, settings, users, group settings,
blocklists, premium list, statistics, recent command history and audit entries.

Manual verification:

```bash
npm run backup
ls -lh storage/backups
```

Restore an operational backup (example using `jq` and `psql`):

```bash
gunzip -c storage/backups/trevix-backup-<timestamp>.json.gz | jq '.tables.bot_settings'
```

Import individual tables with your own SQL/ETL process after reviewing the
payload. Do not restore a backup over a live database without a maintenance
window.

---

## 17. Session recovery

### Automatic reconnect

On connection loss (except logged-out or replaced), the session schedules a
reconnect with exponential backoff and jitter:

```
2s → 4s → 8s → … → 5 min (capped), with ±20% jitter
```

After `RECONNECT_MAX_ATTEMPTS` failures the session enters `error` status and
stops retrying. Restart it with:

```bash
npm run session:start -- --id=main
```

or the owner command `.restart main`.

### Logged-out sessions

If WhatsApp reports the device was logged out (401), the session is marked
`logged_out` and **does not reconnect**. Re-authenticate:

```bash
npm run session:add -- --id=main --phone=254712345678
```

or delete and re-add:

```bash
npm run session:remove -- --id=main --yes
npm run session:add -- --id=main --phone=254712345678
```

### Connection replaced

If another client uses the same credentials (440), the session does not
reconnect. Ensure only one TREVIX XD worker owns the session.

### Worker restart

Credentials and Signal keys are in PostgreSQL, so a worker restart resumes all
sessions without re-authentication. Pending Signal-key writes are flushed on
graceful shutdown; if the process is killed hard, Baileys can regenerate
pre-keys and sessions as needed.

### Session leases

Each running session holds a PostgreSQL advisory lock and a database lease
(`owner_instance`, `lease_expires_at`). If a worker dies, the lock is released
by PostgreSQL and the lease expires, allowing another instance to take over
safely.

---

## 18. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `ConfigError: DATABASE_URL is required` | Missing env var | Set `DATABASE_URL` |
| `ConfigError: AUTH_ENCRYPTION_KEY ... 32-byte` | Wrong key format | Use 64 hex chars or 44 base64 chars |
| `Stored credentials ... could not be decrypted` | Wrong `AUTH_ENCRYPTION_KEY` | Restore the original key or re-authenticate |
| `Session "x" is not registered` | Session never added | `npm run session:add -- --id=x ...` |
| `MAX_ACTIVE_SESSIONS reached` | Limit too low | Raise `MAX_ACTIVE_SESSIONS` or stop unused sessions |
| QR never appears | Network blocked or wrong method | Check outbound access; re-run with `--method=qr` |
| Pairing code fails | Invalid phone format | Use international digits, e.g. `254712345678` |
| Bot cannot kick/mute | Bot is not a group admin | Promote the bot in WhatsApp |
| `Connection replaced` | Two clients with same credentials | Stop the other client; keep one worker |
| Session stuck in `error` | Reconnect attempts exhausted | `.restart <id>` or `npm run session:start -- --id=<id>` |
| Logs grow too fast | Low `LOG_MAX_SIZE_MB`/retention | Adjust `LOG_MAX_SIZE_MB` and `LOG_RETENTION_DAYS` |
| Memory warning | Too many sessions/media | Raise `MEMORY_LIMIT_MB` or reduce `MAX_ACTIVE_SESSIONS` |
| Migrations fail | Schema drift/checksum | Read the error; create a new migration, never edit applied ones |

Run diagnostics:

```bash
npm run health
npm run session:info -- --id=main
```

Inside WhatsApp (owner): `.stats`, `.sessions`, `.sessioninfo`.

---

## 19. Security

- **Encryption at rest**: credentials and Signal keys use AES-256-GCM with a
  fresh 96-bit IV per record. AAD binds each ciphertext to its session, key
  type and key id, so records cannot be swapped between rows or sessions.
- **Key management**: `AUTH_ENCRYPTION_KEY` is environment-only. Back it up
  separately from the database. Losing it requires re-authentication.
- **No plaintext credentials in backups or logs.** Pino redacts credential,
  token, pairing-code and key fields. Pairing codes are printed to the terminal
  only, never logged.
- **Parameterised SQL everywhere.** No string concatenation of user input into
  SQL.
- **Input validation**: session ids, phone numbers, command names, prefixes,
  MIME types, media sizes and file paths are validated.
- **Path traversal protection**: media filenames are generated internally and
  resolved within the media directory.
- **Permission model**: `user`, `admin` (real WhatsApp group admin check) and
  `owner` (explicit configured JIDs). Sender-supplied admin claims are never
  trusted.
- **Rate limiting and cooldowns**: sliding-window per-user rate limiting plus
  per-command cooldowns; owners bypass both.
- **Administration**: every CLI command requires `ADMIN_TOKEN`. There is no
  HTTP endpoint and no dashboard.
- **Audit trail**: administrative actions are recorded in `bot_audit_log`.
- **Safe command execution**: no shell execution from messages; the calculator
  uses a parser, not `eval`.
- **External integrations** are optional, bounded by timeouts and response
  sizes, and disabled gracefully when switched off or unavailable.
- **Database safety**: advisory locks prevent duplicate session ownership;
  migrations are transactional and checksum-verified.

Operational security checklist:

1. Use a long random `ADMIN_TOKEN` and rotate it if exposed.
2. Store `AUTH_ENCRYPTION_KEY` in a password manager, not in the repository.
3. Restrict database network access (Render private networking where possible).
4. Keep the worker instance count at 1.
5. Review `bot_audit_log` periodically.
6. Do not add untrusted command modules without reviewing their metadata and
   permissions.

---

## 20. Updating and redeploying

```bash
# Local
git pull
npm ci
npm run check
npm test

# Render
git push            # Render auto-deploys the worker
```

Render deploys run `npm ci` and restart the worker. Migrations run at startup;
they are idempotent and never drop data. To avoid session interruption:

1. Deploy during a quiet period.
2. Confirm the previous worker has shut down (logs show `Shutdown complete`).
3. Verify with `npm run health` and `.ping`.

If you change `AUTH_ENCRYPTION_KEY`, existing credentials cannot be decrypted.
Either keep the original key or re-authenticate every session after the change.

Rollback: redeploy the previous commit. Database migrations are
forward-compatible by design; never downgrade the schema manually.

---

## 21. Testing

```bash
npm run check     # static verification: syntax, imports, lockfile, config, registry
npm test          # 74 automated tests (Node built-in runner)
```

Tests cover configuration validation, AES-256-GCM encryption, Baileys
serialization, PostgreSQL-backed auth persistence, migrations, repository
operations, session isolation, reconnect backoff, message parsing and
deduplication, command registration/permissions/cooldowns, storage cleanup,
backup rotation, QR/pairing flows (mocked sockets), CLI administration and
graceful shutdown.

Database tests use a disposable PostgreSQL database. Set `TEST_DATABASE_URL`
to override the default `postgresql://postgres@127.0.0.1:55432/trevix_test`.

No real WhatsApp account is required: all WhatsApp sockets in the test suite
are mocked.

---

## 22. Known limitations

- **One worker instance** is the supported topology. Multiple instances are
  prevented from owning the same session by advisory locks, but session
  affinity is not load-balanced.
- **External utility commands** (translate, weather, shortlink, define, time)
  depend on free public APIs. They are disabled gracefully when unavailable or
  switched off; they are not part of the core guarantee.
- **Broadcast** sends to registered users of one session with a fixed 800 ms
  spacing; very large lists take time and are capped at 200 recipients.
- **Group moderation** requires the bot to be a group administrator to delete
  messages. Without admin rights, moderation logs the failure and warns.
- **Media commands** depend on `sharp` native binaries. Render's Node runtime
  supports them; unusual architectures may require a build toolchain.
- **WhatsApp policy**: automation must comply with WhatsApp's terms. Use
  TREVIX XD responsibly and avoid spam.

---

## Appendix A — Command reference

Permissions: **user** = anyone · **admin** = real WhatsApp group admin · **owner** = configured owner JID.

### General (10)

| Command | Aliases | Usage | Description |
| --- | --- | --- | --- |
| `menu` | `start` | `.menu [category]` | Show the command menu, optionally filtered by category. |
| `help` | `commands` | `.help [command]` | Show help for a command or list command categories. |
| `ping` | `pong` | `.ping` | Measure the round-trip latency between the bot and WhatsApp. |
| `alive` | `status` | `.alive` | Show whether the bot is online and summarise its runtime. |
| `runtime` | `uptime` | `.runtime` | Show process uptime, memory and CPU usage. |
| `profile` | `me`, `mystats` | `.profile` | Show your rank, level, balance and activity. |
| `owner` | `creator`, `dev` | `.owner` | Show the configured bot owners. |
| `info` | `bot` | `.info` | Show bot, database and storage information. |
| `botinfo` | `about`, `techinfo` | `.botinfo` | Show detailed technical information about the bot. |
| `version` | `ver` | `.version` | Show the application and dependency versions. |

### User / economy (6)

| Command | Aliases | Usage | Description |
| --- | --- | --- | --- |
| `register` | `reg`, `signup` | `.register` | Register your profile to earn XP, coins and daily rewards. |
| `unregister` | `unreg` | `.unregister` | Remove your registration (statistics are kept). |
| `rank` | `level` | `.rank` | Show your rank and level on this session. |
| `leaderboard` | `top`, `lb` | `.leaderboard` | Show the top users by XP for this session. |
| `daily` | `claim`, `bonus` | `.daily` | Claim your daily coin reward. |
| `balance` | `bal`, `coins`, `wallet` | `.balance` | Show your coin balance. |

### Group (14)

| Command | Aliases | Permission | Usage | Description |
| --- | --- | --- | --- | --- |
| `groupinfo` | `gi`, `group` | user | `.groupinfo` | Show information about the current group. |
| `tagall` | `mentionall`, `everyone` | admin | `.tagall [message]` | Mention every group participant. |
| `hidetag` | `hmt`, `invisibletag` | admin | `.hidetag [message]` | Mention everyone without visible names. |
| `kick` | `remove` | admin | `.kick @user [@user2 ...]` | Remove mentioned users from the group. |
| `add` | `invite` | admin | `.add 254712345678` | Add a phone number to the group. |
| `promote` | `admin` | admin | `.promote @user` | Promote mentioned users to group administrator. |
| `demote` | `unadmin` | admin | `.demote @user` | Demote mentioned group administrators. |
| `mute` | `close`, `lock` | admin | `.mute` | Restrict the group to admins only (announcement mode). |
| `unmute` | `open`, `unlock` | admin | `.unmute` | Allow all participants to send messages again. |
| `welcome` | `wel` | admin | `.welcome [on\|off] [message]` | Enable/disable welcome messages, or set a custom message. |
| `goodbye` | `bye`, `leave` | admin | `.goodbye [on\|off] [message]` | Enable/disable goodbye messages, or set a custom message. |
| `antilink` | `nolink` | admin | `.antilink [on\|off]` | Delete messages containing links. |
| `antispam` | `nospam` | admin | `.antispam [on\|off]` | Delete repeated messages sent in a short window. |
| `antibadword` | `filter`, `badword` | admin | `.antibadword [on\|off\|add <word>\|remove <word>\|list]` | Manage the bad-word filter for this group. |

### Utility (7)

| Command | Aliases | Usage | Description |
| --- | --- | --- | --- |
| `calc` | `math`, `calculate` | `.calc 2 + 2 * 3` | Evaluate a safe arithmetic expression (`+ - * / % ^`). |
| `translate` | `tr` | `.translate [lang] <text>` | Translate English text into another language (MyMemory). |
| `shortlink` | `short`, `shorten` | `.shortlink <url>` | Shorten a URL using is.gd. |
| `weather` | `forecast` | `.weather Nairobi` | Show current weather for a city (Open-Meteo). |
| `define` | `dictionary`, `meaning` | `.define serendipity` | Look up the English definition of a word. |
| `time` | `clock`, `datetime` | `.time [Nairobi\|Europe/London]` | Show the current time in a city or IANA time zone. |
| `qr` | `qrcode`, `makeqr` | `.qr https://example.com` | Generate a QR code image from text or a URL. |

### Media (2)

| Command | Aliases | Usage | Description |
| --- | --- | --- | --- |
| `sticker` | `stick`, `stiker` | `.sticker` (reply to an image) | Convert an image into a WhatsApp sticker. |
| `toimage` | `img`, `unstick` | `.toimage` (reply to a sticker) | Convert a sticker into an image. |

### Owner (11)

| Command | Aliases | Usage | Description |
| --- | --- | --- | --- |
| `restart` | `reload` | `.restart [sessionId\|all]` | Restart one session or every enabled session. |
| `shutdown` | `stopbot`, `poweroff` | `.shutdown` | Gracefully stop the worker process. |
| `sessions` | `list`, `accounts` | `.sessions` | List all WhatsApp sessions and their runtime state. |
| `sessioninfo` | `session`, `sinfo` | `.sessioninfo [sessionId]` | Show detailed information about a session. |
| `maintenance` | `cleanup`, `maint` | `.maintenance` | Run retention cleanup, media expiry and backup rotation. |
| `broadcast` | `announce` | `.broadcast <message>` | Send a message to all registered users of this session. |
| `setprefix` | `prefix` | `.setprefix <prefix>` | Change the command prefix for this session. |
| `block` | `ban` | `.block @user [reason]` | Block a user from using the bot on this session. |
| `unblock` | `unban` | `.unblock @user` | Remove a user from this session blocklist. |
| `setowner` | `addowner`, `owneradd` | `.setowner <jid\|phone> [...]` · `.setowner remove <jid>` · `.setowner list` | Add or remove bot owners for this session. |
| `stats` | `metrics`, `botstats` | `.stats` | Show worker metrics, sessions and database health. |

**Totals:** 50 commands, 78 aliases, 6 categories.


---

## License and ownership

Proprietary software for **DECAN KONNECT**. All rights reserved.

**TREVIX XD — Intelligent Automation. Unlimited Possibilities.**
#   T R E V I X - M D  
 