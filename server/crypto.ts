import crypto from 'node:crypto';

// Longueur minimale exigée pour un secret : 32 octets (256 bits).
export const MIN_SECRET_BYTES = 32;

// Repli éphémère : jamais utilisé en production (voir assertProductionSecrets).
// Une clé éphémère invalide les sessions et rend indéchiffrables les secrets
// exchange déjà stockés dès le prochain redémarrage.
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ENVELOPE_KEY_MATERIAL = process.env.ENVELOPE_MASTER_KEY || crypto.randomBytes(32).toString('hex');

export interface SecretCheck {
  name: 'SESSION_SECRET' | 'ENVELOPE_MASTER_KEY' | 'ENVELOPE_MASTER_KEY_PREVIOUS';
  ok: boolean;
  reason?: string;
}

const PLACEHOLDER_SECRETS = new Set([
  'changeme',
  'change-me',
  'change_me',
  'secret',
  'password',
  'motdepasse',
  'votre_secret',
  'your_secret',
  'xxx',
  'todo',
]);

function inspectSecret(name: SecretCheck['name'], raw: string | undefined): SecretCheck {
  const value = raw?.trim() ?? '';
  if (value.length === 0) {
    return { name, ok: false, reason: 'absent' };
  }
  if (PLACEHOLDER_SECRETS.has(value.toLowerCase())) {
    return { name, ok: false, reason: 'valeur d’exemple, à remplacer' };
  }
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes < MIN_SECRET_BYTES) {
    return { name, ok: false, reason: `${bytes} octets fournis, ${MIN_SECRET_BYTES} minimum` };
  }
  return { name, ok: true };
}

/** État des secrets, exposé par la sonde de disponibilité. */
export function auditSecrets(): SecretCheck[] {
  const checks: SecretCheck[] = [
    inspectSecret('SESSION_SECRET', process.env.SESSION_SECRET),
    inspectSecret('ENVELOPE_MASTER_KEY', process.env.ENVELOPE_MASTER_KEY),
  ];
  // La clé précédente est facultative : si elle est fournie, elle doit être valide.
  if (process.env.ENVELOPE_MASTER_KEY_PREVIOUS?.trim()) {
    checks.push(inspectSecret('ENVELOPE_MASTER_KEY_PREVIOUS', process.env.ENVELOPE_MASTER_KEY_PREVIOUS));
  }
  return checks;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/**
 * Fail-fast : en production, refuser de démarrer sans secrets valides.
 * Le message liste précisément ce qui manque et comment le générer.
 */
export function assertProductionSecrets(): void {
  if (!isProduction()) return;

  const problems = auditSecrets().filter((check) => !check.ok);

  const sessionSecret = process.env.SESSION_SECRET?.trim();
  const envelopeKey = process.env.ENVELOPE_MASTER_KEY?.trim();
  const previousEnvelopeKey = process.env.ENVELOPE_MASTER_KEY_PREVIOUS?.trim();
  if (sessionSecret && envelopeKey && sessionSecret === envelopeKey) {
    problems.push({
      name: 'ENVELOPE_MASTER_KEY',
      ok: false,
      reason: 'identique à SESSION_SECRET : une clé distincte par usage',
    });
  }
  if (previousEnvelopeKey) {
    if (sessionSecret && previousEnvelopeKey === sessionSecret) {
      problems.push({
        name: 'ENVELOPE_MASTER_KEY_PREVIOUS',
        ok: false,
        reason: 'identique à SESSION_SECRET : une clé distincte par usage',
      });
    }
    if (envelopeKey && previousEnvelopeKey === envelopeKey) {
      problems.push({
        name: 'ENVELOPE_MASTER_KEY_PREVIOUS',
        ok: false,
        reason: 'identique à ENVELOPE_MASTER_KEY : la double clé doit être différente',
      });
    }
  }

  if (problems.length === 0) return;

  const lines = [
    'Démarrage refusé : secrets de production absents ou invalides.',
    ...problems.map((problem) => `  - ${problem.name} : ${problem.reason}`),
    '',
    'Générer un secret (une valeur différente par variable) :',
    `  node -e "console.log(require('crypto').randomBytes(${MIN_SECRET_BYTES}).toString('hex'))"`,
    'Puis le définir dans Render (Environment) ou dans .env en local.',
  ];
  throw new Error(lines.join('\n'));
}

/** En développement, signaler que les clés sont régénérées à chaque démarrage. */
export function warnIfEphemeralSecrets(): void {
  const ephemeral = auditSecrets().filter((check) => !check.ok).map((check) => check.name);
  if (ephemeral.length === 0) return;
  console.warn(
    `[secrets] ${ephemeral.join(', ')} absent(s) ou invalide(s) : clés éphémères en mémoire. ` +
      'Les sessions seront invalidées et les clés exchange illisibles au redémarrage.'
  );
}

/**
 * Paramètres scrypt pour les nouveaux hachages : N = 2^15 (≈ 32 Mo par calcul),
 * r = 8, p = 1, sortie 64 octets. Le format est versionné pour pouvoir changer
 * ces valeurs sans invalider les hachages existants.
 */
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 128 * 1024 * 1024;

function deriveScrypt(password: string, salt: string, keylen: number, n: number, r: number, p: number): Buffer {
  // maxmem doit couvrir 128 * N * r octets, sinon OpenSSL refuse le calcul.
  const maxmem = Math.max(SCRYPT_MAXMEM, 128 * n * r * 2);
  return crypto.scryptSync(password, salt, keylen, { N: n, r, p, maxmem });
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = deriveScrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_N, SCRYPT_R, SCRYPT_P).toString('hex');
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof storedHash !== 'string' || storedHash.length === 0) return false;

  // Format versionné courant : scrypt$N$r$p$salt$hash
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) return false;
    const [, nRaw, rRaw, pRaw, salt, expectedHex] = parts;
    const n = Number(nRaw);
    const r = Number(rRaw);
    const p = Number(pRaw);
    // Bornes de sûreté : un hachage corrompu ne doit pas faire exploser la mémoire.
    if (!Number.isInteger(n) || n < 16384 || n > 262144) return false;
    if (!Number.isInteger(r) || r < 1 || r > 32) return false;
    if (!Number.isInteger(p) || p < 1 || p > 16) return false;
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (expectedBuf.length === 0) return false;
    const derived = deriveScrypt(password, salt, expectedBuf.length, n, r, p);
    return crypto.timingSafeEqual(derived, expectedBuf);
  }

  // Ancien format « salt:hash » (N = 2^14), conservé pour ne pas casser un compte existant.
  const legacy = storedHash.split(':');
  if (legacy.length !== 2) return false;
  const [salt, expectedHex] = legacy;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length === 0) return false;
  const derived = deriveScrypt(password, salt, expectedBuf.length, 16384, 8, 1);
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;

