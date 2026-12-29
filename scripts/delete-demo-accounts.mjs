#!/usr/bin/env node
/**
 * Supprime des comptes DEMO et leurs données liées (app_records, audit_events).
 * Sauvegarde d'abord un export JSON dans backups/.
 *
 * Usage :
 *   node --env-file=.env scripts/delete-demo-accounts.mjs --dry-run usr-demo-a,usr-demo-b
 *   node --env-file=.env scripts/delete-demo-accounts.mjs usr-demo-a,usr-demo-b
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const idArg = args.find((a) => !a.startsWith('--'));
if (!idArg) {
  console.error('Usage : node scripts/delete-demo-accounts.mjs [--dry-run] <id1,id2,...>');
  process.exit(1);
}
const ids = idArg.split(',').map((s) => s.trim()).filter(Boolean);
if (ids.length === 0) process.exit(1);
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL manquant.');
  process.exit(1);
}

const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/)/i.test(process.env.DATABASE_URL);
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isLocal ? undefined : { rejectUnauthorized: true },
});

const client = await pool.connect();
try {
  await client.query('begin');

  // 1. Comptes users
  const users = await client.query(
    `select store_name, id, user_id, payload, created_at, updated_at
       from app_records
      where store_name = 'users' and id = any($1::text[])`,
    [ids]
  );
  console.log('[users]', users.rows.map((r) => ({ id: r.id, email: r.payload?.email, created: r.created_at })));

  // 2. Lignes liées : user_id dans app_records (hors users) + audit_events
  const records = await client.query(
    `select store_name, id, user_id, payload, created_at, updated_at
       from app_records
      where user_id = any($1::text[])`,
    [ids]
  );
  const audits = await client.query(
    `select id, user_id, actor_masked, action, result, detail, created_at
       from audit_events
      where user_id = any($1::text[])`,
    [ids]
  );
  console.log('[app_records liés]', records.rows.length, 'lignes');
  console.log('[audit_events liés]', audits.rows.length, 'lignes');

  const missing = ids.filter((id) => !users.rows.some((r) => r.id === id));
  if (missing.length > 0) {
    console.log('[attention] IDs users introuvables :', missing);
  }

  if (dryRun) {
    await client.query('rollback');
    console.log('[dry-run] aucune ligne supprimée.');
  } else {
    // 3. Sauvegarde JSON avant suppression
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.resolve(process.cwd(), 'backups');
    await fs.mkdir(outDir, { recursive: true });
    const outFile = path.join(outDir, `demo-accounts-delete-${stamp}.json`);
    await fs.writeFile(
      outFile,
      JSON.stringify({ ids, users: users.rows, app_records: records.rows, audit_events: audits.rows }, null, 2)
    );
    console.log('[backup]', outFile);

    const delRecords = await client.query(
      `delete from app_records where user_id = any($1::text[])`,
      [ids]
    );
    const delAudits = await client.query(
      `delete from audit_events where user_id = any($1::text[])`,
      [ids]
    );
    const delUsers = await client.query(
      `delete from app_records where store_name = 'users' and id = any($1::text[])`,
      [ids]
    );
    console.log(
      `[delete] app_records=${delRecords.rowCount}, audit_events=${delAudits.rowCount}, users=${delUsers.rowCount}`
    );
    await client.query('commit');
    console.log('[commit] suppression terminée.');
  }
} catch (error) {
  await client.query('rollback').catch(() => undefined);
  console.error('[erreur]', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
