/**
 * Phase 13 — recette de bout en bout de la fiabilisation.
 *
 * Prérequis : serveur local en mémoire, e-mail en mode aperçu, secrets de test :
 *   PORT=4360 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
 *     SCAN_TRIGGER_SECRET=test-scan-secret-1234567890 \
 *     INGEST_SECRET=test-ingest-secret-1234567890 \
 *     ONCHAIN_RPC_ARBITRUM_ONE=http://127.0.0.1:4361 npx tsx server.ts
 *   PHASE13_BASE_URL=http://127.0.0.1:4360 node tests/phase13_e2e_check.mjs
 */
import http from 'node:http';

const BASE = (process.env.PHASE13_BASE_URL || 'http://127.0.0.1:4360').replace(/\/$/, '');
const SCAN_SECRET = 'test-scan-secret-1234567890';
const INGEST_SECRET = 'test-ingest-secret-1234567890';
const RPC_PORT = 4361;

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

// Nœud EVM simulé pour la vérification on-chain.
const WALLET = '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209';
const EXCHANGE_ADDR = '0x2222222222222222222222222222222222222222';
const TX_HASH = `0x${'b'.repeat(64)}`;
const ONE_ETH = `0x${(10n ** 18n).toString(16)}`;

const rpcServer = http.createServer((request, response) => {
  let raw = '';
  request.on('data', (chunk) => {
    raw += chunk;
  });
  request.on('end', () => {
    let body = {};
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      body = {};
    }
    let result = null;
    if (body.method === 'eth_getTransactionByHash') {
      result = {
        hash: TX_HASH,
        from: '0x1111111111111111111111111111111111111111',
        to: WALLET,
        value: ONE_ETH,
      };
    } else if (body.method === 'eth_getTransactionReceipt') {
      result = { status: '0x1', blockNumber: '0x10', logs: [] };
    } else if (body.method === 'eth_blockNumber') {
      result = '0x20';
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  });
});

