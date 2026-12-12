#!/usr/bin/env node
/**
 * Sauvegarde de la base Neon (phase 4.5).
 *
 * `pg_dump` en SQL compressé, plus une empreinte SHA-256 pour détecter un
 * fichier altéré. Neon Free ne garde que 6 h de PITR : sans ces sauvegardes,
 * une suppression accidentelle de plus de 6 h est définitive.
 *
 * Usage :
 *   node --env-file=.env scripts/backup-db.mjs
 *   PG_BIN="/c/Program Files/PostgreSQL/18/bin" node --env-file=.env scripts/backup-db.mjs
 *
 * Sortie : backups/usdt-growth-<horodatage>.sql.gz (+ .sha256)
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL manquant : rien à sauvegarder.');
  process.exit(1);
}

const pgBin = process.env.PG_BIN?.trim();
const pgDump = pgBin ? path.join(pgBin, 'pg_dump') : 'pg_dump';

const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
const outDir = path.resolve(process.cwd(), process.env.BACKUP_DIR || 'backups');
await fs.mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, `usdt-growth-${stamp}.sql.gz`);

console.log(`[backup] pg_dump → ${outFile}`);

// `pg_dump` utilise libpq, qui réclame un fichier `root.crt` quand l'URL porte
// `sslmode=verify-full`. Le trafic reste chiffré en `require` ; pour retrouver
// une vérification stricte, poser DATABASE_SSLROOTCERT (chemin d'un bundle CA)
// ou DATABASE_SSLMODE.
const isLocal = databaseUrl.includes('@localhost') || databaseUrl.includes('127.0.0.1');
const childEnv = { ...process.env };
let dumpUrl = databaseUrl;
if (!isLocal) {
  if (childEnv.DATABASE_SSLROOTCERT) childEnv.PGSSLROOTCERT = childEnv.DATABASE_SSLROOTCERT;
  if (childEnv.DATABASE_SSLMODE) {
    dumpUrl = dumpUrl.replace(/sslmode=[a-z-]+/i, `sslmode=${childEnv.DATABASE_SSLMODE}`);
  } else {
    dumpUrl = dumpUrl.replace(/sslmode=[a-z-]+/i, 'sslmode=require');
    console.warn('[backup] TLS chiffré sans vérification du certificat (sslmode=require).');
  }
}

const child = spawn(
  pgDump,
  ['--no-owner', '--no-privileges', '--no-comments', '--clean', '--if-exists', dumpUrl],
  { stdio: ['ignore', 'pipe', 'pipe'], env: childEnv }
);

let stderr = '';
child.stderr.on('data', (chunk) => {
  stderr += chunk.toString();
});

const gzip = createGzip({ level: 9 });
const sink = createWriteStream(outFile);
const done = pipeline(child.stdout, gzip, sink);

const exitCode = await new Promise((resolve) => child.on('close', resolve));
if (exitCode !== 0) {
  await fs.rm(outFile, { force: true });
  console.error(`[backup] pg_dump a échoué (code ${exitCode}).`);
  console.error(stderr.trim().slice(0, 500));
  process.exit(1);
}
await done;

// Empreinte du fichier : permet de vérifier plus tard que rien n'a bougé.
const digest = createHash('sha256');
digest.update(await fs.readFile(outFile));
const checksum = digest.digest('hex');
await fs.writeFile(`${outFile}.sha256`, `${checksum}  ${path.basename(outFile)}\n`);

const { size } = await fs.stat(outFile);
console.log(`[backup] ${(size / 1024).toFixed(1)} Ko · sha256 ${checksum.slice(0, 16)}…`);
console.log('[backup] restauration : node --env-file=.env scripts/restore-db.mjs ' + path.basename(outFile) + ' --yes');