/**
 * Jeton de session opaque : 256 bits d'aléa, aucune donnée lisible côté client.
 * L'autorité est la ligne `sessions` en base, pas le contenu du jeton —
 * c'est ce qui rend la révocation réelle (supprimer la ligne suffit).
 */
export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Empreinte stockée en base. HMAC avec SESSION_SECRET : le secret sert de
 * poivre, donc une fuite de la table `sessions` ne donne pas de jetons
 * utilisables tels quels.
 */
export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token, 'utf8').digest('hex');
}

export function sessionExpiryFromNow(ttlMs = SESSION_TTL_MS): string {
  return new Date(Date.now() + ttlMs).toISOString();
}

// Envelope encryption AES-256-GCM for exchange API secrets (never returned to client or logged)
/**
 * Donnée associée (AAD) d'une enveloppe : elle lie le chiffré à un compte et à
 * un objet précis. Une enveloppe copiée d'une ligne à une autre, ou d'un compte
 * à un autre, ne se déchiffre plus : la vérification GCM échoue.
 */
export function secretEnvelopeAad(userId: string, scope: string): string {
  return `usdt-growth:envelope:v2:${userId}:${scope}`;
}

interface ParsedEnvelope {
  v: number;
  iv: string;
  tag: string;
  ct: string;
}

function keyFromMaterial(material: string): Buffer {
  return crypto.createHash('sha256').update(material).digest();
}

/**
 * Clé courante + clé précédente facultative (rotation). La lecture de
 * l'environnement est faite ici pour permettre la rotation et les tests sans
 * recharger le module.
 */
function envelopeKeys(): { current: Buffer; previous: Buffer | null } {
  const currentMaterial = process.env.ENVELOPE_MASTER_KEY?.trim() || ENVELOPE_KEY_MATERIAL;
  const previousMaterial = process.env.ENVELOPE_MASTER_KEY_PREVIOUS?.trim();
  return {
    current: keyFromMaterial(currentMaterial),
    previous: previousMaterial ? keyFromMaterial(previousMaterial) : null,
  };
}

