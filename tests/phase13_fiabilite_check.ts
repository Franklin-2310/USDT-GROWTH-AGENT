import {
  applyFeeParamUpdate,
  ensureNetworkFeeParams,
  getNetworkFeeParam,
  validateFeeParamUpdate,
} from '../server/networkParams.ts';
import { verifyOnChainTransfer } from '../server/onchainVerify.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('--- 1. Frais réseau versionnés ---');
ensureNetworkFeeParams();
const defaultFee = getNetworkFeeParam('Arbitrum One', 'USDT');
check('frais par défaut présents', defaultFee.estimatedFeeUsdt === 0.08 && defaultFee.isFallback === true);
check('version et source par défaut renseignées', defaultFee.version.length > 0 && defaultFee.source.includes('Barème'));
const badNetwork = validateFeeParamUpdate({ network: 'Inconnu', asset: 'USDT', estimatedFeeUsdt: 1, source: 'Test', version: 'v2' });
check('réseau inconnu refusé', !badNetwork.ok);
const badAsset = validateFeeParamUpdate({ network: 'Arbitrum One', asset: 'DOGE', estimatedFeeUsdt: 1, source: 'Test', version: 'v2' });
check('actif incompatible refusé', !badAsset.ok);
const badFee = validateFeeParamUpdate({ network: 'Arbitrum One', asset: 'USDT', estimatedFeeUsdt: -1, source: 'Test', version: 'v2' });
check('frais négatif refusé', !badFee.ok);
const badUrl = validateFeeParamUpdate({ network: 'Arbitrum One', asset: 'USDT', estimatedFeeUsdt: 0.05, source: 'Test', sourceUrl: 'http://insecure', version: 'v2' });
check('URL non https refusée', !badUrl.ok);
const goodUpdate = validateFeeParamUpdate({
  network: 'Arbitrum One',
  asset: 'USDT',
  estimatedFeeUsdt: 0.05,
  source: 'Flux partenaire test',
  sourceUrl: 'https://example.com/fees',
  version: '2026-12-20.2',
});
check('mise à jour valide acceptée', goodUpdate.ok);
if (goodUpdate.ok) {
  const updated = applyFeeParamUpdate(goodUpdate.value);
  const reread = getNetworkFeeParam('Arbitrum One', 'USDT');
  check(
    'nouvelle version relue',
    updated.version === '2026-12-20.2' && reread.estimatedFeeUsdt === 0.05 && reread.isFallback === false && reread.source === 'Flux partenaire test'
  );
}

console.log('--- 2. Vérification on-chain (RPC simulé) ---');
const originalFetch = globalThis.fetch;
process.env.ONCHAIN_RPC_ARBITRUM_ONE = 'http://mock-evm.local';
process.env.ONCHAIN_RPC_XRP = 'http://mock-xrp.local';
process.env.ONCHAIN_RPC_SOLANA = 'http://mock-solana.local';

type MockResponse = unknown;
let evmResponses: Record<string, MockResponse> = {};
let xrpResponses: Record<string, MockResponse> = {};
let solanaResponses: Record<string, MockResponse> = {};
let failNetwork = false;

globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (failNetwork) throw new Error('network down');
  const target = String(url);
  const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string }) : {};
  const method = body.method ?? '';
  let payload: MockResponse;
  if (target.includes('mock-evm')) {
    if (!(method in evmResponses)) throw new Error(`méthode EVM non simulée: ${method}`);
    payload = { jsonrpc: '2.0', id: 1, result: evmResponses[method] };
  } else if (target.includes('mock-xrp')) {
    if (!(method in xrpResponses)) throw new Error(`méthode XRP non simulée: ${method}`);
    payload = { result: xrpResponses[method] };
  } else if (target.includes('mock-solana')) {
    if (!(method in solanaResponses)) throw new Error(`méthode Solana non simulée: ${method}`);
    payload = { jsonrpc: '2.0', id: 1, result: solanaResponses[method] };
  } else {
    throw new Error(`URL non simulée: ${target}`);
  }
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const wallet = '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209';
const txHash = `0x${'a'.repeat(64)}`;
const oneEth = `0x${(10n ** 18n).toString(16)}`;

function resetEvm() {
  evmResponses = {
    eth_getTransactionByHash: {
      hash: txHash,
      from: '0x1111111111111111111111111111111111111111',
      to: wallet,
      value: oneEth,
    },
    eth_getTransactionReceipt: { status: '0x1', blockNumber: '0x10', logs: [] },
    eth_blockNumber: '0x20',
  };
}

const baseInput = {
  txHash,
  network: 'Arbitrum One',
  asset: 'ETH',
  direction: 'DEPOSIT_TO_WALLET' as const,
  toAddress: wallet,
  grossAmount: 1,
  expectedNetAmount: 0.92,
  requiredConfirmations: 12,
};

resetEvm();
let res = await verifyOnChainTransfer(baseInput);
check('dépôt ETH vérifié avec confirmations suffisantes', res.status === 'VERIFIED' && res.ok && res.confirmations === 17 && res.receivedAmount === 1, JSON.stringify(res));

