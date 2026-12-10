import crypto from 'node:crypto';

// Longueur minimale exigée pour un secret : 32 octets (256 bits).
export const MIN_SECRET_BYTES = 32;

// Repli éphémère : jamais utilisé en production (voir assertProductionSecrets).
// Une clé éphémère invalide les sessions et rend indéchiffrables les secrets
// exchange déjà stockés dès le prochain redémarrage.
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ENVELOPE_KEY_MATERIAL = process.env.ENVELOPE_MASTER_KEY || crypto.randomBytes(32).toString('hex');
const ENVELOPE_KEY = crypto.createHash('sha256').update(ENVELOPE_KEY_MATERIAL).digest();

export interface SecretCheck {
  name: 'SESSION_SECRET' | 'ENVELOPE_MASTER_KEY';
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
  return [
    inspectSecret('SESSION_SECRET', process.env.SESSION_SECRET),
    inspectSecret('ENVELOPE_MASTER_KEY', process.env.ENVELOPE_MASTER_KEY),
  ];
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
  if (sessionSecret && envelopeKey && sessionSecret === envelopeKey) {
    problems.push({
      name: 'ENVELOPE_MASTER_KEY',
      ok: false,
      reason: 'identique à SESSION_SECRET : une clé distincte par usage',
    });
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

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export interface TokenPayload {
  sub: string;
  sid: string;
  exp: number;
}

export function signSessionToken(userId: string, sessionId: string, ttlMs = 1000 * 60 * 60 * 24 * 7): string {
  const payload: TokenPayload = {
    sub: userId,
    sid: sessionId,
    exp: Date.now() + ttlMs,
  };
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.sub || !parsed.sid || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

// Envelope encryption AES-256-GCM for exchange API secrets (never returned to client or logged)
export function encryptSecretEnvelope(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENVELOPE_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    alg: 'AES-256-GCM',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
    rotatedAt: new Date().toISOString(),
  });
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
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  const prefix = user.slice(0, Math.min(2, user.length));
  return `${prefix}***@${domain}`;
}

export function maskKeyId(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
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