function parseEnvelope(envelope: string, hasAad: boolean): ParsedEnvelope | null {
  try {
    const parsed = JSON.parse(envelope) as {
      v?: number;
      iv?: string;
      tag?: string;
      ct?: string;
    };
    if (!parsed?.iv || !parsed?.tag || !parsed?.ct) return null;
    const version = parsed.v ?? 1;
    // Une enveloppe v2 exige son AAD : sans elle, on refuse plutôt que de
    // déchiffrer sans contrôle de contexte.
    if (version >= 2 && !hasAad) return null;
    return { v: version, iv: parsed.iv, tag: parsed.tag, ct: parsed.ct };
  } catch {
    return null;
  }
}

function decryptWithKey(parsed: ParsedEnvelope, key: Buffer, aad?: string): string | null {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    if (parsed.v >= 2 && aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.ct, 'base64')),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  } catch {
    return null;
  }
}

export function encryptSecretEnvelope(plaintext: string, aad?: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', envelopeKeys().current, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    alg: 'AES-256-GCM',
    // v1 : anciennes enveloppes sans AAD, toujours lisibles. v2 : AAD obligatoire.
    v: aad ? 2 : 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
    rotatedAt: new Date().toISOString(),
  });
}

/**
 * Déchiffre une enveloppe produite par `encryptSecretEnvelope`.
 * Essaie la clé courante puis l'ancienne clé (`ENVELOPE_MASTER_KEY_PREVIOUS`)
 * pendant une rotation. Retourne null si l'enveloppe est illisible.
 */
export function decryptSecretEnvelope(envelope: string, aad?: string): string | null {
  const parsed = parseEnvelope(envelope, Boolean(aad));
  if (!parsed) return null;
  const { current, previous } = envelopeKeys();
  const withCurrent = decryptWithKey(parsed, current, aad);
  if (withCurrent !== null) return withCurrent;
  return previous ? decryptWithKey(parsed, previous, aad) : null;
}

/** Vrai si l'enveloppe n'est lisible qu'avec l'ancienne clé (à re-chiffrer). */
export function envelopeUsesPreviousKey(envelope: string, aad?: string): boolean {
  const parsed = parseEnvelope(envelope, Boolean(aad));
  if (!parsed) return false;
  const { current, previous } = envelopeKeys();
  if (!previous) return false;
  if (decryptWithKey(parsed, current, aad) !== null) return false;
  return decryptWithKey(parsed, previous, aad) !== null;
}

/**
 * Re-chiffre une enveloppe avec la clé courante si elle utilise encore
 * l'ancienne clé. Retourne null si l'enveloppe est illisible avec les deux clés.
 */
export function rotateSecretEnvelope(
  envelope: string,
  aad?: string
): { envelope: string; rotated: boolean } | null {
  const parsed = parseEnvelope(envelope, Boolean(aad));
  if (!parsed) return null;
  const { current, previous } = envelopeKeys();
  if (decryptWithKey(parsed, current, aad) !== null) {
    return { envelope, rotated: false };
  }
  if (!previous) return null;
  const plaintext = decryptWithKey(parsed, previous, aad);
  if (plaintext === null) return null;
  return { envelope: encryptSecretEnvelope(plaintext, aad), rotated: true };
}

// RFC 6238 TOTP helper
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = '';
  for (const byte of bytes) {
    bits += byte.toString(2).padStart(8, '0');
  }
  let secret = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    secret += BASE32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return secret;
}

function base32ToBuffer(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret: string, timeStepOffset = 0): string {
  const key = base32ToBuffer(secret);
  const step = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  return matchTotpStep(secret, code) !== null;
}

/**
 * Renvoie le pas de temps (±1) correspondant au code, ou null.
 * Le pas est nécessaire à l'anti-rejeu : un même code ne doit pas servir deux fois.
 */
export function matchTotpStep(secret: string, code: string): number | null {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return currentStep + offset;
    }
  }
  return null;
}

// ── Codes de secours TOTP ─────────────────────────────────────

/** 10 codes de secours, format XXXX-XXXX (32 bits d'aléa chacun). */
export function generateBackupCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function hashBackupCode(code: string): string {
  return crypto.createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase(), 'utf8').digest('hex');
}

export function isBackupCodeFormat(code: string): boolean {
  return /^[0-9A-F]{4}-?[0-9A-F]{4}$/i.test(code.trim());
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  const prefix = user.slice(0, Math.min(2, user.length));
  return `${prefix}***@${domain}`;
}

// Seuls les 4 derniers caractères sont conservés : le préfixe d'une clé API
// identifie déjà le type de clé et n'a aucune valeur d'affichage.
export function maskKeyId(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 4) return '****';
  return `****${trimmed.slice(-4)}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export function generateUrlToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}
