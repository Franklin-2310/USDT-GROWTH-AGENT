/**
 * Phase 16 — recette HTTP du wallet en garde interne (étape 1, sans blockchain).
 *
 * Prérequis : serveur local en mémoire avec le flag et le secret de scan :
 *   PORT=4366 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
 *     CUSTODY_WALLET_ENABLED=true \
 *     SCAN_TRIGGER_SECRET=test-scan-secret-1234567890 npx tsx server.ts
 *   PHASE16_BASE_URL=http://127.0.0.1:4366 node tests/phase16_custody_e2e_check.mjs
 */
const BASE = (process.env.PHASE16_BASE_URL || 'http://127.0.0.1:4366').replace(/\/$/, '');
const SCAN_SECRET = 'test-scan-secret-1234567890';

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

async function req(path, { token, method = 'GET', body, headers: extraHeaders } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(extraHeaders || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

const PASSWORD = 'TestPass#2026x';

async function registerVerified(label) {
  const email = `qa-custody-${label}-${Date.now()}@example.com`;
  const reg = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email, password: PASSWORD, displayName: `QA Custody ${label}`, language: 'fr' },
  });
  if (reg.status !== 201 || !reg.json?.token) throw new Error(`inscription ${label} impossible: HTTP ${reg.status} ${reg.text.slice(0, 120)}`);
  const token = reg.json.token;
  const code = reg.json?.verificationDelivery?.previewCode;
  const verify = await req('/api/v1/auth/verify-email', { token, method: 'POST', body: { code } });
  if (verify.status !== 200) throw new Error(`vérification ${label} impossible: HTTP ${verify.status}`);
  return { token, email };
}

