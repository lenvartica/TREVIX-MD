# ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ — Backup, recovery and disaster runbook

꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ uses two complementary recovery mechanisms:

1. **Render PostgreSQL backups** — the primary recovery path for the entire
   database, including encrypted credentials and Signal keys.
2. **Operational backups** — compressed JSON exports of non-authentication
   tables, created by the application for quick inspection and selective
   restore.

---

## 1. What must be backed up

| Asset | Where | Backup method |
| --- | --- | --- |
| Encrypted credentials | `wa_auth_credentials` | Render PostgreSQL backup |
| Encrypted Signal keys | `wa_signal_keys` | Render PostgreSQL backup |
| Sessions, settings, users, groups | PostgreSQL | Render backup + operational backup |
| `AUTH_ENCRYPTION_KEY` | Environment / secret store | Password manager, offline vault |
| `ADMIN_TOKEN` | Environment / secret store | Password manager, offline vault |
| Logs / media | Persistent disk | Not critical; regenerated |

**The encryption key is not stored in the database.** Without it, credentials
cannot be decrypted and every session must be re-authenticated.

---

## 2. Enable Render PostgreSQL backups

1. Render Dashboard → your PostgreSQL instance → **Backups**.
2. Enable automated backups (and point-in-time recovery if your plan supports
   it).
3. Choose a retention window that matches your recovery objectives.
4. Download a backup after major changes and store it encrypted off-site.

Document the restore procedure and test it at least once per quarter.

---

## 3. Operational backups

Created automatically every `BACKUP_INTERVAL_HOURS` (default 24) and manually:

```bash
npm run backup
npm run maintenance     # cleanup + backup (if enabled)
```

Each backup:

- is gzip-compressed JSON;
- contains a timestamp, app version and per-table row counts;
- is integrity-checked after writing (gunzip, JSON parse, SHA-256);
- is rotated to `BACKUP_RETENTION_COUNT` files;
- **excludes** `wa_auth_credentials` and `wa_signal_keys`.

Inspect an archive:

```bash
gunzip -c storage/backups/trevix-backup-<timestamp>.json.gz | jq '.tables | keys'
gunzip -c storage/backups/trevix-backup-<timestamp>.json.gz | jq '.tables.bot_settings'
```

---

## 4. Restore scenarios

### 4.1 Full database restore (recommended)

Use Render's PostgreSQL restore/point-in-time recovery:

1. Note the target recovery time.
2. Create a new database instance from the backup (or restore in place during a
   maintenance window).
3. Point `DATABASE_URL` at the restored instance.
4. Ensure `AUTH_ENCRYPTION_KEY` matches the key used when the backup was taken.
5. Restart the worker. Migrations are idempotent; sessions resume from stored
   credentials.

### 4.2 Selective operational restore

Use operational backups to recover configuration or user data without touching
authentication:

1. Stop the worker (or set `AUTO_START_SESSIONS=false` temporarily).
2. Extract the relevant table from the archive.
3. Review rows for conflicts (primary keys, foreign keys).
4. Insert/upsert with parameterised SQL inside a transaction.
5. Restart the worker and verify with `npm run health`.

Never import `bot_sessions` rows without their corresponding
`wa_auth_credentials` rows.

### 4.3 Lost encryption key

If `AUTH_ENCRYPTION_KEY` is lost or changed:

1. Sessions will fail with
   `Stored credentials ... could not be decrypted`.
2. Re-authenticate each session:
   ```bash
   npm run session:add -- --id=main --phone=254712345678
   ```
3. Alternatively remove and re-add the session:
   ```bash
   npm run session:remove -- --id=main --yes
   npm run session:add -- --id=main --phone=254712345678
   ```
4. User data, settings and group configuration remain intact.

### 4.4 Corrupted session credentials

If a session repeatedly fails to connect but is not logged out:

1. Check `npm run session:info -- --id=<id>` for the last error.
2. Restart the session: `.restart <id>` or `npm run session:start -- --id=<id>`.
3. If Signal state is corrupt, re-authenticate the session (remove + add). This
   creates fresh credentials; the account remains linked until you unlink it on
   the phone.

### 4.5 Disk loss (media/logs/backups)

The persistent disk is not the primary data store. After replacing the disk:

1. Restart the worker; directories are recreated automatically.
2. Media and logs are regenerated.
3. Operational backups can be restored from an off-site copy if you copied
   them.

---

## 5. Disaster recovery checklist

- [ ] Render PostgreSQL backups enabled and retention documented.
- [ ] `AUTH_ENCRYPTION_KEY` stored in a password manager (two custodians).
- [ ] `ADMIN_TOKEN` stored separately and rotated periodically.
- [ ] A recent operational backup copied off-site.
- [ ] Restore procedure tested against a staging database.
- [ ] Worker instance count confirmed at 1.
- [ ] `OWNER_JIDS` documented and reachable.
- [ ] Monitoring/alerting on worker logs and `.stats`.

---

## 6. Recovery time objectives (suggested)

| Scenario | Target | Notes |
| --- | --- | --- |
| Worker crash | < 1 minute | Render restarts the worker; sessions reconnect |
| Bad deploy | < 10 minutes | Redeploy previous commit |
| Database restore | < 1 hour | Depends on Render backup size/plan |
| Lost encryption key | Per session | Re-authenticate each WhatsApp account |
| Full region loss | < 4 hours | Restore database in another region, redeploy worker |

---

## 7. Security notes

- Encrypt backups at rest and in transit.
- Restrict database access to the worker's private network where possible.
- Never commit `.env`, backups or logs.
- Rotate `ADMIN_TOKEN` after any suspected exposure.
- Review `bot_audit_log` after recovery for unexpected administrative actions.
