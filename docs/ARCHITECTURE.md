# ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ — architecture

## 1. Design goals

| Goal | Implementation |
| --- | --- |
| Multiple independent accounts | One Baileys socket + one auth store per session, isolated in a `Map` |
| Durable authentication | PostgreSQL tables with AES-256-GCM encryption; no local auth files |
| Safe multi-worker operation | PostgreSQL advisory lock + lease per session |
| Predictable resource use | History sync off, bounded caches, batched auth writes, media on demand |
| Maintainability | Modular commands, repository-only SQL, typed errors, tests |
| Operability | CLI administration, structured logs, metrics, health checks, backups |

---

## 2. Component map

```
┌─────────────────────────────────────────────────────────────────────┐
│                              Worker                                 │
│                                                                     │
│  config ──► logger ──► database pool ──► migrator ──► repository    │
│                                                                     │
│  storage manager ──► media / logs / backups / cleanup               │
│                                                                     │
│  command registry ──► executor ──► permissions / cooldown / rate    │
│                                                                     │
│  session manager                                                    │
│    ├── session A: auth store ──► socket ──► events ──► handler      │
│    ├── session B: auth store ──► socket ──► events ──► handler      │
│    └── session C: ...                                               │
│                                                                     │
│  metrics / health / diagnostics                                     │
└─────────────────────────────────────────────────────────────────────┘
              │                              │
              ▼                              ▼
       PostgreSQL (primary)          Persistent disk (media/logs/backups)
```

---

## 3. Session isolation

Each session entry contains:

- `socket` — the Baileys socket for that account only.
- `authStore` — a `PostgresAuthStore` bound to the session id.
- `reconnect` — a `ReconnectController` with its own timer.
- `groupCache` — per-session group metadata cache.
- `detach` — removes only the listeners this session registered.
- `status`, `lastError`, `reconnectAttempts`, `startedAt`.

`startSession` is idempotent: a second call while the session is starting or
connected returns the existing entry and never creates a second socket.
`stopSession` clears the reconnect timer, detaches listeners, ends the socket,
flushes authentication, releases the advisory lock and removes the entry.

A failure inside one session is caught in `startSession`/`_reconnect` and logged;
other sessions continue.

---

## 4. Authentication storage

Baileys expects `{ creds, keys: { get, set }, saveCreds }`.

`PostgresAuthStore` implements it against two tables:

- `wa_auth_credentials` — one encrypted row per session.
- `wa_signal_keys` — one encrypted row per `(session, key_type, key_id)`.

Supported key categories include `pre-key`, `session`, `sender-key`,
`sender-key-memory`, `app-state-sync-key`, `app-state-sync-version`,
`lid-mapping`, `device-list`, `tctoken`, `identity-key` and `message-secret`.

### Serialization

`BufferJSON.replacer/reviver` from Baileys is used for all JSON, preserving
`Buffer`/`Uint8Array` fields. `app-state-sync-key` values are converted with
`proto.Message.AppStateSyncKeyData.fromObject` on read.

### Encryption

- AES-256-GCM, 96-bit random IV per record, 128-bit auth tag.
- AAD = `trevix:v1:<session>:<type>:<id>` (or `...:creds`), binding ciphertext
  to its logical location.
- Wrong key or tampered data throws `EncryptionError`.

### Write-behind batching

`keys.set()` merges into a pending map and schedules a flush:

- default window 250 ms or 100 entries;
- flush runs one transaction (bulk upsert + deletes);
- reads observe pending writes;
- failed flushes re-queue entries and retry with exponential backoff;
- `close()` flushes before shutdown.

This keeps WhatsApp's high-frequency key writes from becoming one transaction
per key while PostgreSQL remains authoritative.

---

## 5. Multi-worker safety

- `pg_try_advisory_lock(hashtext('trevix:session:<id>'))` is acquired on a
  dedicated connection for the session's lifetime.
- `bot_sessions.owner_instance` and `lease_expires_at` record ownership and are
  refreshed every 30 seconds.
- `bot_sessions.start_requested` records explicit start intent so
  `AUTO_START_SESSIONS=false` can keep pre-existing sessions offline while new
  CLI-added sessions still connect.
- If a worker dies, PostgreSQL releases the advisory lock; the lease expires and
  another instance can take over.
- The supported topology remains one worker instance (`numInstances: 1`).

---

## 6. Message pipeline

1. Baileys `messages.upsert` with type `notify`.
2. `parseIncomingMessage` validates and normalises; own messages, status
   broadcasts and newsletters are dropped.
3. In-memory TTL dedupe (bounded) then PostgreSQL `message_events` insert with
   `ON CONFLICT DO NOTHING RETURNING id` — the authoritative dedupe gate.
4. User activity upsert.
5. Blocklist check (30 s cache, invalidated by block/unblock commands).
6. Group moderation (antilink/antispam/antibadword); admins are exempt.
7. Prefix/command parse.
8. Rate limit (sliding window, owners exempt).
9. Permission check (`user`/`admin`/`owner`; group admin verified against live
   group metadata).
10. Cooldown (per user/command; owners exempt).
11. Handler execution with a context object.
12. Command history, statistics, XP and metrics.

Per-message and per-command error handling ensures one malformed message or
failing command cannot crash the worker.

---

## 7. Command engine

- Recursive discovery of `src/commands/*`.
- Metadata validation: name pattern, description, category, permission,
  aliases, cooldown, handler.
- Duplicate names/aliases are rejected with a logged error; a broken module is
  skipped.
- Registry lookup by name or alias.
- `ctx` provides reply/send/react/delete helpers, permission predicates,
  repository access, storage and metrics.

---

## 8. Storage

- **Media**: MIME allow-list, size limit, SHA-256 content addressing, safe
  filenames, traversal protection, age-based cleanup. Downloads happen only
  when a command needs them.
- **Logs**: Pino multistream (stdout + rotating file), redaction, size rotation,
  age pruning.
- **Backups**: gzip JSON of operational tables, SHA-256 verification, rotation,
  no credentials/Signal keys.
- **Database retention**: expired dedupe rows, old command history and audit
  entries are removed on the cleanup interval.

---

## 9. Reliability

- Exponential reconnect with jitter and a maximum delay; one timer per session.
- `loggedOut` (401) and `connectionReplaced` (440) never auto-reconnect.
- Graceful shutdown on `SIGTERM`/`SIGINT`: stop sessions, flush auth, close
  storage and the pool, then exit.
- `uncaughtException` triggers a fatal log and graceful shutdown with exit 1;
  `unhandledRejection` is logged (never silently ignored).
- Migrations are transactional and checksum-verified.
- Health checks cover database latency/pool, session states and memory.

---

## 10. Configuration validation

`loadConfig` collects all validation errors and throws a single `ConfigError`
listing them. It rejects:

- missing/invalid `DATABASE_URL`,
- missing/weak `ADMIN_TOKEN`,
- invalid `AUTH_ENCRYPTION_KEY` (not 32 bytes),
- invalid numeric ranges, booleans and `NODE_ENV`,
- malformed `OWNER_JIDS`.

The configuration object is frozen after validation.

---

## 11. Testing strategy

- 74 tests in total, including unit tests with fake sockets and in-memory repositories for parsing,
  dedupe, cooldowns, permissions and reconnect logic.
- Integration tests against a disposable PostgreSQL database for migrations,
  repository operations, auth persistence, session isolation and CLI.
- Auth-flow tests simulate QR and pairing-code authentication with a mocked
  Baileys socket, verifying credentials are persisted and reloadable.
- No test requires a real WhatsApp account or network access.