async function main() {
  // Compte non vérifié : ouverture refusée.
  const unverifiedEmail = `qa-custody-unverified-${Date.now()}@example.com`;
  const regUnverified = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email: unverifiedEmail, password: PASSWORD, displayName: 'QA Non Vérifié', language: 'fr' },
  });
  check('compte non vérifié créé', regUnverified.status === 201 && Boolean(regUnverified.json?.token), `HTTP ${regUnverified.status}`);
  const unverifiedCustody = await req('/api/v1/custody/wallet', {
    token: regUnverified.json?.token,
    method: 'POST',
    body: { network: 'Arbitrum One' },
  });
  check(
    'ouverture du wallet en garde refusée avant vérification e-mail',
    unverifiedCustody.status === 403 && unverifiedCustody.json?.code === 'EMAIL_NOT_VERIFIED',
    `HTTP ${unverifiedCustody.status} ${unverifiedCustody.text.slice(0, 120)}`
  );

  const { token } = await registerVerified('a');
  const { token: tokenB } = await registerVerified('b');

  const wallets0 = await req('/api/v1/wallets', { token });
  check(
    'catalogue wallets annonce le wallet en garde activé',
    wallets0.status === 200 && wallets0.json?.custodyEnabled === true && typeof wallets0.json?.custodyDisclaimer === 'string',
    `HTTP ${wallets0.status}`
  );

  // Ouverture du wallet en garde.
  const open = await req('/api/v1/custody/wallet', {
    token,
    method: 'POST',
    body: { network: 'Arbitrum One', label: 'Garde QA' },
  });
  const wallet = open.json?.wallet;
  check(
    'wallet en garde interne créé (sans blockchain)',
    open.status === 201 &&
      open.json?.created === true &&
      open.json?.mode === 'ledger' &&
      wallet?.connectorType === 'CUSTODY' &&
      /^custody:CUST-[A-F0-9]{10}$/.test(wallet?.address ?? '') &&
      wallet?.balanceUsdt === 0,
    `HTTP ${open.status} ${open.text.slice(0, 160)}`
  );
  check('wallet en garde sans clé privée ni adresse EVM', !/^0x[0-9a-fA-F]{40}$/.test(wallet?.address ?? ''));
  const openAgain = await req('/api/v1/custody/wallet', { token, method: 'POST', body: { network: 'Arbitrum One' } });
  check(
    'réouverture idempotente : même wallet renvoyé',
    openAgain.status === 200 && openAgain.json?.created === false && openAgain.json?.wallet?.id === wallet?.id,
    `HTTP ${openAgain.status}`
  );
  check(
    'wallet en garde visible dans la liste des wallets',
    (await req('/api/v1/wallets', { token })).json?.wallets?.some((w) => w.id === wallet?.id && w.connectorType === 'CUSTODY')
  );
  check(
    'un autre compte ne voit pas le wallet en garde',
    (await req('/api/v1/wallets', { token: tokenB })).json?.wallets?.every((w) => w.id !== wallet?.id)
  );

  // Dépôt déclaré puis confirmation opérateur.
  const deposit = await req('/api/v1/transfers/deposit-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', grossAmount: 20 },
  });
  const depTrf = deposit.json?.transfer;
  check(
    'dépôt en garde créé en attente (ledgerOnly, sans adresse on-chain)',
    deposit.status === 201 &&
      depTrf?.ledgerOnly === true &&
      depTrf?.state === 'AWAITING_SIGNATURE' &&
      depTrf?.verificationProvider === 'CUSTODY_LEDGER' &&
      depTrf?.toAddress === wallet.address,
    `HTTP ${deposit.status} ${deposit.text.slice(0, 200)}`
  );

  const submit = await req(`/api/v1/transfers/${depTrf.id}/submit`, { token, method: 'POST', body: {} });
  check(
    'soumission sans hash on-chain acceptée pour la garde interne',
    submit.status === 200 &&
      submit.json?.transfer?.state === 'PENDING' &&
      String(submit.json?.transfer?.txHash ?? '').startsWith('CUSTODY-') &&
      submit.json?.transfer?.confirmations === 0,
    `HTTP ${submit.status} ${submit.text.slice(0, 160)}`
  );

  const userConfirm = await req(`/api/v1/transfers/${depTrf.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'CONFIRMED' },
  });
  check(
    'l’utilisateur ne peut pas confirmer lui-même un transfert en garde',
    userConfirm.status === 403 && userConfirm.json?.code === 'OPERATOR_CONFIRMATION_REQUIRED',
    `HTTP ${userConfirm.status} ${userConfirm.text.slice(0, 160)}`
  );
  const walletsAfterUser = await req('/api/v1/wallets', { token });
  check(
    'aucun crédit avant confirmation opérateur',
    walletsAfterUser.json?.wallets?.find((w) => w.id === wallet.id)?.balanceUsdt === 0
  );

  // Route interne protégée par le secret de scan.
  const listNoSecret = await req('/api/v1/internal/custody/transfers');
  check('liste interne refusée sans secret', listNoSecret.status === 401, `HTTP ${listNoSecret.status}`);
  const listBadSecret = await req('/api/v1/internal/custody/transfers', { headers: { 'x-scan-secret': 'mauvaise-valeur' } });
  check('liste interne refusée avec mauvais secret', listBadSecret.status === 401, `HTTP ${listBadSecret.status}`);
  const listOk = await req('/api/v1/internal/custody/transfers', { headers: { 'x-scan-secret': SCAN_SECRET } });
  check(
    'liste interne des transferts en garde en attente',
    listOk.status === 200 &&
      listOk.json?.transfers?.some((t) => t.id === depTrf.id && t.direction === 'DEPOSIT_TO_WALLET' && t.isDemo === false),
    `HTTP ${listOk.status} ${listOk.text.slice(0, 160)}`
  );

  const confirmNoSecret = await req(`/api/v1/internal/custody/transfers/${depTrf.id}/confirm`, { method: 'POST' });
  check('confirmation interne refusée sans secret', confirmNoSecret.status === 401, `HTTP ${confirmNoSecret.status}`);

  const confirmInternal = await req(`/api/v1/internal/custody/transfers/${depTrf.id}/confirm`, {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  const confirmedTrf = confirmInternal.json?.transfer;
  const expectedNet = Number(depTrf.netAmount);
  check(
    'confirmation opérateur : transfert confirmé sur registre interne',
    confirmInternal.status === 200 &&
      confirmedTrf?.state === 'CONFIRMED' &&
      confirmedTrf?.verificationStatus === 'NOT_REQUIRED' &&
      confirmedTrf?.verificationProvider === 'CUSTODY_LEDGER' &&
      confirmedTrf?.confirmations === depTrf.requiredConfirmations &&
      confirmedTrf?.receivedAmount === expectedNet,
    `HTTP ${confirmInternal.status} ${confirmInternal.text.slice(0, 200)}`
  );
  check(
    'solde du wallet crédité du montant net',
    confirmInternal.json?.wallet?.balanceUsdt === expectedNet && expectedNet === 19.92,
    `solde=${confirmInternal.json?.wallet?.balanceUsdt} net=${expectedNet}`
  );

  const portfolio = await req('/api/v1/portfolio/summary', { token });
  const ledgerMatches = portfolio.json?.ledger?.filter((l) => l.idempotencyKey === `trf-confirmed:${depTrf.id}`) ?? [];
  check(
    'une seule écriture ledger idempotente pour le dépôt confirmé',
    ledgerMatches.length === 1 &&
      ledgerMatches[0].type === 'DEPOSIT' &&
      ledgerMatches[0].status === 'CONFIRMED' &&
      ledgerMatches[0].netAmount === expectedNet &&
      ledgerMatches[0].sourceDetail.includes('garde interne'),
    `entrées=${ledgerMatches.length}`
  );
  check(
    'portefeuille : le solde du wallet en garde est compté dans le capital',
    Number(portfolio.json?.summary?.walletCapitalUsdt ?? 0) === expectedNet,
    `walletCapitalUsdt=${portfolio.json?.summary?.walletCapitalUsdt}`
  );

  const confirmAgain = await req(`/api/v1/internal/custody/transfers/${depTrf.id}/confirm`, {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  const portfolioAfter = await req('/api/v1/portfolio/summary', { token });
  check(
    'seconde confirmation idempotente sans double crédit',
    confirmAgain.status === 200 &&
      confirmAgain.json?.idempotent === true &&
      confirmAgain.json?.transfer?.state === 'CONFIRMED' &&
      (portfolioAfter.json?.ledger?.filter((l) => l.idempotencyKey === `trf-confirmed:${depTrf.id}`)?.length ?? 0) === 1
  );
  check(
    'solde inchangé après seconde confirmation',
    (await req('/api/v1/wallets', { token })).json?.wallets?.find((w) => w.id === wallet.id)?.balanceUsdt === expectedNet
  );
  check(
    'un autre compte ne peut pas confirmer ce transfert via la route utilisateur',
    (await req(`/api/v1/transfers/${depTrf.id}/confirm`, { token: tokenB, method: 'POST', body: { outcome: 'CONFIRMED' } })).status === 404
  );

  // Virement vers l'exchange : allowlist + délai de 15 minutes.
  const exchangeAddr = '0x2222222222222222222222222222222222222222';
  const withdrawNotAllowed = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', toAddress: exchangeAddr, grossAmount: 5 },
  });
  check(
    'virement refusé hors allowlist',
    withdrawNotAllowed.status === 403 && withdrawNotAllowed.json?.code === 'DESTINATION_NOT_ALLOWLISTED',
    `HTTP ${withdrawNotAllowed.status}`
  );
  const addAllow = await req(`/api/v1/wallets/${wallet.id}/allowlist`, {
    token,
    method: 'POST',
    body: { address: exchangeAddr, network: 'Arbitrum One', label: 'Dépôt exchange QA' },
  });
  check('adresse exchange ajoutée à l’allowlist', addAllow.status === 200, `HTTP ${addAllow.status}`);
  const withdrawLocked = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', toAddress: exchangeAddr, grossAmount: 5 },
  });
  check(
    'virement refusé pendant le délai de sécurité de 15 minutes',
    withdrawLocked.status === 423 && withdrawLocked.json?.code === 'ALLOWLIST_LOCKED',
    `HTTP ${withdrawLocked.status} ${withdrawLocked.text.slice(0, 140)}`
  );

  // Un retour FAILED reste possible pour l'utilisateur (annulation avant opérateur).
  const dep2 = await req('/api/v1/transfers/deposit-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', grossAmount: 10 },
  });
  const fail = await req(`/api/v1/transfers/${dep2.json?.transfer?.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'FAILED' },
  });
  check('l’utilisateur peut annuler (FAILED) un dépôt en garde non confirmé', fail.status === 200 && fail.json?.transfer?.state === 'FAILED', `HTTP ${fail.status}`);
  const fail2 = await req(`/api/v1/internal/custody/transfers/${dep2.json?.transfer?.id}/confirm`, {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check('confirmation opérateur refusée sur transfert déjà annulé', fail2.status === 409, `HTTP ${fail2.status}`);

  // Nettoyage : aucune trace nécessaire (serveur mémoire).
  console.log(`\nPhase 16 garde interne E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Erreur recette phase 16 :', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
