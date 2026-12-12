#!/usr/bin/env node
/**
 * Test de restauration (phase 4.5) : sauvegarde → base de contrôle → comparaison
 * des comptes de lignes → suppression de la base de contrôle.
 *
 * Pourquoi : une sauvegarde jamais restaurée n'est pas une sauvegarde. Neon
 * Free ne garde que 6 h de PITR ; ce test prouve que le plan de reprise
 * fonctionne sans toucher la base de production.
 *
 * Usage :
 *   PG_BIN="/c/Program Files/PostgreSQL/18/bin" node --env-file=.env scripts/restore-drill.mjs
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';

const base = process.env.DATABASE_URL;
if (!base) {
  console.error('DATABASE_URL manquant.');
  process.exit(1);
}
const scratchDb = `usdt_restore_${Date.now()}`;
const ssl = { rejectUnauthorized: false };

function urlForDb(dbName) {
  const u = new URL(base);
  u.pathname = `/${dbName}`;
  u.searchParams.set('sslmode', 'require');
  return u.toString();
}

const sourceUrl = urlForDb(decodeURIComponent(new URL(base).pathname.replace(/^\//, '')));
const admin = new pg.Pool({ connectionString: sourceUrl, ssl, max: 1 });

async function counts(url) {
  const pool = new pg.Pool({ connectionString: url, ssl, max: 1 });
  const out = {};
  for (const table of ['app_records', 'audit_events', 'schema_migrations']) {
    const r = await pool.query(`select count(*)::int as n from public.${table}`);
    out[table] = r.rows[0].n;
  }
  await pool.end();
  return out;
}

async function main() {
  // 1. Sauvegarde fraîche, comme en production.
  execFileSync(process.execPath, [path.resolve('scripts/backup-db.mjs')], { stdio: 'inherit' });
  const files = await (await import('node:fs/promises')).readdir(path.resolve('backups'));
  const backup = files.filter((f) => f.endsWith('.sql.gz')).sort().pop();
  if (!backup) throw new Error('aucune sauvegarde produite');

  console.log('[drill] base de contrôle :', scratchDb);
  await admin.query(`create database ${scratchDb}`);
  const target = urlForDb(scratchDb);

  execFileSync(
    process.execPath,
    [path.resolve('scripts/restore-db.mjs'), path.join('backups', backup), '--yes'],
    { env: { ...process.env, DATABASE_URL: target }, stdio: 'inherit' }
  );

  const source = await counts(sourceUrl);
  const restored = await counts(target);
  console.log('[drill] source   :', JSON.stringify(source));
  console.log('[drill] restauré :', JSON.stringify(restored));
  const ok = JSON.stringify(source) === JSON.stringify(restored);
  console.log(ok ? '[drill] RESTAURATION CONFORME' : '[drill] ÉCART DÉTECTÉ');

  await admin.query(`drop database if exists ${scratchDb} with (force)`);
  console.log('[drill] base de contrôle supprimée');
  await admin.end();
  process.exit(ok ? 0 : 1);
}

main().catch(async (err) => {
  console.error('[drill] erreur :', err instanceof Error ? err.message : err);
  await admin.query(`drop database if exists ${scratchDb} with (force)`).catch(() => {});
  await admin.end().catch(() => {});
  process.exit(1);
});