evmResponses.eth_blockNumber = '0x11';
res = await verifyOnChainTransfer(baseInput);
check('confirmations insuffisantes -> PENDING', res.status === 'PENDING' && !res.ok && res.confirmations === 2, JSON.stringify(res));

resetEvm();
res = await verifyOnChainTransfer({ ...baseInput, toAddress: '0x2222222222222222222222222222222222222222' });
check('destinataire différent -> FAILED', res.status === 'FAILED', JSON.stringify(res));

resetEvm();
res = await verifyOnChainTransfer({ ...baseInput, expectedNetAmount: 0.5, grossAmount: 0.5 });
check('montant incompatible -> FAILED', res.status === 'FAILED', JSON.stringify(res));

resetEvm();
evmResponses.eth_getTransactionByHash = { ...(evmResponses.eth_getTransactionByHash as object), value: `0x${(5n * 10n ** 17n).toString(16)}` };
res = await verifyOnChainTransfer({ ...baseInput, grossAmount: 0.5, expectedNetAmount: 0.42 });
check('montant dans la tolérance accepté', res.status === 'VERIFIED', JSON.stringify(res));

resetEvm();
evmResponses.eth_getTransactionReceipt = { status: '0x0', blockNumber: '0x10', logs: [] };
res = await verifyOnChainTransfer(baseInput);
check('transaction annulée (status 0x0) -> FAILED', res.status === 'FAILED', JSON.stringify(res));

// USDT ERC20 sur Arbitrum
const usdtContract = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9';
const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const toTopic = `0x${'0'.repeat(24)}${wallet.slice(2).toLowerCase()}`;
resetEvm();
evmResponses.eth_getTransactionByHash = {
  hash: txHash,
  from: '0x1111111111111111111111111111111111111111',
  to: usdtContract,
  value: '0x0',
};
evmResponses.eth_getTransactionReceipt = {
  status: '0x1',
  blockNumber: '0x10',
  logs: [
    {
      address: usdtContract,
      topics: [transferTopic, `0x${'0'.repeat(24)}${'1'.repeat(40)}`, toTopic],
      data: `0x${(15_000_000n).toString(16).padStart(64, '0')}`,
    },
  ],
};
res = await verifyOnChainTransfer({ ...baseInput, asset: 'USDT', grossAmount: 15, expectedNetAmount: 14.92 });
check('dépôt USDT ERC20 vérifié par logs', res.status === 'VERIFIED' && res.receivedAmount === 15, JSON.stringify(res));

resetEvm();
failNetwork = true;
res = await verifyOnChainTransfer(baseInput);
check('RPC indisponible -> UNAVAILABLE (aucun crédit)', res.status === 'UNAVAILABLE' && !res.ok, JSON.stringify(res));
failNetwork = false;

res = await verifyOnChainTransfer({ ...baseInput, txHash: '0x1234' });
check('hash EVM invalide -> FAILED', res.status === 'FAILED', JSON.stringify(res));

// XRP
const xrpHash = 'A'.repeat(64);
xrpResponses = {
  tx: {
    status: 'success',
    validated: true,
    Destination: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
    Amount: '15000000',
    DestinationTag: 12345,
    ledger_index: 100,
    meta: { TransactionResult: 'tesSUCCESS' },
  },
  ledger_current: { current_ledger_index: 105 },
};
res = await verifyOnChainTransfer({
  txHash: xrpHash,
  network: 'XRP Ledger',
  asset: 'XRP',
  direction: 'WITHDRAW_TO_EXCHANGE',
  toAddress: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
  grossAmount: 15,
  expectedNetAmount: 15,
  requiredConfirmations: 1,
  memoTag: '12345',
  memoRequired: true,
});
check('retrait XRP vérifié avec Destination Tag', res.status === 'VERIFIED' && res.receivedAmount === 15, JSON.stringify(res));

res = await verifyOnChainTransfer({
  txHash: xrpHash,
  network: 'XRP Ledger',
  asset: 'XRP',
  direction: 'WITHDRAW_TO_EXCHANGE',
  toAddress: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
  grossAmount: 15,
  expectedNetAmount: 15,
  requiredConfirmations: 1,
  memoTag: '99999',
  memoRequired: true,
});
check('Destination Tag différent -> FAILED', res.status === 'FAILED', JSON.stringify(res));

// Solana (transfert SOL natif)
const solHash = '5'.repeat(88);
solanaResponses = {
  getTransaction: {
    slot: 1000,
    meta: { err: null },
    transaction: {
      message: {
        instructions: [
          {
            program: 'system',
            parsed: { type: 'transfer', info: { destination: wallet, lamports: 500_000_000 } },
          },
        ],
      },
    },
  },
  getSlot: 1035,
};
res = await verifyOnChainTransfer({
  txHash: solHash,
  network: 'Solana',
  asset: 'SOL',
  direction: 'DEPOSIT_TO_WALLET',
  toAddress: wallet,
  grossAmount: 0.5,
  expectedNetAmount: 0.48,
  requiredConfirmations: 32,
});
check('dépôt SOL vérifié', res.status === 'VERIFIED' && res.receivedAmount === 0.5, JSON.stringify(res));

globalThis.fetch = originalFetch;

console.log(`\nPhase 13 fiabilité (unitaire): ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
