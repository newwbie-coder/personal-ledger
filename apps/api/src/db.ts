import pg from "pg";
import {
  databaseSslPath,
  databaseUrlPath,
  hasDatabaseUrlFile,
  loadDatabaseSslMode,
  loadDatabaseUrl,
  saveDatabaseSslMode,
  saveDatabaseUrl,
  type DatabaseSslMode,
} from "./box.js";
import type { WorkspaceRecord } from "./workspaces.js";

const { Pool } = pg;

let pool: pg.Pool | null = null;
let activeUrl: string | null = null;

export type { DatabaseSslMode };

/** Prefer the URL saved on this box; fall back to DATABASE_URL from the environment. */
export function resolveDatabaseUrl(): string | null {
  return loadDatabaseUrl() ?? process.env.DATABASE_URL?.trim() ?? null;
}

export function hasDatabaseConfig(): boolean {
  return Boolean(resolveDatabaseUrl());
}

/** True when compose (or .env) already provides a database URL for "on this computer". */
export function localDatabaseAvailable(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function currentSslMode(): DatabaseSslMode {
  if (hasDatabaseUrlFile()) return loadDatabaseSslMode();
  return process.env.DATABASE_SSL === "insecure"
    ? "insecure"
    : process.env.DATABASE_SSL === "require"
      ? "require"
      : "off";
}

function poolSslOption(mode: DatabaseSslMode): boolean | { rejectUnauthorized: boolean } | undefined {
  if (mode === "off") return undefined;
  if (mode === "insecure") return { rejectUnauthorized: false };
  return { rejectUnauthorized: true };
}

/**
 * Transaction poolers (Supabase 6543, pgbouncer) break migrations and the fingerprint chain.
 * Direct Postgres on port 5432 is required.
 */
export function assertDirectPostgres(connectionString: string) {
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw Object.assign(new Error("That is not a valid database URL"), { status: 400 });
  }
  if (!/^postgres(ql)?:$/i.test(parsed.protocol)) {
    throw Object.assign(new Error("Only PostgreSQL URLs are supported"), { status: 400 });
  }
  const port = parsed.port || "5432";
  if (port === "6543") {
    throw Object.assign(
      new Error(
        "That looks like a transaction pooler (port 6543). Use the direct Postgres host on port 5432.",
      ),
      { status: 400 },
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (host.includes("pooler") || parsed.searchParams.get("pgbouncer") === "true") {
    throw Object.assign(
      new Error(
        "Transaction poolers are not supported. Use the direct Postgres connection on port 5432.",
      ),
      { status: 400 },
    );
  }
}

export function buildDatabaseUrl(input: {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}): string {
  const user = encodeURIComponent(input.user);
  const password = encodeURIComponent(input.password);
  const host = input.host.trim();
  const database = input.database.trim().replace(/^\//, "");
  return `postgresql://${user}:${password}@${host}:${input.port}/${database}`;
}

function createPool(connectionString: string, sslMode: DatabaseSslMode): pg.Pool {
  assertDirectPostgres(connectionString);
  return new Pool({
    connectionString,
    max: 10,
    ssl: poolSslOption(sslMode),
  });
}

/** Open a short-lived client to verify credentials without replacing the app pool. */
export async function testDatabaseConnection(
  connectionString: string,
  sslMode: DatabaseSslMode = "require",
): Promise<{ ok: true; server_version: string }> {
  assertDirectPostgres(connectionString);
  const probe = createPool(connectionString, sslMode);
  try {
    const result = await probe.query<{ version: string }>("SHOW server_version");
    return { ok: true, server_version: result.rows[0]?.version ?? "unknown" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connection failed";
    throw Object.assign(new Error(message), { status: 400 });
  } finally {
    await probe.end();
  }
}

/**
 * Refuse a database that already has unrelated tables.
 * Empty databases and databases that already hold this app are fine.
 */
export async function assertDatabaseAcceptable(client: pg.PoolClient) {
  const tables = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_catalog.pg_tables
     WHERE schemaname = 'public'
     ORDER BY tablename`,
  );
  if (tables.rows.length === 0) return;
  const names = new Set(tables.rows.map((r) => r.tablename));
  const known = ["schema_migrations", "companies", "app_metadata", "users", "firms"];
  if (known.some((n) => names.has(n))) return;
  throw Object.assign(
    new Error(
      "This database already has other tables. Create an empty database for the ledger, or point at one that already holds this app.",
    ),
    { status: 400 },
  );
}

export async function configureDatabase(
  connectionString: string,
  sslMode: DatabaseSslMode,
): Promise<pg.Pool> {
  assertDirectPostgres(connectionString);
  const probe = createPool(connectionString, sslMode);
  try {
    const client = await probe.connect();
    try {
      await assertDatabaseAcceptable(client);
    } finally {
      client.release();
    }
  } catch (err) {
    await probe.end();
    throw err;
  }
  await probe.end();

  saveDatabaseUrl(connectionString);
  saveDatabaseSslMode(sslMode);
  return reconnectPool();
}

export async function configureLocalDatabase(): Promise<pg.Pool> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw Object.assign(
      new Error(
        "This computer has no bundled database URL. Start docker compose with the db service, or choose a database you already have.",
      ),
      { status: 400 },
    );
  }
  return configureDatabase(url, "off");
}

export function reconnectPool(): pg.Pool {
  const url = resolveDatabaseUrl();
  if (!url) throw new Error("No database is configured on this box");
  const sslMode = currentSslMode();
  if (pool) {
    const old = pool;
    pool = null;
    void old.end().catch(() => undefined);
  }
  pool = createPool(url, sslMode);
  activeUrl = url;
  return pool;
}

/** The box's Postgres. One company per box, so one pool. */
export function getPool(): pg.Pool {
  if (pool) return pool;
  if (!hasDatabaseConfig()) {
    throw Object.assign(new Error("Database is not configured yet"), {
      status: 503,
      code: "DATABASE_NOT_CONFIGURED",
    });
  }
  return reconnectPool();
}

export function getWorkspacePool(_workspace?: WorkspaceRecord): pg.Pool {
  return getPool();
}

export async function withWorkspaceClient<T>(
  workspace: WorkspaceRecord,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getWorkspacePool(workspace).connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function withTransaction<T>(
  workspace: WorkspaceRecord,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return withWorkspaceClient(workspace, async (client) => {
    await client.query("BEGIN");
    try {
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

export async function queryWorkspace<T extends pg.QueryResultRow = pg.QueryResultRow>(
  workspace: WorkspaceRecord,
  text: string,
  params?: unknown[],
) {
  return getWorkspacePool(workspace).query<T>(text, params);
}

export async function pingDatabase(): Promise<boolean> {
  if (!hasDatabaseConfig()) return false;
  try {
    await getPool().query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

export async function closePool() {
  if (!pool) return;
  const p = pool;
  pool = null;
  activeUrl = null;
  await p.end();
}

/** Same URL the live pool uses (for pg_dump / psql). */
export function getActiveDatabaseUrl(): string {
  if (activeUrl) return activeUrl;
  const url = resolveDatabaseUrl();
  if (!url) throw new Error("DATABASE_URL is required");
  return url;
}

export function databaseConfigPaths() {
  return { url: databaseUrlPath(), ssl: databaseSslPath() };
}