async function main() {
  await new Promise((resolve) => rpcServer.listen(RPC_PORT, '127.0.0.1', resolve));

  const email = `qa-fiabilite-${Date.now()}@example.com`;
  const password = 'TestPass#2026x';
  const reg = await req('/api/v1/auth/register', { method: 'POST', body: { email, password, displayName: 'QA Fiabilité', language: 'fr' } });
  check('compte de test créé', reg.status === 201 && Boolean(reg.json?.token), `HTTP ${reg.status} ${reg.text.slice(0, 120)}`);
  const token = reg.json?.token;
  const verify = await req('/api/v1/auth/verify-email', {
    token,
    method: 'POST',
    body: { code: reg.json?.verificationDelivery?.previewCode },
  });
  check('e-mail vérifié', verify.status === 200 && verify.json?.user?.emailVerified === true, `HTTP ${verify.status}`);

  // 1. Frais versionnés
  const walletsBefore = await req('/api/v1/wallets', { token });
  check(
    'catalogue des frais versionnés exposé',
    walletsBefore.status === 200 &&
      Array.isArray(walletsBefore.json?.supportedNetworks?.['Arbitrum One']?.fees) &&
      walletsBefore.json.supportedNetworks['Arbitrum One'].fees[0]?.version?.length > 0,
    `HTTP ${walletsBefore.status}`
  );
  const feeUpdate = await req('/api/v1/internal/network-fees', {
    method: 'POST',
    headers: { 'x-ingest-secret': INGEST_SECRET },
    body: { network: 'Arbitrum One', asset: 'USDT', estimatedFeeUsdt: 0.06, source: 'Test partenaire', sourceUrl: 'https://example.com/fees', version: 'test-v2' },
  });
  check('mise à jour interne des frais acceptée', feeUpdate.status === 200 && feeUpdate.json?.fee?.version === 'test-v2', `HTTP ${feeUpdate.status} ${feeUpdate.text.slice(0, 100)}`);
  const feeBadSecret = await req('/api/v1/internal/network-fees', {
    method: 'POST',
    headers: { 'x-ingest-secret': 'mauvais-secret-123456' },
    body: { network: 'Arbitrum One', asset: 'USDT', estimatedFeeUsdt: 0.06, source: 'Test', version: 'test-v2' },
  });
  check('mise à jour des frais sans bon secret refusée (401)', feeBadSecret.status === 401, `HTTP ${feeBadSecret.status}`);
  const feesAfter = await req('/api/v1/transfers/network-params', { token });
  const arbUsdt = feesAfter.json?.fees?.find((f) => f.network === 'Arbitrum One' && f.asset === 'USDT');
  check('nouvelle version de frais relue', arbUsdt?.version === 'test-v2' && arbUsdt?.estimatedFeeUsdt === 0.06 && arbUsdt?.isFallback === false, JSON.stringify(arbUsdt));

  // 2. Wallet réel (non démo) et provenance estimée
  const wal = await req('/api/v1/wallets/connect', {
    token,
    method: 'POST',
    body: { address: WALLET, network: 'Arbitrum One', connectorType: 'WATCH_ONLY', label: 'Wallet réel test', balanceUsdt: 0 },
  });
  check('wallet réel connecté', wal.status === 201 && wal.json?.wallet?.network === 'Arbitrum One', `HTTP ${wal.status}`);
  check('solde wallet marqué estimé', wal.json?.wallet?.balanceSource === 'USER_ESTIMATE' && wal.json?.wallet?.isDemo === false);
  const walletId = wal.json.wallet.id;

  // 3. Dépôt réel : hash obligatoire, vérification serveur, crédit unique
  const dep = await req('/api/v1/transfers/deposit-intents', {
    token,
    method: 'POST',
    body: { walletId, asset: 'ETH', network: 'Arbitrum One', grossAmount: 1 },
  });
  check(
    'intention de dépôt réel créée avec frais versionnés',
    dep.status === 201 && dep.json?.transfer?.feeVersion?.length > 0 && dep.json?.transfer?.isDemo === false && dep.json?.transfer?.verificationStatus === 'PENDING',
    `HTTP ${dep.status} ${dep.text.slice(0, 120)}`
  );
  const depId = dep.json.transfer.id;

  const submitNoHash = await req(`/api/v1/transfers/${depId}/submit`, { token, method: 'POST', body: {} });
  check('soumission réelle sans hash refusée (400)', submitNoHash.status === 400 && submitNoHash.json?.code === 'TX_HASH_REQUIRED', `HTTP ${submitNoHash.status}`);

  const submit = await req(`/api/v1/transfers/${depId}/submit`, { token, method: 'POST', body: { txHash: TX_HASH } });
  check('soumission réelle en attente sans crédit', submit.status === 200 && submit.json?.transfer?.state === 'PENDING' && submit.json?.transfer?.confirmations === 0, `HTTP ${submit.status}`);

  const beforeConfirm = await req('/api/v1/portfolio/summary', { token });
  const capitalBefore = beforeConfirm.json?.summary?.confirmedCapitalUsdt;
  const confirm = await req(`/api/v1/transfers/${depId}/confirm`, { token, method: 'POST', body: { outcome: 'CONFIRMED' } });
  check(
    'confirmation réelle vérifiée on-chain',
    confirm.status === 200 && confirm.json?.transfer?.state === 'CONFIRMED' && confirm.json?.transfer?.verificationStatus === 'VERIFIED' && confirm.json?.transfer?.receivedAmount === 1,
    `HTTP ${confirm.status} ${confirm.text.slice(0, 180)}`
  );
  const confirmAgain = await req(`/api/v1/transfers/${depId}/confirm`, { token, method: 'POST', body: { outcome: 'CONFIRMED' } });
  check('double confirmation idempotente', confirmAgain.status === 200 && confirmAgain.json?.idempotent === true, `HTTP ${confirmAgain.status}`);
  const afterConfirm = await req('/api/v1/portfolio/summary', { token });
  const ledgerRows = afterConfirm.json?.ledger?.filter((l) => l.idempotencyKey === `trf-confirmed:${depId}`) ?? [];
  check('une seule écriture ledger pour le dépôt', ledgerRows.length === 1, `rows=${ledgerRows.length}`);
  check('capital confirmé augmenté du net', Number(afterConfirm.json?.summary?.confirmedCapitalUsdt) > Number(capitalBefore), `avant=${capitalBefore} après=${afterConfirm.json?.summary?.confirmedCapitalUsdt}`);
  check('solde wallet mis à jour par le ledger', afterConfirm.json?.summary?.walletCapitalUsdt === 0.92, `wallet=${afterConfirm.json?.summary?.walletCapitalUsdt}`);
  const walletsAfter = await req('/api/v1/wallets', { token });
  const updatedWallet = walletsAfter.json?.wallets?.find((w) => w.id === walletId);
  check('provenance du wallet passee en LEDGER_ESTIMATE', updatedWallet?.balanceSource === 'LEDGER_ESTIMATE', `source=${updatedWallet?.balanceSource}`);

  // 4. Allowlist obligatoire et délai de sécurité
  const wdNoAllow = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId, asset: 'ETH', network: 'Arbitrum One', toAddress: EXCHANGE_ADDR, grossAmount: 0.2 },
  });
  check('retrait hors allowlist refusé (403)', wdNoAllow.status === 403 && wdNoAllow.json?.code === 'DESTINATION_NOT_ALLOWLISTED', `HTTP ${wdNoAllow.status} ${wdNoAllow.text.slice(0, 120)}`);

  const addAllow = await req(`/api/v1/wallets/${walletId}/allowlist`, {
    token,
    method: 'POST',
    body: { address: EXCHANGE_ADDR, network: 'Arbitrum One', label: 'Dépôt exchange test' },
  });
  check('adresse ajoutée à l’allowlist', addAllow.status === 200 && addAllow.json?.wallet?.allowlistedAddresses?.length === 1, `HTTP ${addAllow.status}`);

  const wdLocked = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId, asset: 'ETH', network: 'Arbitrum One', toAddress: EXCHANGE_ADDR, grossAmount: 0.2 },
  });
  check('retrait pendant le délai de 15 min refusé (423)', wdLocked.status === 423 && wdLocked.json?.code === 'ALLOWLIST_LOCKED', `HTTP ${wdLocked.status} ${wdLocked.text.slice(0, 120)}`);

  const wdBadNet = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId, asset: 'USDT', network: 'TRC20 (Tron)', toAddress: EXCHANGE_ADDR, grossAmount: 0.2 },
  });
  check('réseau différent du wallet refusé (400)', wdBadNet.status === 400, `HTTP ${wdBadNet.status}`);

  // 5. Écriture compensatoire et intégrité du ledger
  const addEvent = await req('/api/v1/portfolio/events', {
    token,
    method: 'POST',
    body: { type: 'ADJUSTMENT', asset: 'USDT', grossAmount: 10, fee: 0, status: 'CONFIRMED', note: 'Test compensation' },
  });
  check('événement manuel ajouté', addEvent.status === 201 && Boolean(addEvent.json?.event?.id), `HTTP ${addEvent.status}`);
  const eventId = addEvent.json.event.id;
  const afterAdd = await req('/api/v1/portfolio/summary', { token });
  const capitalAfterAdd = Number(afterAdd.json?.summary?.confirmedCapitalUsdt);

  const revNoReason = await req(`/api/v1/portfolio/events/${eventId}/reverse`, { token, method: 'POST', body: { reason: '' } });
  check('compensation sans motif refusée (400)', revNoReason.status === 400, `HTTP ${revNoReason.status}`);

  const rev = await req(`/api/v1/portfolio/events/${eventId}/reverse`, { token, method: 'POST', body: { reason: 'Erreur de saisie de test' } });
  check(
    'écriture compensatoire créée sans modifier l’original',
    rev.status === 201 && rev.json?.event?.type === 'REVERSAL' && rev.json?.event?.netAmount === -10 && rev.json?.event?.reversesEventId === eventId,
    `HTTP ${rev.status} ${rev.text.slice(0, 120)}`
  );
  const revAgain = await req(`/api/v1/portfolio/events/${eventId}/reverse`, { token, method: 'POST', body: { reason: 'Deuxième compensation' } });
  check('double compensation refusée (409)', revAgain.status === 409 && revAgain.json?.code === 'ALREADY_REVERSED', `HTTP ${revAgain.status}`);
  const afterReverse = await req('/api/v1/portfolio/summary', { token });
  check(
    'capital revenu au niveau avant ajustement',
    Math.abs(Number(afterReverse.json?.summary?.confirmedCapitalUsdt) - (capitalAfterAdd - 10)) < 0.0001,
    `après=${afterReverse.json?.summary?.confirmedCapitalUsdt} attendu=${capitalAfterAdd - 10}`
  );
  const original = afterReverse.json?.ledger?.find((l) => l.id === eventId);
  check('écriture originale conservée intacte', original && original.netAmount === 10 && original.reversesEventId == null);

  const reverseWallet = await req(`/api/v1/portfolio/events/${ledgerRows[0].id}/reverse`, { token, method: 'POST', body: { reason: 'Tentative interdite' } });
  check('compensation d’une écriture wallet refusée (400)', reverseWallet.status === 400 && reverseWallet.json?.code === 'LEDGER_ENTRY_NOT_REVERSIBLE', `HTTP ${reverseWallet.status}`);

  // 6. Réconciliation
  const reconcile = await req('/api/v1/portfolio/reconcile', { token, method: 'POST', body: {} });
  const report = reconcile.json?.report;
  check(
    'rapport de réconciliation produit',
    reconcile.status === 201 && report?.differenceUsdt === 0 && Array.isArray(report?.items) && report.items.length >= 3,
    `HTTP ${reconcile.status} ${reconcile.text.slice(0, 160)}`
  );
  const item = (id) => report?.items?.find((i) => i.id === id);
  check('contrôle arithmétique OK', item('arithmetic')?.status === 'OK');
  check('contrôle d’idempotence OK', item('idempotence')?.status === 'OK');
  check('contrôle des compensations OK', item('reversals')?.status === 'OK');
  const latestRecon = await req('/api/v1/portfolio/reconciliation', { token });
  check('dernier rapport relu', latestRecon.status === 200 && latestRecon.json?.report?.id === report?.id);

  const internalRecon = await req('/api/v1/internal/reconcile', { method: 'POST', headers: { 'x-scan-secret': SCAN_SECRET }, body: {} });
  check('réconciliation interne (cron) acceptée', internalRecon.status === 200 && internalRecon.json?.processed >= 1, `HTTP ${internalRecon.status} ${internalRecon.text.slice(0, 100)}`);
  const internalBad = await req('/api/v1/internal/reconcile', { method: 'POST', headers: { 'x-scan-secret': 'mauvais-secret-123456' }, body: {} });
  check('réconciliation interne sans bon secret refusée (401)', internalBad.status === 401, `HTTP ${internalBad.status}`);

  // 7. Score versionné et veto
  const opps = await req('/api/v1/opportunities', { token });
  const allScored = Array.isArray(opps.json?.opportunities) && opps.json.opportunities.length > 0 && opps.json.opportunities.every((o) => o.score?.version);
  check('tous les scores portent une version', allScored, `HTTP ${opps.status}`);
  const expired = opps.json?.opportunities?.find((o) => o.eligibility === 'EXPIRED');
  check('campagne expirée : score 0 et veto', expired?.score?.total === 0 && (expired?.score?.vetoes?.length ?? 0) > 0, JSON.stringify(expired?.score));
  const active = opps.json?.opportunities?.find((o) => o.eligibility !== 'EXPIRED' && o.eligibility !== 'NOT_ELIGIBLE');
  check('campagne active : raisons présentes', Boolean(active?.score?.reasons), JSON.stringify(active?.score));

  // 8. Nettoyage
  const del = await req('/api/v1/auth/delete-account', { token, method: 'POST', body: { confirmationText: 'SUPPRIMER', password } });
  check('compte de test supprimé', del.status === 200 && del.json?.deleted === true, `HTTP ${del.status}`);

  console.log(`\nPhase 13 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error('ERREUR', error);
    process.exitCode = 1;
  })
  .finally(() => {
    rpcServer.close();
  });
