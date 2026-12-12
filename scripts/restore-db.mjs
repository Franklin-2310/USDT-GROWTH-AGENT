#!/usr/bin/env node
/**
 * Restauration d'une sauvegarde produite par `scripts/backup-db.mjs`.
 *
 * Le dump contient `drop ... if exists` : la restauration REMPLACE le contenu
 * actuel des tables. D'où l'exigence du drapeau `--yes`.
 *
 * Usage :
 *   node --env-file=.env scripts/restore-db.mjs backups/usdt-growth-2026-12-12T02-00-00Z.sql.gz --yes
 *
 * Toujours faire le test de restauration sur une base de contrôle avant de
 * s'en servir comme plan de reprise.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';

const args = process.argv.slice(2);
const fileArg = args.find((a) => !a.startsWith('-'));
const confirmed = args.includes('--yes');

if (!fileArg) {
  console.error('Indiquez le fichier .sql.gz à restaurer.');
  process.exit(1);
}
if (!confirmed) {
  console.error('Restauration refusée : relancez avec --yes (le contenu actuel sera remplacé).');
  process.exit(1);
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL manquant : impossible de restaurer.');
  process.exit(1);
}

const file = path.resolve(process.cwd(), fileArg);
const checksumFile = `${file}.sha256`;
try {
  const expected = (await fs.readFile(checksumFile, 'utf8')).split(/\s+/)[0];
  const digest = createHash('sha256');
  digest.update(await fs.readFile(file));
  const actual = digest.digest('hex');
  if (expected && actual !== expected) {
    console.error('[restore] empreinte SHA-256 différente : fichier altéré, restauration annulée.');
    process.exit(1);
  }
  console.log('[restore] empreinte vérifiée.');
} catch {
  console.warn('[restore] pas de fichier .sha256 : empreinte non vérifiée.');
}

// Même logique que la sauvegarde : libpq exige un `root.crt` en verify-full.
const childEnv = { ...process.env };
const isLocal = databaseUrl.includes('@localhost') || databaseUrl.includes('127.0.0.1');
let restoreUrl = databaseUrl;
if (!isLocal) {
  if (childEnv.DATABASE_SSLROOTCERT) childEnv.PGSSLROOTCERT = childEnv.DATABASE_SSLROOTCERT;
  const mode = childEnv.DATABASE_SSLMODE || 'require';
  restoreUrl = restoreUrl.replace(/sslmode=[a-z-]+/i, `sslmode=${mode}`);
}

const pgBin = process.env.PG_BIN?.trim();
const psql = pgBin ? path.join(pgBin, 'psql') : 'psql';

// Décompression dans un fichier temporaire privé : un pipe vers `psql` s'est
// révélé peu fiable (entrée tronquée sans erreur), et le fichier est supprimé
// dans tous les cas car il contient des données personnelles.
const tmpFile = path.join(os.tmpdir(), `usdt-restore-${Date.now()}.sql`);
await pipeline(createReadStream(file), createGunzip(), createWriteStream(tmpFile, { mode: 0o600 }));

// pg_dump 18.7 encadre le dump par `\restrict <jeton>` / `\unrestrict <jeton>`.
// Un psql plus ancien ne connaît pas ces méta-commandes et s'arrête sans rien
// restaurer (code de sortie 0, ce qui est trompeur). On les retire : le fichier
// vient de notre propre sauvegarde et son empreinte a déjà été vérifiée.
const raw = await fs.readFile(tmpFile, 'utf8');
const filtered = raw
  .split('\n')
  .filter((line) => !/^\\un?restrict\b/.test(line.trim()))
  .join('\n');
if (filtered !== raw) {
  console.warn('[restore] méta-commandes \\restrict retirées (psql plus ancien que pg_dump).');
  await fs.writeFile(tmpFile, filtered, { mode: 0o600 });
}

try {
  console.log(`[restore] ${path.basename(file)} → base cible`);
  const child = spawn(psql, [restoreUrl, '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-q', '-f', tmpFile], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: childEnv,
  });
  const exitCode = await new Promise((resolve) => child.on('close', resolve));
  if (exitCode !== 0) {
    console.error(`[restore] psql a échoué (code ${exitCode}) : la transaction a été annulée.`);
    process.exitCode = 1;
  } else {
    // Sur Neon, une base neuve a un `search_path` vide : sans ce réglage, les
    // requêtes non qualifiées de l'application ne trouvent aucune table.
    const dbName = decodeURIComponent(new URL(restoreUrl).pathname.replace(/^\//, ''));
    const quoted = `"${dbName.replace(/"/g, '""')}"`;
    const setting = spawn(
      psql,
      [restoreUrl, '-q', '-v', 'ON_ERROR_STOP=1', '-c', `alter database ${quoted} set search_path = public`],
      { stdio: ['ignore', 'inherit', 'inherit'], env: childEnv }
    );
    const settingCode = await new Promise((resolve) => setting.on('close', resolve));
    if (settingCode === 0) {
      console.log('[restore] search_path de la base réglé sur public.');
    } else {
      console.warn('[restore] search_path non réglé : vérifiez les droits du rôle.');
    }
    console.log('[restore] terminé.');
  }
} finally {
  await fs.rm(tmpFile, { force: true });
}
