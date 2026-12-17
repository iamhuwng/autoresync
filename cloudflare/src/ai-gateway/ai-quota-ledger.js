import { DurableObject } from 'cloudflare:workers';
import { MODEL_IDS, isKnownModelId } from './tasks/routing.ts';
import {
  computeCooldownUntilMs,
  dayBucketForProvider,
  minuteBucket,
  nextDailyResetMs,
  nextMinuteResetMs,
} from './quota-time.ts';

const KEY_PREFIX = 'ai-key:';
const NON_QUOTA_COOLDOWN_REASONS = new Set(['auth', 'key_unavailable']);
const MAX_KV_LIST_PAGES = 2;
const MAX_KV_KEY_READS = 35;
const MAX_KV_ALIAS_DELETES = 10;

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function uuidFromKeyHash(keyHash) {
  const hex = String(keyHash).slice(0, 32).toLowerCase();
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function rowToPublicKey(row) {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    keyPreview: row.key_preview,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}

function kvSafeMetadata(entry) {
  return {
    id: entry.id,
    provider: entry.provider,
    label: entry.label,
    keyPreview: entry.keyPreview,
    isActive: entry.isActive,
    createdAt: entry.createdAt,
    createdBy: entry.createdBy,
  };
}

/**
 * Single-writer SQLite Durable Object for AI Gateway quota pools,
 * API key metadata (secrets stay in AI_KEYS KV), and per-model switches.
 */
export class AiQuotaLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this._mutationChain = Promise.resolve();
    this._bootstrapped = false;
    this._bootstrapInFlight = null;
    this._ensureSchema();
  }

  _ensureSchema() {
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS ledger_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        label TEXT NOT NULL,
        key_preview TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        created_by TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_provider_hash
        ON api_keys (provider, key_hash);
      CREATE TABLE IF NOT EXISTS pool_state (
        provider TEXT NOT NULL,
        key_id TEXT NOT NULL,
        model TEXT NOT NULL,
        minute_bucket INTEGER NOT NULL DEFAULT 0,
        requests_this_minute INTEGER NOT NULL DEFAULT 0,
        day_bucket TEXT NOT NULL DEFAULT '',
        requests_today INTEGER NOT NULL DEFAULT 0,
        cooldown_until INTEGER NOT NULL DEFAULT 0,
        cooldown_reason TEXT,
        PRIMARY KEY (provider, key_id, model)
      );
      CREATE TABLE IF NOT EXISTS model_switches (
        model_id TEXT PRIMARY KEY,
        disabled INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  _withMutationLock(fn) {
    const previous = this._mutationChain;
    let release;
    this._mutationChain = new Promise((resolve) => {
      release = resolve;
    });
    return previous
      .then(() => fn(), () => fn())
      .finally(() => release());
  }

  _isBootstrappedInSqlite() {
    if (this._bootstrapped) return true;
    const rows = this.ctx.storage.sql
      .exec("SELECT value FROM ledger_meta WHERE key = 'bootstrapped'")
      .toArray();
    if (rows[0]?.value === '1') {
      this._bootstrapped = true;
      return true;
    }
    return false;
  }

  async _listAllKvKeyEntries({ startCursor } = {}) {
    if (!this.env?.AI_KEYS || typeof this.env.AI_KEYS.list !== 'function') {
      return { entries: [], truncated: false, nextCursor: null };
    }
    const kvNames = [];
    let cursor = typeof startCursor === 'string' && startCursor ? startCursor : undefined;
    let listPages = 0;
    let truncated = false;
    let nextCursor = null;
    for (;;) {
      const remainingReads = MAX_KV_KEY_READS - kvNames.length;
      if (remainingReads <= 0 || listPages >= MAX_KV_LIST_PAGES) {
        if (cursor) {
          truncated = true;
          nextCursor = cursor;
        }
        break;
      }
      listPages += 1;
      const page = await this.env.AI_KEYS.list({
        prefix: KEY_PREFIX,
        limit: remainingReads,
        ...(cursor ? { cursor } : {}),
      });
      for (const item of page.keys ?? []) {
        if (typeof item?.name === 'string' && item.name.startsWith(KEY_PREFIX)) {
          kvNames.push(item.name);
        } else if (typeof item?.metadata?.id === 'string') {
          kvNames.push(`${KEY_PREFIX}${item.metadata.id}`);
        }
      }
      if (page.list_complete !== false || !page.cursor) {
        cursor = undefined;
        break;
      }
      cursor = page.cursor;
    }

    const boundedNames = kvNames.slice(0, MAX_KV_KEY_READS);
    const entries = [];
    for (const storageKey of boundedNames) {
      const entry = await this.env.AI_KEYS.get(storageKey, 'json');
      if (
        !entry
        || typeof entry.id !== 'string'
        || (entry.provider !== 'gemini' && entry.provider !== 'groq')
        || typeof entry.key !== 'string'
        || !entry.key
      ) {
        continue;
      }
      const keyHash = await sha256Hex(`${entry.provider}:${entry.key}`);
      entries.push({
        id: entry.id,
        provider: entry.provider,
        label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : 'Unnamed key',
        keyPreview: typeof entry.keyPreview === 'string' && entry.keyPreview
          ? entry.keyPreview
          : `...${entry.key.slice(-4)}`,
        keyHash,
        isActive: entry.isActive !== false,
        createdAt: typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
          ? entry.createdAt
          : Date.now(),
        createdBy: typeof entry.createdBy === 'string' ? entry.createdBy : 'legacy',
      });
    }
    return { entries, truncated, nextCursor };
  }

  async _deduplicateKvKeyEntries(entries, existingRows) {
    const knownIds = new Map(existingRows.map((row) => [`${row.provider}:${row.key_hash}`, row.id]));
    const pairFor = (entry) => `${entry.provider}:${entry.keyHash}`;
    const canonical = new Map();
    for (const entry of entries) {
      const pair = pairFor(entry);
      const current = canonical.get(pair);
      const knownId = knownIds.get(pair);
      if (!current || entry.id === knownId || (current.id !== knownId && (
        entry.createdAt < current.createdAt || (entry.createdAt === current.createdAt && entry.id < current.id)
      ))) {
        canonical.set(pair, entry);
      }
    }

    // Retire aliases before committing metadata so reconciliation cannot revive them after a delete,
    // staying within the Workers Free subrequest budget.
    let deletesUsed = 0;
    for (const entry of entries) {
      if (entry.id !== canonical.get(pairFor(entry)).id) {
        if (deletesUsed >= MAX_KV_ALIAS_DELETES) break;
        deletesUsed += 1;
        await this.env.AI_KEYS.delete(`${KEY_PREFIX}${entry.id}`);
      }
    }
    return canonical.values();
  }

  async _ensureBootstrapped() {
    if (this._isBootstrappedInSqlite()) return;
    if (!this._bootstrapInFlight) {
      this._bootstrapInFlight = this._withMutationLock(async () => {
        if (this._isBootstrappedInSqlite()) return;
        const sql = this.ctx.storage.sql;
        const cursorRow = sql
          .exec("SELECT value FROM ledger_meta WHERE key = 'bootstrap_cursor'")
          .toArray()[0];
        const startCursor = typeof cursorRow?.value === 'string' && cursorRow.value
          ? cursorRow.value
          : undefined;
        const { entries, truncated, nextCursor } = await this._listAllKvKeyEntries({ startCursor });
        const existingRows = sql.exec('SELECT id, provider, key_hash FROM api_keys').toArray();
        const canonicalEntries = await this._deduplicateKvKeyEntries(entries, existingRows);
        for (const entry of canonicalEntries) {
          sql.exec(
            `INSERT OR IGNORE INTO api_keys
              (id, provider, label, key_preview, key_hash, is_active, created_at, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            entry.id,
            entry.provider,
            entry.label,
            entry.keyPreview,
            entry.keyHash,
            entry.isActive ? 1 : 0,
            entry.createdAt,
            entry.createdBy,
          );
        }
        if (truncated && nextCursor) {
          sql.exec(
            "INSERT OR REPLACE INTO ledger_meta (key, value) VALUES ('bootstrap_cursor', ?)",
            nextCursor,
          );
          return;
        }
        sql.exec("DELETE FROM ledger_meta WHERE key = 'bootstrap_cursor'");
        sql.exec(
          "INSERT OR REPLACE INTO ledger_meta (key, value) VALUES ('bootstrapped', '1')",
        );
        this._bootstrapped = true;
      }).finally(() => {
        this._bootstrapInFlight = null;
      });
    }
    await this._bootstrapInFlight;
  }

  async status() {
    const row = this.ctx.storage.sql.exec('SELECT 1 AS ok').one();
    return {
      ready: true,
      mode: 'active',
      sqliteOk: row?.ok === 1,
    };
  }

  async listKeys(isAdmin = false) {
    await this._ensureBootstrapped();
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT id, provider, label, key_preview, is_active, created_at, created_by FROM api_keys ORDER BY created_at ASC, id ASC',
      )
      .toArray();
    if (isAdmin) {
      return rows.map(rowToPublicKey);
    }
    return rows
      .filter((row) => row.is_active === 1)
      .map((row) => ({ id: row.id, provider: row.provider }));
  }

  async createKey({ provider, label, key, createdBy }) {
    await this._ensureBootstrapped();
    return this._withMutationLock(async () => {
      const keyHash = await sha256Hex(`${provider}:${key}`);
      const sql = this.ctx.storage.sql;
      const existing = sql
        .exec(
          'SELECT id, provider, label, key_preview, is_active, created_at, created_by FROM api_keys WHERE provider = ? AND key_hash = ?',
          provider,
          keyHash,
        )
        .toArray();
      if (existing.length > 0) {
        return { created: false, key: rowToPublicKey(existing[0]) };
      }

      const id = uuidFromKeyHash(keyHash);
      const trimmedLabel = label.trim();
      const keyPreview = `...${key.slice(-4)}`;
      const createdAt = Date.now();
      const entry = {
        id,
        provider,
        label: trimmedLabel,
        key,
        keyPreview,
        isActive: true,
        createdAt,
        createdBy: createdBy || 'admin',
      };
      const metadata = kvSafeMetadata(entry);

      // Write KV first; commit SQLite only after KV succeeds.
      await this.env.AI_KEYS.put(`${KEY_PREFIX}${id}`, JSON.stringify(entry), { metadata });

      sql.exec(
        `INSERT OR REPLACE INTO api_keys
          (id, provider, label, key_preview, key_hash, is_active, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        provider,
        trimmedLabel,
        keyPreview,
        keyHash,
        1,
        createdAt,
        entry.createdBy,
      );

      return { created: true, key: metadata };
    });
  }

  async updateKey(id, { isActive }) {
    await this._ensureBootstrapped();
    return this._withMutationLock(async () => {
      const sql = this.ctx.storage.sql;
      const existingRows = sql
        .exec(
          'SELECT id, provider, label, key_preview, key_hash, is_active, created_at, created_by FROM api_keys WHERE id = ?',
          id,
        )
        .toArray();
      if (existingRows.length === 0) return { found: false };

      const storageKey = `${KEY_PREFIX}${id}`;
      const kvEntry = await this.env.AI_KEYS.get(storageKey, 'json');
      if (!kvEntry) {
        if (isActive === false) {
          sql.exec('UPDATE api_keys SET is_active = 0 WHERE id = ?', id);
          return {
            found: true,
            key: rowToPublicKey({ ...existingRows[0], is_active: 0 }),
          };
        }
        return { found: true, kvUnavailable: true };
      }

      const updatedKv = { ...kvEntry, isActive };
      await this.env.AI_KEYS.put(storageKey, JSON.stringify(updatedKv), {
        metadata: kvSafeMetadata(updatedKv),
      });

      sql.exec('UPDATE api_keys SET is_active = ? WHERE id = ?', isActive ? 1 : 0, id);
      return { found: true, key: rowToPublicKey({ ...existingRows[0], is_active: isActive ? 1 : 0 }) };
    });
  }

  async deleteKey(id) {
    await this._ensureBootstrapped();
    return this._withMutationLock(async () => {
      const sql = this.ctx.storage.sql;
      const existingRows = sql.exec('SELECT id FROM api_keys WHERE id = ?', id).toArray();
      const storageKey = `${KEY_PREFIX}${id}`;
      const kvEntry = await this.env.AI_KEYS.get(storageKey, 'json');

      if (existingRows.length === 0 && !kvEntry) {
        return { found: false };
      }

      // Delete KV first; commit SQLite only after KV succeeds.
      await this.env.AI_KEYS.delete(storageKey);

      sql.exec('DELETE FROM api_keys WHERE id = ?', id);
      sql.exec('DELETE FROM pool_state WHERE key_id = ?', id);

      return { found: true, removed: true };
    });
  }

  async reconcileKeys() {
    return this._withMutationLock(async () => {
      const sql = this.ctx.storage.sql;
      const { entries: kvEntries, truncated, nextCursor } = await this._listAllKvKeyEntries();
      const existingRows = sql
        .exec(
          'SELECT id, provider, label, key_preview, key_hash, is_active, created_at, created_by FROM api_keys',
        )
        .toArray();

      const existingById = new Map(existingRows.map((row) => [row.id, row]));
      const canonicalEntries = await this._deduplicateKvKeyEntries(kvEntries, existingRows);

      const survivingIds = new Set();
      let added = 0;
      let updated = 0;

      for (const entry of canonicalEntries) {
        survivingIds.add(entry.id);
        const prev = existingById.get(entry.id);
        if (!prev) {
          added += 1;
        } else if (
          prev.label !== entry.label
          || prev.key_preview !== entry.keyPreview
          || prev.key_hash !== entry.keyHash
          || (prev.is_active === 1) !== entry.isActive
        ) {
          updated += 1;
        }

        // Remove any conflicting row with same (provider, key_hash) under a different ID.
        sql.exec(
          'DELETE FROM api_keys WHERE provider = ? AND key_hash = ? AND id != ?',
          entry.provider,
          entry.keyHash,
          entry.id,
        );
        sql.exec(
          `INSERT OR REPLACE INTO api_keys
            (id, provider, label, key_preview, key_hash, is_active, created_at, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          entry.id,
          entry.provider,
          entry.label,
          entry.keyPreview,
          entry.keyHash,
          entry.isActive ? 1 : 0,
          entry.createdAt,
          entry.createdBy,
        );
      }

      let removed = 0;
      if (!truncated) {
        for (const row of existingRows) {
          if (!survivingIds.has(row.id)) {
            sql.exec('DELETE FROM api_keys WHERE id = ?', row.id);
            sql.exec('DELETE FROM pool_state WHERE key_id = ?', row.id);
            removed += 1;
          }
        }
      }

      if (truncated && nextCursor) {
        sql.exec("DELETE FROM ledger_meta WHERE key = 'bootstrapped'");
        sql.exec(
          "INSERT OR REPLACE INTO ledger_meta (key, value) VALUES ('bootstrap_cursor', ?)",
          nextCursor,
        );
        this._bootstrapped = false;
      } else {
        sql.exec("DELETE FROM ledger_meta WHERE key = 'bootstrap_cursor'");
        sql.exec("INSERT OR REPLACE INTO ledger_meta (key, value) VALUES ('bootstrapped', '1')");
        this._bootstrapped = true;
      }

      const total = truncated
        ? sql.exec('SELECT COUNT(*) AS count FROM api_keys').one().count
        : survivingIds.size;

      return {
        reconciled: true,
        added,
        updated,
        removed,
        total,
        ...(truncated ? { truncated: true } : {}),
      };
    });
  }

  async getSwitches() {
    const rows = this.ctx.storage.sql
      .exec('SELECT model_id, disabled FROM model_switches')
      .toArray();
    const byId = new Map(rows.map((row) => [row.model_id, row.disabled === 1]));
    const result = {};
    for (const modelId of MODEL_IDS) {
      result[modelId] = { disabled: byId.get(modelId) === true };
    }
    return result;
  }

  async setSwitch(modelId, disabled) {
    if (typeof modelId !== 'string' || !isKnownModelId(modelId) || typeof disabled !== 'boolean') {
      throw new Error('invalid_switch');
    }
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO model_switches (model_id, disabled) VALUES (?, ?)',
      modelId,
      disabled ? 1 : 0,
    );
    return this.getSwitches();
  }

  _chargePool(provider, keyId, model, nowMs) {
    const curMin = minuteBucket(nowMs);
    const curDay = dayBucketForProvider(provider, nowMs);
    const sql = this.ctx.storage.sql;
    const rows = sql
      .exec(
        'SELECT minute_bucket, requests_this_minute, day_bucket, requests_today FROM pool_state WHERE provider = ? AND key_id = ? AND model = ?',
        provider,
        keyId,
        model,
      )
      .toArray();
    const row = rows[0];
    const reqMin = row && row.minute_bucket === curMin ? row.requests_this_minute + 1 : 1;
    const reqDay = row && row.day_bucket === curDay ? row.requests_today + 1 : 1;

    sql.exec(
      `INSERT OR REPLACE INTO pool_state
        (provider, key_id, model, minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL)`,
      provider,
      keyId,
      model,
      curMin,
      reqMin,
      curDay,
      reqDay,
    );
  }

  async acquire(provider, model, limits = {}, keyId = undefined, nowMs = Date.now(), options = {}) {
    const curMin = minuteBucket(nowMs);
    const curDay = dayBucketForProvider(provider, nowMs);
    const sql = this.ctx.storage.sql;

    // 1. Workers AI: single account-wide pool, reactive-only on error 3036 cooldown.
    if (provider === 'workers-ai') {
      const rows = sql
        .exec(
          "SELECT cooldown_until, cooldown_reason FROM pool_state WHERE provider = 'workers-ai' AND key_id = 'account' AND model = ?",
          model,
        )
        .toArray();
      const cooldownUntil = rows[0]?.cooldown_until ?? 0;
      if (cooldownUntil > nowMs) {
        return {
          error: 'rate_limited',
          ...(rows[0].cooldown_reason === 'daily_exhausted' ? { daily: true } : {}),
          retryAfter: Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1_000)),
        };
      }
      if (!options.probe) this._chargePool('workers-ai', 'account', model, nowMs);
      return { keyId: 'account' };
    }

    await this._ensureBootstrapped();

    // 2. Legacy supplied keyId path: DO isActive is authoritative first.
    if (typeof keyId === 'string' && keyId.length > 0) {
      const keyRows = sql
        .exec('SELECT id, is_active FROM api_keys WHERE id = ? AND provider = ?', keyId, provider)
        .toArray();
      if (keyRows.length === 0 || keyRows[0].is_active !== 1) {
        return { error: 'key_unavailable' };
      }

      const poolRows = sql
        .exec(
          'SELECT minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason FROM pool_state WHERE provider = ? AND key_id = ? AND model = ?',
          provider,
          keyId,
          model,
        )
        .toArray();
      const row = poolRows[0];
      if (row && row.cooldown_until > nowMs) {
        return {
          error: 'rate_limited',
          ...(row.cooldown_reason === 'daily_exhausted' ? { daily: true } : {}),
          retryAfter: Math.max(1, Math.ceil((row.cooldown_until - nowMs) / 1_000)),
        };
      }

      const reqMin = row && row.minute_bucket === curMin ? row.requests_this_minute : 0;
      const reqDay = row && row.day_bucket === curDay ? row.requests_today : 0;

      if (limits?.requestsPerDay != null && reqDay >= limits.requestsPerDay) {
        const retryAfter = Math.max(1, Math.ceil((nextDailyResetMs(provider, nowMs) - nowMs) / 1_000));
        return { error: 'rate_limited', daily: true, retryAfter };
      }
      if (limits?.requestsPerMinute != null && reqMin >= limits.requestsPerMinute) {
        const retryAfter = Math.max(1, Math.ceil((nextMinuteResetMs(nowMs) - nowMs) / 1_000));
        return { error: 'rate_limited', retryAfter };
      }

      if (!options.probe) this._chargePool(provider, keyId, model, nowMs);
      return { keyId };
    }

    // 3. /ai/run omitted keyId path: pick least-used usable active key.
    const activeKeys = sql
      .exec(
        'SELECT id FROM api_keys WHERE provider = ? AND is_active = 1 ORDER BY created_at ASC, id ASC',
        provider,
      )
      .toArray();
    if (activeKeys.length === 0) {
      return { error: 'no_keys' };
    }

    const poolRows = sql
      .exec(
        'SELECT key_id, minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason FROM pool_state WHERE provider = ? AND model = ?',
        provider,
        model,
      )
      .toArray();
    const poolByKey = new Map(poolRows.map((row) => [row.key_id, row]));

    const usable = [];
    let quotaLimitedCount = 0;
    let dailyLimitedCount = 0;
    let soonestRetryAfter;
    const trackRetryAfter = (seconds) => {
      soonestRetryAfter =
        soonestRetryAfter === undefined ? seconds : Math.min(soonestRetryAfter, seconds);
    };

    for (let idx = 0; idx < activeKeys.length; idx += 1) {
      const id = activeKeys[idx].id;
      const row = poolByKey.get(id);

      if (row && row.cooldown_until > nowMs) {
        if (NON_QUOTA_COOLDOWN_REASONS.has(row.cooldown_reason)) {
          continue;
        }
        quotaLimitedCount += 1;
        if (row.cooldown_reason === 'daily_exhausted') {
          dailyLimitedCount += 1;
        }
        trackRetryAfter(Math.max(1, Math.ceil((row.cooldown_until - nowMs) / 1_000)));
        continue;
      }

      const reqMin = row && row.minute_bucket === curMin ? row.requests_this_minute : 0;
      const reqDay = row && row.day_bucket === curDay ? row.requests_today : 0;

      if (limits?.requestsPerDay != null && reqDay >= limits.requestsPerDay) {
        quotaLimitedCount += 1;
        dailyLimitedCount += 1;
        trackRetryAfter(Math.max(1, Math.ceil((nextDailyResetMs(provider, nowMs) - nowMs) / 1_000)));
        continue;
      }
      if (limits?.requestsPerMinute != null && reqMin >= limits.requestsPerMinute) {
        quotaLimitedCount += 1;
        trackRetryAfter(Math.max(1, Math.ceil((nextMinuteResetMs(nowMs) - nowMs) / 1_000)));
        continue;
      }

      usable.push({ id, reqDay, reqMin, idx });
    }

    if (usable.length === 0) {
      if (quotaLimitedCount === 0) {
        return { error: 'no_keys' };
      }
      return {
        error: 'rate_limited',
        ...(dailyLimitedCount === quotaLimitedCount ? { daily: true } : {}),
        ...(soonestRetryAfter !== undefined ? { retryAfter: soonestRetryAfter } : {}),
      };
    }

    usable.sort((a, b) => a.reqDay - b.reqDay || a.reqMin - b.reqMin || a.idx - b.idx);
    const failedKeyIds = options.serverFailedKeyIds ?? [];
    const chosen = usable.find(({ id }) => !failedKeyIds.includes(id))
      ?? usable.find(({ id }) => id === failedKeyIds.at(-1))
      ?? usable[0];
    if (!options.probe) this._chargePool(provider, chosen.id, model, nowMs);
    return { keyId: chosen.id };
  }

  async report(pool, outcome, retryAfterSeconds = undefined, nowMs = Date.now()) {
    const { provider, keyId, model } = pool;
    const sql = this.ctx.storage.sql;
    const curMin = minuteBucket(nowMs);
    const curDay = dayBucketForProvider(provider, nowMs);
    const newCooldownUntil = computeCooldownUntilMs(provider, outcome, nowMs, retryAfterSeconds);

    const rows = sql
      .exec(
        'SELECT minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason FROM pool_state WHERE provider = ? AND key_id = ? AND model = ?',
        provider,
        keyId,
        model,
      )
      .toArray();
    const row = rows[0];
    const reqMin = row && row.minute_bucket === curMin ? row.requests_this_minute : 0;
    const reqDay = row && row.day_bucket === curDay ? row.requests_today : 0;
    const existingCooldownUntil = row?.cooldown_until ?? 0;

    let finalCooldownUntil = newCooldownUntil;
    let finalReason = outcome;
    if (existingCooldownUntil > newCooldownUntil) {
      finalCooldownUntil = existingCooldownUntil;
      finalReason = row.cooldown_reason ?? outcome;
    }

    sql.exec(
      `INSERT OR REPLACE INTO pool_state
        (provider, key_id, model, minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      provider,
      keyId,
      model,
      curMin,
      reqMin,
      curDay,
      reqDay,
      finalCooldownUntil,
      finalReason,
    );

    return {
      cooldownUntil: finalCooldownUntil,
      retryAfter: Math.max(1, Math.ceil((finalCooldownUntil - nowMs) / 1_000)),
    };
  }

  async getHealth(nowMs = Date.now()) {
    await this._ensureBootstrapped();
    const sql = this.ctx.storage.sql;
    const curMin = minuteBucket(nowMs);

    const keyCounts = { gemini: { active: 0, total: 0 }, groq: { active: 0, total: 0 } };
    const keyRows = sql.exec('SELECT provider, is_active FROM api_keys').toArray();
    for (const row of keyRows) {
      if (row.provider === 'gemini' || row.provider === 'groq') {
        keyCounts[row.provider].total += 1;
        if (row.is_active === 1) keyCounts[row.provider].active += 1;
      }
    }

    const poolRows = sql
      .exec(
        'SELECT provider, key_id, model, minute_bucket, requests_this_minute, day_bucket, requests_today, cooldown_until, cooldown_reason FROM pool_state ORDER BY provider ASC, model ASC, key_id ASC',
      )
      .toArray();

    const pools = poolRows.map((row) => {
      const curDay = dayBucketForProvider(row.provider, nowMs);
      const isCoolingDown = row.cooldown_until > nowMs;
      return {
        provider: row.provider,
        keyId: row.key_id,
        model: row.model,
        requestsThisMinute: row.minute_bucket === curMin ? row.requests_this_minute : 0,
        requestsToday: row.day_bucket === curDay ? row.requests_today : 0,
        cooldownUntil: isCoolingDown ? row.cooldown_until : null,
        cooldownRemainingSeconds: isCoolingDown
          ? Math.max(1, Math.ceil((row.cooldown_until - nowMs) / 1_000))
          : 0,
        cooldownReason: isCoolingDown ? row.cooldown_reason : null,
      };
    });

    const switches = await this.getSwitches();
    return {
      timestamp: nowMs,
      keys: keyCounts,
      switches,
      pools,
    };
  }
}
