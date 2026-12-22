/**
 * Phase 17 — recette HTTP du wallet en garde EVM (étape 2, clés privées + on-chain).
 *
 * Prérequis : serveur local en mémoire, e-mail en mode aperçu, secrets de test :
 *   PORT=4367 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
 *     CUSTODY_WALLET_ENABLED=true CUSTODY_EVM_ENABLED=true \
 *     CUSTODY_ALLOWLIST_DELAY_MS=0 \
 *     SCAN_TRIGGER_SECRET=test-scan-secret-1234567890 \
 *     ONCHAIN_RPC_ARBITRUM_ONE=http://127.0.0.1:4368 npx tsx server.ts
 *   PHASE17_BASE_URL=http://127.0.0.1:4367 node tests/phase17_custody_evm_e2e_check.mjs
 */
import http from 'node:http';
import { keccak_256 } from '@noble/hashes/sha3.js';

const BASE = (process.env.PHASE17_BASE_URL || 'http://127.0.0.1:4367').replace(/\/$/, '');
const SCAN_SECRET = 'test-scan-secret-1234567890';
const RPC_PORT = 4368;
const PASSWORD = 'TestPass#2026x';

const USDT_TOKEN = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9';
const USDC_TOKEN = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const EXCHANGE_ADDR = '0x2222222222222222222222222222222222222222';
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SCAN_TX = `0x${'e'.repeat(64)}`;
const DEP_TX = `0x${'d'.repeat(64)}`;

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

function toHex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

function hexToBytes(hex) {
  const clean = hex.replace(/^0x/i, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function padAddress(address) {
  return `0x${'0'.repeat(24)}${address.replace(/^0x/i, '').toLowerCase()}`;
}

function padWord(value) {
  return `0x${BigInt(value).toString(16).padStart(64, '0')}`;
}

// État simulé de la chaîne Arbitrum One.
let custodyAddress = '';
let usdtBalance = 10_000_000n; // 10 USDT
let usdcBalance = 0n;
let withdrawTxHash = '';
let withdrawMined = false;
let sentRawCount = 0;
let lastRawTx = '';
let scanLogServed = false;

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
    const params = body.params ?? [];
    let result = null;
    let error;
    switch (body.method) {
      case 'eth_chainId':
        result = '0xa4b1'; // 42161
        break;
      case 'eth_blockNumber':
        result = '0x3e8'; // 1000
        break;
      case 'eth_getBalance':
        result = `0x${(10n ** 18n).toString(16)}`;
        break;
      case 'eth_call': {
        const call = params[0] ?? {};
        const token = String(call.to ?? '').toLowerCase();
        const data = String(call.data ?? '').toLowerCase();
        if (data.startsWith('0x70a08231')) {
          if (token === USDT_TOKEN) result = padWord(usdtBalance);
          else if (token === USDC_TOKEN) result = padWord(usdcBalance);
          else result = padWord(0);
        } else {
          result = padWord(0);
        }
        break;
      }
      case 'eth_getLogs': {
        const filter = params[0] ?? {};
        const address = String(filter.address ?? '').toLowerCase();
        if (address === USDT_TOKEN && !scanLogServed) {
          scanLogServed = true;
          result = [
            {
              address: USDT_TOKEN,
              topics: [
                TRANSFER_TOPIC,
                padAddress('0x4444444444444444444444444444444444444444'),
                padAddress(custodyAddress),
              ],
              data: padWord(10_000_000n),
              blockNumber: '0x3dd', // 989 -> 12 confirmations avec latest 1000
              transactionHash: SCAN_TX,
              logIndex: '0x5',
            },
          ];
        } else {
          result = [];
        }
        break;
      }
      case 'eth_getTransactionByHash': {
        const hash = String(params[0] ?? '').toLowerCase();
        if (hash === DEP_TX) {
          result = { hash: DEP_TX, from: '0x3333333333333333333333333333333333333333', to: USDT_TOKEN, value: '0x0' };
        } else if (withdrawTxHash && hash === withdrawTxHash) {
          result = { hash: withdrawTxHash, from: custodyAddress, to: USDT_TOKEN, value: '0x0' };
        } else {
          result = null;
        }
        break;
      }
      case 'eth_getTransactionReceipt': {
        const hash = String(params[0] ?? '').toLowerCase();
        if (hash === DEP_TX) {
          result = {
            status: '0x1',
            blockNumber: '0x3dd',
            logs: [
              {
                address: USDT_TOKEN,
                topics: [
                  TRANSFER_TOPIC,
                  padAddress('0x3333333333333333333333333333333333333333'),
                  padAddress(custodyAddress),
                ],
                data: padWord(7_000_000n),
              },
            ],
          };
        } else if (withdrawTxHash && hash === withdrawTxHash && withdrawMined) {
          result = {
            status: '0x1',
            blockNumber: '0x3dd',
            logs: [
              {
                address: USDT_TOKEN,
                topics: [TRANSFER_TOPIC, padAddress(custodyAddress), padAddress(EXCHANGE_ADDR)],
                data: padWord(5_000_000n),
              },
            ],
          };
        } else {
          result = null;
        }
        break;
      }
      case 'eth_estimateGas':
        result = '0x10000';
        break;
      case 'eth_getTransactionCount':
        result = '0x0';
        break;
      case 'eth_maxPriorityFeePerGas':
        result = '0x3b9aca00';
        break;
      case 'eth_getBlockByNumber':
        result = { baseFeePerGas: '0x3b9aca00' };
        break;
      case 'eth_sendRawTransaction': {
        lastRawTx = String(params[0] ?? '').toLowerCase();
        sentRawCount += 1;
        withdrawTxHash = `0x${toHex(keccak_256(hexToBytes(lastRawTx)))}`;
        result = withdrawTxHash;
        break;
      }
      default:
        error = { message: `méthode inconnue ${body.method}` };
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result, ...(error ? { error } : {}) }));
  });
});

