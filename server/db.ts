import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { logError } from './logSafety.ts';

const { Pool } = pg;

export interface RecordRow {
  store_name: string;
  id: string;
  user_id: string | null;
  payload: unknown;
}

export interface UpsertOp {
  storeName: string;
  id: string;
  userId: string | null;
  payload: unknown;
}

export interface AuditRow {
  id: string;
  userId: string;
  actorMasked: string;
  action: string;
  result: 'SUCCESS' | 'REJECTED' | 'ERROR';
  detail: string;
  createdAtUtc: string;
}

let pool: pg.Pool | null = null;
let migrationsApplied = false;
let lastError: string | null = null;

export function databaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export function getLastDatabaseError(): string | null {
  return lastError;
}

function isLocalHost(connectionString: string): boolean {
  return /@(localhost|127\.0\.0\.1|\[::1\])(:|\/)/i.test(connectionString);
}

function getPool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL manquant : impossible d’ouvrir la base.');
  }
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX || 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      // Neon et la plupart des hébergeurs imposent TLS ; en local on s'en passe.
      ssl: isLocalHost(connectionString) ? undefined : { rejectUnauthorized: true },
      application_name: 'usdt-growth-agent',
    });
    pool.on('error', (error) => {
      lastError = error.message;
      logError('db', error.message);
    });
  }
  return pool;
}

export async function pingDatabase(): Promise<boolean> {
  if (!databaseConfigured()) return false;
  try {
    await getPool().query('select 1');
    lastError = null;
    return true;
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

export async function runMigrations(): Promise<void> {
  if (migrationsApplied) return;
  const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query(
      `insert into schema_migrations (version) values ('001_persistence') on conflict (version) do nothing`
    );
    await client.query('commit');
    migrationsApplied = true;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function loadAllRecords(): Promise<RecordRow[]> {
  const { rows } = await getPool().query<RecordRow>(
    `select store_name, id, user_id, payload from app_records`
  );
  return rows;
}

export async function loadRecentAuditEvents(limit: number): Promise<AuditRow[]> {
  const { rows } = await getPool().query(
    `select id, user_id, actor_masked, action, result, detail, created_at
       from audit_events
      order by created_at desc
      limit $1`,
    [limit]
  );
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    actorMasked: row.actor_masked,
    action: row.action,
    result: row.result,
    detail: row.detail,
    createdAtUtc: new Date(row.created_at).toISOString(),
  }));
}

/**
 * Écrit un lot de changements dans une seule transaction.
 * Les enregistrements du journal d'audit sont immuables (on conflict do nothing).
 */
export async function writeChanges(
  upserts: UpsertOp[],
  auditUpserts: AuditRow[],
  deletesByStore: Map<string, string[]>,
  auditDeletes: string[]
): Promise<void> {
  if (upserts.length === 0 && auditUpserts.length === 0 && deletesByStore.size === 0 && auditDeletes.length === 0) {
    return;
  }
  const client = await getPool().connect();
  try {
    await client.query('begin');

    for (const op of upserts) {
      await client.query(
        `insert into app_records (store_name, id, user_id, payload, updated_at)
         values ($1, $2, $3, $4, now())
         on conflict (store_name, id)
         do update set payload = excluded.payload,
                       user_id = excluded.user_id,
                       updated_at = now()`,
        [op.storeName, op.id, op.userId, JSON.stringify(op.payload)]
      );
    }

    for (const row of auditUpserts) {
      await client.query(
        `insert into audit_events (id, user_id, actor_masked, action, result, detail, created_at)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (id) do nothing`,
        [row.id, row.userId, row.actorMasked, row.action, row.result, row.detail, row.createdAtUtc]
      );
    }

    for (const [storeName, ids] of deletesByStore) {
      if (ids.length === 0) continue;
      await client.query(
        `delete from app_records where store_name = $1 and id = any($2::text[])`,
        [storeName, ids]
      );
    }

    if (auditDeletes.length > 0) {
      await client.query(`delete from audit_events where id = any($1::text[])`, [auditDeletes]);
    }

    await client.query('commit');
    lastError = null;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    lastError = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end().catch(() => undefined);
  }
}
