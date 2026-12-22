/**
 * Phase 16 — contrôles unitaires : rotation à double clé de l'enveloppe.
 * Aucun serveur ni base requis.
 */
import {
  auditSecrets,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  envelopeUsesPreviousKey,
  rotateSecretEnvelope,
  secretEnvelopeAad,
} from '../server/crypto.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const keyA = 'a'.repeat(64);
const keyB = 'b'.repeat(64);
const keyC = 'c'.repeat(64);
const aad = secretEnvelopeAad('usr-1', 'exchange:ex-1');
const original = JSON.stringify({ apiKey: 'demo-key', secret: 'demo-secret' });

// 1. Enveloppe chiffrée avec la clé A.
process.env.ENVELOPE_MASTER_KEY = keyA;
delete process.env.ENVELOPE_MASTER_KEY_PREVIOUS;
const envelopeA = encryptSecretEnvelope(original, aad);
check('chiffrement avec la clé courante puis déchiffrement', decryptSecretEnvelope(envelopeA, aad) === original);
check('enveloppe courante non marquée « clé précédente »', envelopeUsesPreviousKey(envelopeA, aad) === false);
check(
  're-chiffrement d’une enveloppe déjà courante : aucun changement',
  rotateSecretEnvelope(envelopeA, aad)?.rotated === false
);

// 2. Rotation : clé B courante, clé A précédente.
process.env.ENVELOPE_MASTER_KEY = keyB;
process.env.ENVELOPE_MASTER_KEY_PREVIOUS = keyA;
check('déchiffrement avec la clé précédente (repli)', decryptSecretEnvelope(envelopeA, aad) === original);
check('enveloppe détectée comme utilisant la clé précédente', envelopeUsesPreviousKey(envelopeA, aad) === true);

const rotated = rotateSecretEnvelope(envelopeA, aad);
check('rotation effective vers la clé courante', rotated?.rotated === true && Boolean(rotated?.envelope));
check('nouvelle enveloppe lisible avec la clé courante', decryptSecretEnvelope(rotated!.envelope, aad) === original);
check('nouvelle enveloppe marquée à jour', envelopeUsesPreviousKey(rotated!.envelope, aad) === false);
check('rotation répétée idempotente', rotateSecretEnvelope(rotated!.envelope, aad)?.rotated === false);

// 3. Retrait de la clé précédente : la nouvelle enveloppe reste lisible.
delete process.env.ENVELOPE_MASTER_KEY_PREVIOUS;
check('nouvelle enveloppe lisible sans clé précédente', decryptSecretEnvelope(rotated!.envelope, aad) === original);
check('ancienne enveloppe illisible sans clé précédente', decryptSecretEnvelope(envelopeA, aad) === null);
check('rotation impossible sans clé précédente sur ancienne enveloppe', rotateSecretEnvelope(envelopeA, aad) === null);

// 4. AAD : un contexte différent ne déchiffre pas.
process.env.ENVELOPE_MASTER_KEY = keyB;
process.env.ENVELOPE_MASTER_KEY_PREVIOUS = keyA;
check(
  'AAD différent refusé',
  decryptSecretEnvelope(envelopeA, secretEnvelopeAad('usr-2', 'exchange:ex-1')) === null
);

// 5. Ancienne enveloppe v1 sans AAD (sans setAAD) toujours lisible pendant la rotation.
process.env.ENVELOPE_MASTER_KEY = keyA;
delete process.env.ENVELOPE_MASTER_KEY_PREVIOUS;
const legacyV1 = encryptSecretEnvelope('legacy-secret');
process.env.ENVELOPE_MASTER_KEY = keyB;
process.env.ENVELOPE_MASTER_KEY_PREVIOUS = keyA;
check('enveloppe v1 sans AAD lisible avec clé précédente', decryptSecretEnvelope(legacyV1) === 'legacy-secret');
const rotatedV1 = rotateSecretEnvelope(legacyV1);
check('enveloppe v1 re-chiffrée en v2 par la rotation', rotatedV1?.rotated === true && decryptSecretEnvelope(rotatedV1!.envelope) === 'legacy-secret');

// 6. Clé précédente invalide signalée par l'audit des secrets.
process.env.ENVELOPE_MASTER_KEY = keyB;
process.env.ENVELOPE_MASTER_KEY_PREVIOUS = 'trop-courte';
const auditBad = auditSecrets().find((s) => s.name === 'ENVELOPE_MASTER_KEY_PREVIOUS');
check('clé précédente trop courte rejetée par l’audit', auditBad?.ok === false);
process.env.ENVELOPE_MASTER_KEY_PREVIOUS = keyC;
const auditGood = auditSecrets().find((s) => s.name === 'ENVELOPE_MASTER_KEY_PREVIOUS');
check('clé précédente valide acceptée par l’audit', auditGood?.ok === true);

// 7. Enveloppe corrompue.
check('enveloppe corrompue retourne null', rotateSecretEnvelope('not-json', aad) === null && decryptSecretEnvelope('not-json', aad) === null);

delete process.env.ENVELOPE_MASTER_KEY;
delete process.env.ENVELOPE_MASTER_KEY_PREVIOUS;

console.log(`\nPhase 16 rotation enveloppe: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