async function registerVerified(label) {
  const email = `qa-custody-evm-${label}-${Date.now()}@example.com`;
  const reg = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email, password: PASSWORD, displayName: `QA Custody EVM ${label}`, language: 'fr' },
  });
  if (reg.status !== 201 || !reg.json?.token) throw new Error(`inscription impossible: HTTP ${reg.status} ${reg.text.slice(0, 120)}`);
  const token = reg.json.token;
  const verify = await req('/api/v1/auth/verify-email', {
    token,
    method: 'POST',
    body: { code: reg.json?.verificationDelivery?.previewCode },
  });
  if (verify.status !== 200) throw new Error(`vérification impossible: HTTP ${verify.status}`);
  return { token, email };
}

async function main() {
  await new Promise((resolve) => rpcServer.listen(RPC_PORT, '127.0.0.1', resolve));

  const { token } = await registerVerified('a');

  const wallets0 = await req('/api/v1/wallets', { token });
  check(
    'catalogue : wallet en garde EVM annoncé activé',
    wallets0.status === 200 &&
      wallets0.json?.custodyEvmEnabled === true &&
      String(wallets0.json?.custodyEvmDisclaimer ?? '').includes('EVM'),
    `HTTP ${wallets0.status}`
  );

  // 1. Ouverture du wallet en garde EVM.
  const open = await req('/api/v1/custody/wallet', {
    token,
    method: 'POST',
    body: { network: 'Arbitrum One', label: 'Garde EVM QA' },
  });
  const wallet = open.json?.wallet;
  custodyAddress = wallet?.address ?? '';
  check(
    'wallet en garde EVM créé (adresse 0x, mode EVM)',
    open.status === 201 &&
      open.json?.created === true &&
      open.json?.mode === 'evm' &&
      wallet?.connectorType === 'CUSTODY' &&
      wallet?.custodyMode === 'EVM' &&
      /^0x[0-9a-f]{40}$/.test(custodyAddress) &&
      open.json?.depositAddress === custodyAddress &&
      wallet?.chainId === 42161 &&
      wallet?.balanceUsdt === 0,
    `HTTP ${open.status} ${open.text.slice(0, 160)}`
  );
  check(
    'aucune clé privée ni enveloppe renvoyée au client',
    !open.text.includes('encryptedPrivateKey') &&
      !open.text.toLowerCase().includes('privatekey') &&
      !open.text.includes('custodyKeys'),
    open.text.slice(0, 160)
  );
  const openAgain = await req('/api/v1/custody/wallet', { token, method: 'POST', body: { network: 'Arbitrum One' } });
  check(
    'réouverture idempotente : même wallet et même adresse',
    openAgain.status === 200 &&
      openAgain.json?.created === false &&
      openAgain.json?.mode === 'evm' &&
      openAgain.json?.wallet?.id === wallet?.id &&
      openAgain.json?.wallet?.address === custodyAddress,
    `HTTP ${openAgain.status}`
  );
  const walletsList = await req('/api/v1/wallets', { token });
  check(
    'liste des wallets sans clé privée',
    walletsList.status === 200 &&
      !walletsList.text.includes('encryptedPrivateKey') &&
      !walletsList.text.includes('custodyKeys') &&
      walletsList.json?.wallets?.some((w) => w.id === wallet?.id && w.custodyMode === 'EVM')
  );

  // 2. Scan des dépôts ERC-20 (route interne) + solde on-chain.
  const scanNoSecret = await req('/api/v1/internal/custody/evm/scan-deposits', { method: 'POST' });
  check('scan interne refusé sans secret', scanNoSecret.status === 401, `HTTP ${scanNoSecret.status}`);
  const scan = await req('/api/v1/internal/custody/evm/scan-deposits', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check(
    'scan interne : dépôt ERC-20 de 10 USDT crédité une fois',
    scan.status === 200 &&
      scan.json?.processed === 1 &&
      scan.json?.credited === 1 &&
      scan.json?.results?.[0]?.deposits?.[0]?.txHash === SCAN_TX &&
      scan.json?.results?.[0]?.balance?.totalUsdt === 10,
    `HTTP ${scan.status} ${scan.text.slice(0, 220)}`
  );
  const portfolioAfterScan = await req('/api/v1/portfolio/summary', { token });
  const scanLedger = portfolioAfterScan.json?.ledger?.filter((l) => l.idempotencyKey === `custody-evm-deposit:${SCAN_TX}:5:USDT`) ?? [];
  check(
    'écriture ledger de dépôt EVM idempotente et capital mis à jour',
    scanLedger.length === 1 &&
      scanLedger[0].type === 'DEPOSIT' &&
      scanLedger[0].netAmount === 10 &&
      scanLedger[0].proofOrHash === SCAN_TX &&
      portfolioAfterScan.json?.summary?.walletCapitalUsdt === 10,
    `ledger=${scanLedger.length} capital=${portfolioAfterScan.json?.summary?.walletCapitalUsdt}`
  );
  check(
    'wallet : solde lu on-chain et source ONCHAIN_VERIFIED',
    walletsList.status === 200 &&
      (await req('/api/v1/wallets', { token })).json?.wallets?.find((w) => w.id === wallet.id)?.balanceSource === 'ONCHAIN_VERIFIED'
  );
  const scanAgain = await req('/api/v1/internal/custody/evm/scan-deposits', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  const ledgerAfterScanAgain = (await req('/api/v1/portfolio/summary', { token })).json?.ledger?.filter(
    (l) => l.type === 'DEPOSIT' && l.proofOrHash === SCAN_TX
  );
  check(
    'second scan : aucun double crédit',
    scanAgain.status === 200 && scanAgain.json?.credited === 0 && ledgerAfterScanAgain?.length === 1,
    `credited=${scanAgain.json?.credited} ledger=${ledgerAfterScanAgain?.length}`
  );

  // 3. Synchronisation utilisateur : USDT + USDC lus on-chain.
  usdtBalance = 25_000_000n;
  usdcBalance = 5_000_000n;
  const sync = await req('/api/v1/custody/evm/sync', { token, method: 'POST' });
  check(
    'synchronisation utilisateur : solde on-chain USDT + USDC = 30',
    sync.status === 200 &&
      sync.json?.balance?.tokens?.USDT === '25' &&
      sync.json?.balance?.tokens?.USDC === '5' &&
      sync.json?.balance?.totalUsdt === 30 &&
      sync.json?.wallet?.balanceUsdt === 30 &&
      sync.json?.wallet?.balanceSource === 'ONCHAIN_VERIFIED',
    `HTTP ${sync.status} ${sync.text.slice(0, 200)}`
  );

  // 4. Dépôt déclaré manuellement avec hash réel vérifié on-chain.
  const depIntent = await req('/api/v1/transfers/deposit-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', grossAmount: 7 },
  });
  const depTrf = depIntent.json?.transfer;
  check(
    'dépôt EVM : intention réelle (pas ledgerOnly, frais 0, mode EVM)',
    depIntent.status === 201 &&
      depTrf?.ledgerOnly !== true &&
      depTrf?.custodyMode === 'EVM' &&
      depTrf?.state === 'AWAITING_SIGNATURE' &&
      depTrf?.estimatedFee === 0 &&
      depTrf?.netAmount === 7 &&
      depTrf?.verificationProvider === 'CUSTODY_EVM',
    `HTTP ${depIntent.status} ${depIntent.text.slice(0, 200)}`
  );
  const depSubmit = await req(`/api/v1/transfers/${depTrf.id}/submit`, {
    token,
    method: 'POST',
    body: { txHash: DEP_TX },
  });
  check(
    'dépôt EVM : hash réel accepté et mis en attente',
    depSubmit.status === 200 &&
      depSubmit.json?.transfer?.state === 'PENDING' &&
      depSubmit.json?.transfer?.txHash === DEP_TX,
    `HTTP ${depSubmit.status} ${depSubmit.text.slice(0, 160)}`
  );
  usdtBalance = 32_000_000n; // le dépôt de 7 USDT est maintenant dans le solde on-chain simulé
  const depConfirm = await req(`/api/v1/transfers/${depTrf.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'CONFIRMED' },
  });
  check(
    'dépôt EVM : vérification on-chain (12 confirmations) et crédit',
    depConfirm.status === 200 &&
      depConfirm.json?.transfer?.state === 'CONFIRMED' &&
      depConfirm.json?.transfer?.verificationStatus === 'VERIFIED' &&
      depConfirm.json?.transfer?.confirmations === 12 &&
      depConfirm.json?.transfer?.receivedAmount === 7,
    `HTTP ${depConfirm.status} ${depConfirm.text.slice(0, 220)}`
  );
  const portfoliosAfterDeposit = await req('/api/v1/portfolio/summary', { token });
  check(
    'dépôt EVM : ledger idempotent et solde on-chain 37 (32 USDT + 5 USDC)',
    portfoliosAfterDeposit.json?.ledger?.filter((l) => l.idempotencyKey === `trf-confirmed:${depTrf.id}`)?.length === 1 &&
      portfoliosAfterDeposit.json?.summary?.walletCapitalUsdt === 37,
    `capital=${portfoliosAfterDeposit.json?.summary?.walletCapitalUsdt}`
  );

  // 5. Virement vers l'exchange : allowlist, signature opérateur, diffusion, confirmations.
  const addAllow = await req(`/api/v1/wallets/${wallet.id}/allowlist`, {
    token,
    method: 'POST',
    body: { address: EXCHANGE_ADDR, network: 'Arbitrum One', label: 'Dépôt exchange QA' },
  });
  check('adresse exchange ajoutée à l’allowlist', addAllow.status === 200, `HTTP ${addAllow.status}`);
  const wdIntent = await req('/api/v1/transfers/withdraw-intents', {
    token,
    method: 'POST',
    body: { walletId: wallet.id, asset: 'USDT', network: 'Arbitrum One', toAddress: EXCHANGE_ADDR, grossAmount: 5 },
  });
  const wdTrf = wdIntent.json?.transfer;
  check(
    'virement EVM : intention réelle en attente de signature opérateur',
    wdIntent.status === 201 &&
      wdTrf?.ledgerOnly !== true &&
      wdTrf?.custodyMode === 'EVM' &&
      wdTrf?.state === 'AWAITING_SIGNATURE' &&
      wdTrf?.estimatedFee === 0 &&
      wdTrf?.verificationProvider === 'CUSTODY_EVM',
    `HTTP ${wdIntent.status} ${wdIntent.text.slice(0, 200)}`
  );
  const wdSubmit = await req(`/api/v1/transfers/${wdTrf.id}/submit`, { token, method: 'POST', body: {} });
  check(
    'virement EVM : l’utilisateur ne fournit pas de hash',
    wdSubmit.status === 409 && wdSubmit.json?.code === 'CUSTODY_EVM_OPERATOR_BROADCAST_REQUIRED',
    `HTTP ${wdSubmit.status}`
  );
  const wdEarlyConfirm = await req(`/api/v1/transfers/${wdTrf.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'CONFIRMED' },
  });
  check(
    'virement EVM : confirmation refusée avant diffusion',
    wdEarlyConfirm.status === 409 && wdEarlyConfirm.json?.code === 'CUSTODY_EVM_AWAITING_BROADCAST',
    `HTTP ${wdEarlyConfirm.status}`
  );
  const listEvm = await req('/api/v1/internal/custody/transfers', { headers: { 'x-scan-secret': SCAN_SECRET } });
  check(
    'liste interne : virement EVM visible',
    listEvm.status === 200 &&
      listEvm.json?.transfers?.some((t) => t.id === wdTrf.id && t.custodyMode === 'EVM' && t.ledgerOnly === false),
    `HTTP ${listEvm.status}`
  );
  const confirmNoSecret = await req(`/api/v1/internal/custody/transfers/${wdTrf.id}/confirm`, { method: 'POST' });
  check('confirmation opérateur EVM refusée sans secret', confirmNoSecret.status === 401, `HTTP ${confirmNoSecret.status}`);
  const broadcast = await req(`/api/v1/internal/custody/transfers/${wdTrf.id}/confirm`, {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check(
    'opérateur : transaction ERC-20 signée et diffusée (PENDING, pas encore débité)',
    broadcast.status === 200 &&
      broadcast.json?.transfer?.state === 'PENDING' &&
      /^0x[0-9a-f]{64}$/.test(broadcast.json?.transfer?.txHash ?? '') &&
      broadcast.json?.broadcast?.txHash === withdrawTxHash &&
      sentRawCount === 1 &&
      broadcast.json?.wallet?.balanceUsdt === 37,
    `HTTP ${broadcast.status} ${broadcast.text.slice(0, 220)}`
  );
  check(
    'transaction brute EIP-1559 correcte (type 2, ERC-20, destinataire)',
    lastRawTx.startsWith('0x02') &&
      lastRawTx.includes('a9059cbb') &&
      lastRawTx.includes('2222222222222222222222222222222222222222')
  );
  const broadcastAgain = await req(`/api/v1/internal/custody/transfers/${wdTrf.id}/confirm`, {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check(
    'seconde confirmation opérateur : idempotente, aucune nouvelle diffusion',
    broadcastAgain.status === 200 && broadcastAgain.json?.idempotent === true && sentRawCount === 1,
    `HTTP ${broadcastAgain.status} sent=${sentRawCount}`
  );
  const pendingConfirm = await req(`/api/v1/transfers/${wdTrf.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'CONFIRMED' },
  });
  check(
    'virement EVM non miné : confirmation en attente (202), solde inchangé',
    pendingConfirm.status === 202 &&
      pendingConfirm.json?.code === 'ONCHAIN_PENDING' &&
      (await req('/api/v1/wallets', { token })).json?.wallets?.find((w) => w.id === wallet.id)?.balanceUsdt === 37,
    `HTTP ${pendingConfirm.status}`
  );
  withdrawMined = true;
  usdtBalance = 27_000_000n; // 5 USDT retirés on-chain
  const wdConfirm = await req(`/api/v1/transfers/${wdTrf.id}/confirm`, {
    token,
    method: 'POST',
    body: { outcome: 'CONFIRMED' },
  });
  check(
    'virement EVM miné : vérification on-chain (12 confirmations) et débit',
    wdConfirm.status === 200 &&
      wdConfirm.json?.transfer?.state === 'CONFIRMED' &&
      wdConfirm.json?.transfer?.verificationStatus === 'VERIFIED' &&
      wdConfirm.json?.transfer?.confirmations === 12 &&
      wdConfirm.json?.transfer?.receivedAmount === 5,
    `HTTP ${wdConfirm.status} ${wdConfirm.text.slice(0, 220)}`
  );
  const portfoliosAfterWithdraw = await req('/api/v1/portfolio/summary', { token });
  const wdLedger = portfoliosAfterWithdraw.json?.ledger?.filter((l) => l.idempotencyKey === `trf-confirmed:${wdTrf.id}`) ?? [];
  check(
    'virement EVM : ledger WITHDRAWAL -5 et solde on-chain 32',
    wdLedger.length === 1 &&
      wdLedger[0].type === 'WITHDRAWAL' &&
      wdLedger[0].netAmount === -5 &&
      wdLedger[0].proofOrHash === withdrawTxHash &&
      portfoliosAfterWithdraw.json?.summary?.walletCapitalUsdt === 32,
    `ledger=${wdLedger.length} capital=${portfoliosAfterWithdraw.json?.summary?.walletCapitalUsdt}`
  );

  // 6. Garde-fous : export sans clé privée, suppression bloquée si fonds.
  const exported = await req('/api/v1/user/export.json', { token });
  check(
    'export RGPD sans clé privée ni enveloppe',
    exported.status === 200 &&
      !exported.text.includes('encryptedPrivateKey') &&
      !exported.text.includes('custodyKeys') &&
      !exported.text.toLowerCase().includes('privatekey'),
    `HTTP ${exported.status}`
  );
  const deleteWithFunds = await req('/api/v1/auth/delete-account', {
    token,
    method: 'POST',
    body: { password: PASSWORD, confirmationText: 'SUPPRIMER' },
  });
  check(
    'suppression du compte refusée tant que le wallet EVM contient des fonds',
    deleteWithFunds.status === 409 && deleteWithFunds.json?.code === 'CUSTODY_EVM_FUNDS_PRESENT',
    `HTTP ${deleteWithFunds.status} ${deleteWithFunds.text.slice(0, 140)}`
  );

  console.log(`\nPhase 17 garde EVM E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main()
  .catch((err) => {
    console.error('Erreur recette phase 17 :', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => {
    rpcServer.close();
  });
