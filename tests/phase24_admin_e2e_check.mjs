/**
 * Phase 24 — recette de bout en bout du back-office administrateur V1.
 *
 * Prérequis : build fait (`npm run build`) et serveur local en mémoire :
 *   PORT=4360 DATABASE_URL= NODE_ENV=production BREVO_API_KEY= RESEND_API_KEY= \
 *     ADMIN_BOOTSTRAP_EMAIL=admin@example.test ADMIN_BOOTSTRAP_PASSWORD=... \
 *     npx tsx server.ts
 *   PHASE24_BASE_URL=http://127.0.0.1:4360 \
 *     PHASE24_ADMIN_EMAIL=admin@example.test PHASE24_ADMIN_PASSWORD=... \
 *     node tests/phase24_admin_e2e_check.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

function totp(secret, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const step = Math.floor(at / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const off = h[h.length - 1] & 0x0f;
  const code = ((h[off] & 0x7f) << 24) | ((h[off + 1] & 0xff) << 16) | ((h[off + 2] & 0xff) << 8) | (h[off + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

const BASE = (process.env.PHASE24_BASE_URL || 'http://127.0.0.1:4360').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.PHASE24_ADMIN_EMAIL || 'admin@example.test';
const ADMIN_PASSWORD = process.env.PHASE24_ADMIN_PASSWORD || '';
const NEW_ADMIN_PASSWORD = 'RolePass#2026x';
const CLIENT_PASSWORD = 'TestPass#2026x';

let passed = 0;
let failed = 0;
const failures = [];

function check(label, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(path, { token, method = 'GET', body, raw = false } = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (raw) return { status: res.status, text, headers: res.headers };
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function createVerifiedClient(tag) {
  const email = `${tag}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@example.test`;
  const reg = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email, password: CLIENT_PASSWORD, displayName: `Client ${tag}`, language: 'fr' },
  });
  const token = reg.json?.token;
  const code = reg.json?.verificationDelivery?.previewCode;
  const verify = await req('/api/v1/auth/verify-email', { token, method: 'POST', body: { code } });
  return { email, token, registered: reg.status === 201, verified: verify.status === 200 };
}

async function adminLogin(email, password) {
  return req('/api/admin/auth/login', { method: 'POST', body: { email, password } });
}

async function main() {
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) throw new Error('PHASE24_ADMIN_PASSWORD absent ou trop court.');

  // 1. Accès anonyme et session client refusés.
  console.log('--- 1. Visibilité et refus anonyme / client ---');
  const anonDash = await req('/api/admin/dashboard');
  check('anonyme : dashboard admin refusé (401) sans données', anonDash.status === 401 && anonDash.json?.mrrUsd === undefined, `HTTP ${anonDash.status}`);
  const anonUsers = await req('/api/admin/users');
  check('anonyme : liste utilisateurs refusée sans données', anonUsers.status === 401 && anonUsers.json?.rows === undefined);
  const anonLogin = await adminLogin(ADMIN_EMAIL, 'MauvaisMotDePasse#1');
  check('mauvais mot de passe admin refusé (401)', anonLogin.status === 401 && anonLogin.json?.token === undefined);

  const clientA = await createVerifiedClient('client-a');
  check('client réel créé et vérifié', clientA.registered && clientA.verified);
  const clientOnAdmin = await req('/api/admin/dashboard', { token: clientA.token });
  check('jeton client refusé sur API admin (401)', clientOnAdmin.status === 401 && clientOnAdmin.json?.mrrUsd === undefined);
  const clientMeOnAdmin = await req('/api/admin/auth/me', { token: clientA.token });
  check('jeton client refusé sur /auth/me admin', clientMeOnAdmin.status === 401);

  // 2. Connexion super administrateur.
  console.log('--- 2. Super administrateur ---');
  const login = await adminLogin(ADMIN_EMAIL, ADMIN_PASSWORD);
  check('connexion super administrateur', login.status === 200 && Boolean(login.json?.token));
  check('profil admin sans empreinte de mot de passe', login.json?.admin?.role === 'SUPER_ADMIN' && login.json?.admin?.passwordHash === undefined);
  check('permissions complètes exposées', Array.isArray(login.json?.permissions) && login.json.permissions.includes('admins.manage'));
  const superToken = login.json?.token;
  const superId = login.json?.admin?.id;

  const me = await req('/api/admin/auth/me', { token: superToken });
  check('/auth/me admin répond', me.status === 200 && me.json?.admin?.email === ADMIN_EMAIL);

  const dash = await req('/api/admin/dashboard?months=3', { token: superToken });
  check('dashboard admin servi', dash.status === 200 && dash.json?.mrrSeries?.length === 3);
  check('dashboard : devises, fuseau et notes', dash.json?.currency === 'USD' && dash.json?.timezone === 'UTC' && Array.isArray(dash.json?.notes));
  check('dashboard : 1 client réel inscrit, MRR 0', dash.json?.registeredUsers >= 1 && dash.json?.mrrUsd === 0 && dash.json?.activePaidSubscribers === 0);

  // 3. Utilisateurs et actions.
  console.log('--- 3. Utilisateurs, suspension, accès offert ---');
  const list = await req(`/api/admin/users?q=${encodeURIComponent(clientA.email)}`, { token: superToken });
  const rowA = list.json?.rows?.find((r) => r.email === clientA.email);
  check('recherche utilisateur par e-mail', list.status === 200 && list.json?.total === 1 && Boolean(rowA));
  const userIdA = rowA?.id;

  const detail = await req(`/api/admin/users/${encodeURIComponent(userIdA)}`, { token: superToken });
  check('fiche utilisateur complète', detail.status === 200 && detail.json?.plan === 'FREE' && detail.json?.limits?.scansPerDay === 5 && detail.json?.usage !== undefined);
  check('fiche : aucun mot de passe exposé', detail.json?.user?.passwordHash === undefined && detail.json?.user?.mfaSecret === undefined);

  const suspendNoConfirm = await req(`/api/admin/users/${encodeURIComponent(userIdA)}/suspend`, {
    token: superToken,
    method: 'POST',
    body: { reason: 'Test de suspension' },
  });
  check('suspension sans confirmation refusée (400)', suspendNoConfirm.status === 400);
  const suspendNoReason = await req(`/api/admin/users/${encodeURIComponent(userIdA)}/suspend`, {
    token: superToken,
    method: 'POST',
    body: { reason: 'ok', confirm: true },
  });
  check('suspension sans motif valide refusée (400)', suspendNoReason.status === 400);
  const suspend = await req(`/api/admin/users/${encodeURIComponent(userIdA)}/suspend`, {
    token: superToken,
    method: 'POST',
    body: { reason: 'Test de suspension', confirm: true },
  });
  check('suspension confirmée et journalisée', suspend.status === 200 && suspend.json?.suspended === true);
  const meAfterSuspend = await req('/api/v1/auth/me', { token: clientA.token });
  check('session client suspendue révoquée', [401, 403].includes(meAfterSuspend.status), `HTTP ${meAfterSuspend.status}`);
  const loginSuspended = await req('/api/v1/auth/login', { method: 'POST', body: { email: clientA.email, password: CLIENT_PASSWORD } });
  check('connexion client suspendu refusée (403 ACCOUNT_SUSPENDED)', loginSuspended.status === 403 && loginSuspended.json?.code === 'ACCOUNT_SUSPENDED');

  const reactivate = await req(`/api/admin/users/${encodeURIComponent(userIdA)}/reactivate`, {
    token: superToken,
    method: 'POST',
    body: { reason: 'Fin du test de suspension', confirm: true },
  });
  check('réactivation', reactivate.status === 200 && reactivate.json?.suspended === false);
  const relog = await req('/api/v1/auth/login', { method: 'POST', body: { email: clientA.email, password: CLIENT_PASSWORD } });
  check('client réactivé peut se reconnecter', relog.status === 200 && Boolean(relog.json?.token));
  const clientAToken = relog.json?.token;

  const grant = await req(`/api/admin/users/${encodeURIComponent(userIdA)}/grant-plan`, {
    token: superToken,
    method: 'POST',
    body: {
      plan: 'VIP',
      endUtc: new Date(Date.now() + 7 * 86400_000).toISOString(),
      reason: 'Test acces offert partenaire',
      confirm: true,
    },
  });
  check('accès offert VIP créé (201)', grant.status === 201 && grant.json?.grant?.plan === 'VIP');
  check('accès offert : aucun paiement créé', grant.json?.note?.includes('aucun paiement') === true);
  const billingAfterGrant = await req('/api/v1/billing', { token: clientAToken });
  check('plan effectif VIP côté client après accès offert', billingAfterGrant.status === 200 && billingAfterGrant.json?.plan === 'VIP');
  const paymentsAfterGrant = await req('/api/admin/payments', { token: superToken });
  check('paiements : aucun encaissement pour l’accès offert', paymentsAfterGrant.status === 200 && paymentsAfterGrant.json?.total === 0 && paymentsAfterGrant.json?.report?.confirmedUsd === 0);
  const subsAfterGrant = await req('/api/admin/subscriptions', { token: superToken });
  check('abonnements : accès offert listé séparément', subsAfterGrant.status === 200 && subsAfterGrant.json?.grants?.some((g) => g.id === grant.json?.grant?.id));

  const revoke = await req(`/api/admin/grants/${encodeURIComponent(grant.json?.grant?.id)}/revoke`, {
    token: superToken,
    method: 'POST',
    body: { reason: 'Fin du test acces offert' },
  });
  check('révocation de l’accès offert', revoke.status === 200 && Boolean(revoke.json?.grant?.revokedAtUtc));
  const billingAfterRevoke = await req('/api/v1/billing', { token: clientAToken });
  check('plan revenu à Free après révocation', billingAfterRevoke.status === 200 && billingAfterRevoke.json?.plan === 'FREE');

  // 4. Rôles et permissions côté serveur.
  console.log('--- 4. Rôles et permissions ---');
  const makeAdmin = async (role, tag) => {
    const email = `${tag}-admin-${Date.now()}@example.test`;
    const created = await req('/api/admin/admins', {
      token: superToken,
      method: 'POST',
      body: { email, displayName: tag, role, password: NEW_ADMIN_PASSWORD },
    });
    check(`création admin ${role}`, created.status === 201 && created.json?.admin?.role === role && created.json?.admin?.passwordHash === undefined);
    const logged = await adminLogin(email, NEW_ADMIN_PASSWORD);
    return { email, id: created.json?.admin?.id, token: logged.json?.token, loginStatus: logged.status };
  };
  const support = await makeAdmin('SUPPORT', 'support');
  check('support : connexion OK', support.loginStatus === 200);
  check('support : dashboard autorisé', (await req('/api/admin/dashboard', { token: support.token })).status === 200);
  check('support : utilisateurs autorisés', (await req('/api/admin/users', { token: support.token })).status === 200);
  check('support : paiements autorisés', (await req('/api/admin/payments', { token: support.token })).status === 200);
  check('support : paramètres admin refusés (403)', (await req('/api/admin/settings', { token: support.token })).status === 403);
  check('support : journal admin refusé (403)', (await req('/api/admin/audit', { token: support.token })).status === 403);
  check('support : services refusés (403)', (await req('/api/admin/services', { token: support.token })).status === 403);

  const auditor = await makeAdmin('AUDITOR', 'auditor');
  check('auditeur : journal autorisé', (await req('/api/admin/audit', { token: auditor.token })).status === 200);
  const clientB = await createVerifiedClient('client-b');
  const rowB = (await req(`/api/admin/users?q=${encodeURIComponent(clientB.email)}`, { token: superToken })).json?.rows?.[0];
  const auditorSuspend = await req(`/api/admin/users/${encodeURIComponent(rowB?.id)}/suspend`, {
    token: auditor.token,
    method: 'POST',
    body: { reason: 'Tentative auditeur', confirm: true },
  });
  check('auditeur : suspension refusée (403)', auditorSuspend.status === 403);
  const rowBAfter = (await req(`/api/admin/users/${encodeURIComponent(rowB?.id)}`, { token: superToken })).json;
  check('action refusée : aucun changement d’état', rowBAfter?.suspended === false);

  const technical = await makeAdmin('TECHNICAL', 'technical');
  check('technique : services autorisés', (await req('/api/admin/services', { token: technical.token })).status === 200);
  check('technique : utilisateurs refusés (403)', (await req('/api/admin/users', { token: technical.token })).status === 403);

  const lastSuper = await req(`/api/admin/admins/${encodeURIComponent(superId)}`, {
    token: superToken,
    method: 'PATCH',
    body: { active: false },
  });
  check('dernier super administrateur protégé (400)', lastSuper.status === 400);

  // 5. Journal d'activité.
  console.log('--- 5. Journal d’activité ---');
  const audit = await req('/api/admin/audit?pageSize=100', { token: superToken });
  const actions = (audit.json?.events || []).map((e) => e.action);
  check('journal : actions tracées', audit.status === 200 && ['ADMIN_USER_SUSPEND', 'ADMIN_USER_REACTIVATE', 'ADMIN_PLAN_GRANT', 'ADMIN_CREATE', 'ADMIN_ACCESS_DENIED'].every((a) => actions.includes(a)));
  check('journal : aucun secret dans les motifs', !JSON.stringify(audit.json).includes(ADMIN_PASSWORD) && !JSON.stringify(audit.json).includes(NEW_ADMIN_PASSWORD));

  // 6. État des services.
  console.log('--- 6. État des services ---');
  const services = await req('/api/admin/services', { token: superToken });
  const svcList = services.json?.services || [];
  check('services : liste non vide', services.status === 200 && svcList.length >= 6);
  check('services : aucun « disponible » par défaut sans mesure', svcList.every((s) => s.status !== 'UP'), JSON.stringify(svcList.map((s) => [s.id, s.status])));
  check('services : statuts connus uniquement', svcList.every((s) => ['UP', 'DOWN', 'DEGRADED', 'NOT_CONFIGURED', 'UNKNOWN'].includes(s.status)));
  check('services : notes de supervision', Array.isArray(services.json?.notes) && services.json.notes.some((n) => n.includes('inconnu')));

  // 7. SEO et séparation visibilité.
  console.log('--- 7. SEO et séparation visibilité ---');
  const adminPage = await req('/admin', { raw: true });
  check('page /admin servie (200)', adminPage.status === 200 && adminPage.text.includes('admin-root'));
  check('/admin : en-tête X-Robots-Tag noindex', (adminPage.headers.get('x-robots-tag') || '').includes('noindex'));
  check('/admin : Cache-Control no-store', (adminPage.headers.get('cache-control') || '').includes('no-store'));
  check('/admin : meta robots noindex + pas de données structurées', adminPage.text.includes('noindex, nofollow, noarchive') && !adminPage.text.includes('application/ld+json'));
  const adminHtmlDirect = await req('/admin.html', { raw: true });
  check('/admin.html : également noindex', adminHtmlDirect.status === 200 && (adminHtmlDirect.headers.get('x-robots-tag') || '').includes('noindex'));
  const robots = await req('/robots.txt', { raw: true });
  check('robots.txt interdit /admin et /api/admin/', robots.text.includes('Disallow: /admin') && robots.text.includes('Disallow: /api/admin/'));
  const sitemap = await req('/sitemap.xml', { raw: true });
  check('sitemap sans URL admin', sitemap.status === 200 && !sitemap.text.includes('admin'));
  const home = await req('/', { raw: true });
  check('page client sans contenu ni lien admin', home.status === 200 && !home.text.includes('admin-root') && !home.text.includes('Console d’administration') && !home.text.includes('href="/admin"'));
  check('page client conserve son SEO (index, follow)', home.text.includes('index, follow') && home.text.includes('application/ld+json'));
  try {
    const sw = fs.readFileSync('dist/sw.js', 'utf8');
    check('service worker client sans page ni bundle admin', !sw.includes('admin.html') && !sw.includes('assets/admin-'));
  } catch {
    check('service worker client sans page ni bundle admin', false, 'dist/sw.js introuvable');
  }
  try {
    const clientJs = fs.readdirSync('dist/assets').filter((f) => f.startsWith('main-'));
    const combined = clientJs.map((f) => fs.readFileSync(`dist/assets/${f}`, 'utf8')).join('\n');
    check('bundle client sans écran admin', combined.length > 0 && !combined.includes('Console d’administration') && !combined.includes('/api/admin/'));
  } catch {
    check('bundle client sans écran admin', false, 'bundle client introuvable');
  }

  // 8. Exports CSV et 2FA administrateur.
  console.log('--- 8. Exports CSV et MFA admin ---');
  const csvAnon = await req('/api/admin/export/users.csv', { raw: true });
  check('CSV utilisateurs : anonyme refusé (401)', csvAnon.status === 401);
  const csvTechnical = await req('/api/admin/export/users.csv', { token: technical.token, raw: true });
  check('CSV utilisateurs : rôle sans users.view refusé (403)', csvTechnical.status === 403);
  const csvPayTechnical = await req('/api/admin/export/payments.csv', { token: technical.token, raw: true });
  check('CSV paiements : rôle sans payments.view refusé (403)', csvPayTechnical.status === 403);
  const csvUsers = await req('/api/admin/export/users.csv', { token: support.token, raw: true });
  check('CSV utilisateurs : servi (200)', csvUsers.status === 200, `HTTP ${csvUsers.status}`);
  check('CSV utilisateurs : type CSV et pièce jointe', (csvUsers.headers.get('content-type') || '').includes('text/csv') && (csvUsers.headers.get('content-disposition') || '').includes('attachment; filename="utilisateurs-'));
  check('CSV utilisateurs : Cache-Control no-store', (csvUsers.headers.get('cache-control') || '').includes('no-store'));
  const csvBytesUsers = new Uint8Array(await (await fetch(`${BASE}/api/admin/export/users.csv`, { headers: { Authorization: `Bearer ${support.token}` } })).arrayBuffer());
  const hasBomUsers = csvBytesUsers[0] === 0xef && csvBytesUsers[1] === 0xbb && csvBytesUsers[2] === 0xbf;
  check('CSV utilisateurs : BOM UTF-8 et en-tête', hasBomUsers && csvUsers.text.replace(/^\uFEFF/, '').startsWith('id;email;displayName;'));
  check('CSV utilisateurs : contient les clients réels', csvUsers.text.includes(clientA.email) && csvUsers.text.includes(clientB.email));
  const csvUsersFiltered = await req(`/api/admin/export/users.csv?q=${encodeURIComponent(clientA.email)}`, { token: support.token, raw: true });
  check('CSV utilisateurs : filtre q appliqué', csvUsersFiltered.status === 200 && csvUsersFiltered.text.includes(clientA.email) && !csvUsersFiltered.text.includes(clientB.email));
  const csvPayments = await req('/api/admin/export/payments.csv', { token: support.token, raw: true });
  const csvBytesPay = new Uint8Array(await (await fetch(`${BASE}/api/admin/export/payments.csv`, { headers: { Authorization: `Bearer ${support.token}` } })).arrayBuffer());
  const hasBomPay = csvBytesPay[0] === 0xef && csvBytesPay[1] === 0xbb && csvBytesPay[2] === 0xbf;
  check('CSV paiements : servi avec en-tête et BOM', csvPayments.status === 200 && hasBomPay && csvPayments.text.replace(/^\uFEFF/, '').startsWith('id;userId;userEmail;plan;status;amountUsd;'));
  check('CSV paiements : pièce jointe datée', (csvPayments.headers.get('content-disposition') || '').includes('attachment; filename="paiements-'));
  const auditExport = await req('/api/admin/audit?pageSize=100', { token: superToken });
  check('CSV : exports journalisés', (auditExport.json?.events || []).some((e) => e.action === 'ADMIN_EXPORT_CSV'));

  const mfaAdmin = await makeAdmin('SUPPORT', 'mfa');
  const supportResetAttempt = await req(`/api/admin/admins/${encodeURIComponent(mfaAdmin.id)}/reset-mfa`, { token: support.token, method: 'POST', body: {} });
  check('MFA : réinitialisation refusée sans admins.manage (403)', supportResetAttempt.status === 403);
  const mfaSetup = await req('/api/admin/auth/mfa/setup', { token: mfaAdmin.token, method: 'POST', body: {} });
  const secret = mfaSetup.json?.secret;
  check('MFA : setup renvoie secret et otpauth', mfaSetup.status === 200 && typeof secret === 'string' && secret.length >= 16 && String(mfaSetup.json?.otpauthUrl).startsWith('otpauth://totp/'));
  const meAfterSetup = await req('/api/admin/auth/me', { token: mfaAdmin.token });
  check('MFA : secret jamais exposé par /auth/me', meAfterSetup.status === 200 && meAfterSetup.json?.admin?.mfaSecret === undefined && meAfterSetup.json?.admin?.mfaBackupCodes === undefined && !JSON.stringify(meAfterSetup.json).includes(secret));
  const mfaEnableBad = await req('/api/admin/auth/mfa/enable', { token: mfaAdmin.token, method: 'POST', body: { code: '000000' } });
  check('MFA : activation avec mauvais code refusée (400)', mfaEnableBad.status === 400);
  const mfaEnable = await req('/api/admin/auth/mfa/enable', { token: mfaAdmin.token, method: 'POST', body: { code: totp(secret) } });
  const backupCodes = mfaEnable.json?.backupCodes || [];
  check('MFA : activation OK avec 10 codes de secours', mfaEnable.status === 200 && backupCodes.length === 10 && backupCodes.every((c) => /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(c)));
  const meAfterEnable = await req('/api/admin/auth/me', { token: mfaAdmin.token });
  check('MFA : mfaEnabled exposé, secret et empreintes absents', meAfterEnable.json?.admin?.mfaEnabled === true && meAfterEnable.json?.admin?.mfaSecret === undefined && meAfterEnable.json?.admin?.mfaBackupCodes === undefined);
  const loginNoMfa = await adminLogin(mfaAdmin.email, NEW_ADMIN_PASSWORD);
  check('MFA : connexion sans code refusée (403 mfaRequired)', loginNoMfa.status === 403 && loginNoMfa.json?.mfaRequired === true && loginNoMfa.json?.token === undefined);
  const loginBadMfa = await req('/api/admin/auth/login', { method: 'POST', body: { email: mfaAdmin.email, password: NEW_ADMIN_PASSWORD, mfaCode: '111111' } });
  check('MFA : connexion avec mauvais code refusée (403)', loginBadMfa.status === 403 && loginBadMfa.json?.mfaRequired === true);
  const loginTotp = await req('/api/admin/auth/login', { method: 'POST', body: { email: mfaAdmin.email, password: NEW_ADMIN_PASSWORD, mfaCode: totp(secret) } });
  check('MFA : connexion avec code TOTP acceptée', loginTotp.status === 200 && Boolean(loginTotp.json?.token));
  const loginReplay = await req('/api/admin/auth/login', { method: 'POST', body: { email: mfaAdmin.email, password: NEW_ADMIN_PASSWORD, mfaCode: totp(secret) } });
  check('MFA : même code TOTP rejoué refusé (403)', loginReplay.status === 403 && loginReplay.json?.mfaRequired === true);
  const loginBackup = await req('/api/admin/auth/login', { method: 'POST', body: { email: mfaAdmin.email, password: NEW_ADMIN_PASSWORD, mfaCode: backupCodes[0] } });
  check('MFA : connexion avec code de secours acceptée', loginBackup.status === 200 && Boolean(loginBackup.json?.token));
  const loginBackupReuse = await req('/api/admin/auth/login', { method: 'POST', body: { email: mfaAdmin.email, password: NEW_ADMIN_PASSWORD, mfaCode: backupCodes[0] } });
  check('MFA : code de secours à usage unique', loginBackupReuse.status === 403 && loginBackupReuse.json?.mfaRequired === true);
  const disableBadPassword = await req('/api/admin/auth/mfa/disable', { token: loginTotp.json?.token, method: 'POST', body: { password: 'MauvaisMotDePasse#1', code: totp(secret) } });
  check('MFA : désactivation sans mot de passe valide refusée (403)', disableBadPassword.status === 403);
  const disable = await req('/api/admin/auth/mfa/disable', { token: loginTotp.json?.token, method: 'POST', body: { password: NEW_ADMIN_PASSWORD, code: totp(secret) } });
  check('MFA : désactivation avec mot de passe et code acceptée', disable.status === 200 && disable.json?.ok === true);
  const loginAfterDisable = await adminLogin(mfaAdmin.email, NEW_ADMIN_PASSWORD);
  check('MFA : connexion sans code après désactivation', loginAfterDisable.status === 200 && Boolean(loginAfterDisable.json?.token));
  const setup2 = await req('/api/admin/auth/mfa/setup', { token: loginAfterDisable.json?.token, method: 'POST', body: {} });
  const secret2 = setup2.json?.secret;
  const enable2 = await req('/api/admin/auth/mfa/enable', { token: loginAfterDisable.json?.token, method: 'POST', body: { code: totp(secret2) } });
  check('MFA : réactivation possible', setup2.status === 200 && enable2.status === 200);
  const resetMfa = await req(`/api/admin/admins/${encodeURIComponent(mfaAdmin.id)}/reset-mfa`, { token: superToken, method: 'POST', body: { reason: 'Test de réinitialisation MFA' } });
  check('MFA : réinitialisation par super administrateur', resetMfa.status === 200 && resetMfa.json?.admin?.mfaEnabled === false && resetMfa.json?.admin?.mfaSecret === undefined);
  const revokedTarget = await req('/api/admin/auth/me', { token: loginAfterDisable.json?.token });
  check('MFA : sessions de l’administrateur réinitialisé révoquées (401)', revokedTarget.status === 401);
  const loginAfterReset = await adminLogin(mfaAdmin.email, NEW_ADMIN_PASSWORD);
  check('MFA : connexion sans code après réinitialisation', loginAfterReset.status === 200 && Boolean(loginAfterReset.json?.token));
  const auditMfa = await req('/api/admin/audit?pageSize=100', { token: superToken });
  const mfaActions = (auditMfa.json?.events || []).map((e) => e.action);
  check('MFA : actions journalisées', ['ADMIN_MFA_SETUP', 'ADMIN_MFA_ENABLED', 'ADMIN_MFA_BACKUP_USED', 'ADMIN_MFA_DISABLED', 'ADMIN_MFA_RESET'].every((a) => mfaActions.includes(a)));
  check('MFA : aucun secret ni code dans le journal', !JSON.stringify(auditMfa.json).includes(secret) && !JSON.stringify(auditMfa.json).includes(backupCodes[0]));

  // 9. Déconnexion admin.
  console.log('--- 9. Déconnexion ---');
  const logout = await req('/api/admin/auth/logout', { token: superToken, method: 'POST', body: {} });
  check('déconnexion admin', logout.status === 200);
  const afterLogout = await req('/api/admin/dashboard', { token: superToken });
  check('jeton admin révoqué après déconnexion', afterLogout.status === 401);

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Erreur fatale :', error);
  process.exit(1);
});
