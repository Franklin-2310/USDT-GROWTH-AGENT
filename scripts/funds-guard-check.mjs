#!/usr/bin/env node
/**
 * Contrôle « avant tout fonds réel » (étape 5).
 *
 * Vérifie, sans rien modifier :
 *   1. que les quatre drapeaux de fonds réels sont désactivés dans
 *      l'environnement local et dans render.yaml (le blueprint ne doit pas
 *      pouvoir les activer par accident) ;
 *   2. que les documents de sécurité et de conformité existent ;
 *   3. que PRIVACY.md et TERMS.md ne contiennent plus de mentions à compléter.
 *
 * Sortie : code 1 si un drapeau est actif dans render.yaml ou si un document
 * obligatoire manque. Les points de conformité restants sont des WARN.
 *
 * Usage : npm run funds:check
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const FLAGS = ['REAL_TRADING_ENABLED', 'REAL_CAPITAL_ENABLED', 'CUSTODY_WALLET_ENABLED', 'CUSTODY_EVM_ENABLED'];
const REQUIRED_DOCS = [
  'SECURITY.md',
  'PRIVACY.md',
  'TERMS.md',
  'docs/EXPLOITATION.md',
  'docs/RUNBOOK.md',
  'docs/FONDS-REELS-GO-NOGO.md',
];

const results = [];
function report(level, label, detail = '') {
  results.push({ level, label });
  console.log(`${level.padEnd(4)}  ${label}${detail ? ` — ${detail}` : ''}`);
}

function isTrue(value) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

// 1. Drapeaux dans l'environnement local.
console.log('== Drapeaux de fonds réels (environnement local) ==');
for (const flag of FLAGS) {
  const value = process.env[flag];
  if (isTrue(value)) {
    report('WARN', flag, 'actif dans l’environnement local (ne doit pas être actif en production)');
  } else {
    report('OK', flag, value === undefined || value === '' ? 'absent (désactivé)' : String(value));
  }
}

// 2. Drapeaux dans render.yaml (blueprint de production).
console.log('\n== Blueprint render.yaml ==');
let renderYaml = '';
try {
  renderYaml = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
  report('OK', 'render.yaml lisible');
} catch (error) {
  report('FAIL', 'render.yaml lisible', error.message);
}
if (renderYaml) {
  const lines = renderYaml.split(/\r?\n/);
  for (const flag of FLAGS) {
    const idx = lines.findIndex((line) => new RegExp(`-\\s*key:\\s*${flag}\\b`).test(line));
    if (idx === -1) {
      report('WARN', `${flag} dans render.yaml`, 'non déclaré : le défaut du code reste désactivé');
      continue;
    }
    const valueLine = lines.slice(idx + 1, idx + 4).find((line) => /\bvalue:/.test(line));
    const raw = valueLine ? valueLine.replace(/^.*value:\s*/, '').trim().replace(/^["']|["']$/g, '') : '';
    if (isTrue(raw)) report('FAIL', `${flag} dans render.yaml`, 'valeur "true" interdite avant validation go/no-go');
    else if (raw.toLowerCase() === 'false') report('OK', `${flag} dans render.yaml`, 'valeur "false"');
    else report('WARN', `${flag} dans render.yaml`, `valeur inattendue : ${raw || '(vide)'}`);
  }
}

// 3. Documents obligatoires.
console.log('\n== Documents de sécurité et conformité ==');
for (const doc of REQUIRED_DOCS) {
  if (fs.existsSync(path.join(root, doc))) report('OK', doc, 'présent');
  else report('FAIL', doc, 'absent');
}

// 4. Mentions encore à compléter.
console.log('\n== Mentions à compléter ==');
for (const doc of ['PRIVACY.md', 'TERMS.md']) {
  const file = path.join(root, doc);
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const matches = text.match(/à compléter|à faire relire|\[nom|\[URL\]/g) ?? [];
  if (matches.length > 0) {
    report('WARN', doc, `${matches.length} mention(s) à compléter (identité, juridiction, relecture juriste)`);
  } else {
    report('OK', doc, 'aucune mention à compléter');
  }
}

const fail = results.filter((r) => r.level === 'FAIL').length;
const warn = results.filter((r) => r.level === 'WARN').length;
console.log(`\n${results.length} contrôle(s) : ${results.length - fail - warn} OK, ${warn} WARN, ${fail} FAIL.`);
if (fail > 0) {
  console.log('NON : au moins un verrou technique ou un document obligatoire manque.');
  process.exitCode = 1;
} else if (warn > 0) {
  console.log('Verrous techniques OK, mais la conformité n’est pas finalisée : voir docs/FONDS-REELS-GO-NOGO.md §4.');
} else {
  console.log('GO technique et conformité complète : la décision reste humaine (voir docs/FONDS-REELS-GO-NOGO.md).');
}
