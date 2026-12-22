#!/usr/bin/env node
/**
 * Lance gitleaks avec la config du dépôt.
 *   node scripts/secrets-scan.mjs          -> scan complet du dépôt (detect)
 *   node scripts/secrets-scan.mjs staged   -> contrôle des fichiers indexés (pre-commit)
 *
 * Cherche gitleaks dans le PATH, puis dans ~/gitleaks-bin/gitleaks.exe (Windows).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function findGitleaks() {
  const candidates = [
    'gitleaks',
    path.join(os.homedir(), 'gitleaks-bin', process.platform === 'win32' ? 'gitleaks.exe' : 'gitleaks'),
    '/usr/local/bin/gitleaks',
    '/usr/bin/gitleaks',
  ];
  for (const candidate of candidates) {
    if (candidate === 'gitleaks') {
      const probe = spawnSync('gitleaks', ['version'], { shell: process.platform === 'win32', stdio: 'ignore' });
      if (probe.status === 0) return 'gitleaks';
      continue;
    }
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const binary = findGitleaks();
if (!binary) {
  console.error('[secrets] gitleaks introuvable. Installez-le (https://github.com/gitleaks/gitleaks) ou placez gitleaks.exe dans ~/gitleaks-bin.');
  process.exit(2);
}

const staged = process.argv[2] === 'staged';
const args = staged
  ? ['protect', '--staged', '--config', '.gitleaks.toml', '--redact', '--no-banner']
  : ['detect', '--source', '.', '--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1'];

const result = spawnSync(binary, args, { stdio: 'inherit', cwd: process.cwd() });
if (result.error) {
  console.error('[secrets] erreur gitleaks :', result.error.message);
  process.exit(2);
}
process.exit(result.status ?? 1);
