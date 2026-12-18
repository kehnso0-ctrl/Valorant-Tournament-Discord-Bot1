import { Pool, type PoolConfig } from "pg";
import { logger } from "../lib/logger";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface ParsedPostgresConfig {
  connectionString: string;
  host: string;
  ssl: PoolConfig["ssl"];
}

function unwrapConnectionInput(rawUrl: string): string {
  let value = rawUrl.trim();
  if (/^psql\s+/i.test(value)) {
    value = value.replace(/^psql\s+/i, "").trim();
  }
  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

export function parsePostgresConfig(
  rawUrl: string,
  env: Record<string, string | undefined> = process.env,
): ParsedPostgresConfig {
  const trimmed = unwrapConnectionInput(rawUrl);
  if (!trimmed) {
    throw new Error("DATABASE_URL cannot be empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `DATABASE_URL must use postgres:// or postgresql:// (received ${parsed.protocol}).`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase() ?? "";
  const isLocal =
    LOCAL_HOSTS.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal");

  let ssl: PoolConfig["ssl"];
  if (sslMode === "disable" || (isLocal && !sslMode)) {
    ssl = undefined;
  } else if (
    sslMode === "verify-full" ||
    sslMode === "verify-ca" ||
    env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true"
  ) {
    ssl = { rejectUnauthorized: true };
  } else {
    ssl = { rejectUnauthorized: false };
  }

  return {
    connectionString: trimmed,
    host: parsed.hostname,
    ssl,
  };
}

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS bot_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

const BOT_STATE_ROW_ID = 1;

export interface PostgresStateStore {
  initialize: (seedState: () => Promise<unknown>) => Promise<void>;
  readRawState: () => Promise<unknown>;
  mutateRawState: <T>(
    loadSeed: () => Promise<unknown>,
    normalize: (raw: unknown) => { state: unknown; migrated: boolean },
    applyUpdate: (state: unknown) => Promise<{ nextState: unknown; result: T }>,
  ) => Promise<T>;
  close: () => Promise<void>;
}

export function tryCreatePostgresStateStore(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
  onInvalid?: (reason: string) => void,
): PostgresStateStore | null {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) return null;

  try {
    return createPostgresStateStore(trimmed, env);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    onInvalid?.(reason);
    return null;
  }
}

export function createPostgresStateStore(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env,
): PostgresStateStore {
  const config = parsePostgresConfig(databaseUrl, env);
  const pool = new Pool({
    connectionString: config.connectionString,
    ssl: config.ssl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  let schemaReady: Promise<void> | null = null;

  async function ensureSchema(): Promise<void> {
    if (!schemaReady) {
      schemaReady = (async () => {
        await pool.query(CREATE_TABLE_SQL);
        logger.info(
          { storage: "postgres", host: config.host, tls: Boolean(config.ssl) },
          "Connected to external PostgreSQL database",
        );
      })().catch((error) => {
        schemaReady = null;
        throw error;
      });
    }
    await schemaReady;
  }

  return {
    async initialize(seedState) {
      await ensureSchema();
      const existing = await pool.query<{ state: unknown }>(
        "SELECT state FROM bot_state WHERE id = $1",
        [BOT_STATE_ROW_ID],
      );
      if (existing.rowCount === 0) {
        const initial = await seedState();
        await pool.query(
          `INSERT INTO bot_state (id, state)
           VALUES ($1, $2::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [BOT_STATE_ROW_ID, JSON.stringify(initial)],
        );
      }
    },

    async readRawState() {
      await ensureSchema();
      const res = await pool.query<{ state: unknown }>(
        "SELECT state FROM bot_state WHERE id = $1",
        [BOT_STATE_ROW_ID],
      );
      return res.rows[0]?.state ?? null;
    },

    async mutateRawState(loadSeed, normalize, applyUpdate) {
      await ensureSchema();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        let res = await client.query<{ state: unknown }>(
          "SELECT state FROM bot_state WHERE id = $1 FOR UPDATE",
          [BOT_STATE_ROW_ID],
        );

        if (res.rowCount === 0) {
          const initial = await loadSeed();
          await client.query(
            `INSERT INTO bot_state (id, state)
             VALUES ($1, $2::jsonb)
             ON CONFLICT (id) DO NOTHING`,
            [BOT_STATE_ROW_ID, JSON.stringify(initial)],
          );
          res = await client.query<{ state: unknown }>(
            "SELECT state FROM bot_state WHERE id = $1 FOR UPDATE",
            [BOT_STATE_ROW_ID],
          );
        }

        const { state: currentState } = normalize(res.rows[0]?.state ?? null);
        const { nextState, result } = await applyUpdate(currentState);

        await client.query(
          `UPDATE bot_state
           SET state = $1::jsonb, updated_at = NOW()
           WHERE id = $2`,
          [JSON.stringify(nextState), BOT_STATE_ROW_ID],
        );
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },

    async close() {
      await pool.end();
    },
  };
}
