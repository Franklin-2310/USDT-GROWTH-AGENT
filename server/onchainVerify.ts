import type { TransferDirection } from '../src/types/domain.ts';

/**
 * Vérification serveur des transactions blockchain réelles.
 *
 * Le serveur lit la transaction sur un nœud public (ou une URL configurée),
 * contrôle le destinataire, l'émetteur éventuel, le montant et le nombre de
 * confirmations. Une transaction non trouvée reste en attente. Une erreur
 * réseau rend la vérification indisponible : aucun crédit n'est appliqué.
 */

export interface OnChainVerifyInput {
  txHash: string;
  network: string;
  asset: string;
  direction: TransferDirection;
  toAddress: string;
  fromAddress?: string;
  grossAmount: number;
  expectedNetAmount: number;
  requiredConfirmations: number;
  memoTag?: string | null;
  memoRequired?: boolean;
}

export type OnChainVerifyStatus = 'VERIFIED' | 'PENDING' | 'FAILED' | 'UNAVAILABLE';

export interface OnChainVerifyResult {
  status: OnChainVerifyStatus;
  ok: boolean;
  confirmations: number;
  requiredConfirmations: number;
  receivedAmount: number | null;
  provider: string;
  detail: string;
}

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export const EVM_RPC_ENV: Record<string, string> = {
  'Arbitrum One': 'ONCHAIN_RPC_ARBITRUM_ONE',
  'Arbitrum Sepolia (Testnet)': 'ONCHAIN_RPC_ARBITRUM_SEPOLIA',
  'ERC20 (Ethereum)': 'ONCHAIN_RPC_ETHEREUM',
};

export const EVM_RPC_DEFAULT: Record<string, string> = {
  'Arbitrum One': 'https://arb1.arbitrum.io/rpc',
  'Arbitrum Sepolia (Testnet)': 'https://sepolia-rollup.arbitrum.io/rpc',
  'ERC20 (Ethereum)': 'https://ethereum-rpc.publicnode.com',
};

export const EVM_TOKENS: Record<string, Record<string, string>> = {
  'Arbitrum One': {
    USDT: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9',
    USDC: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
  },
  'ERC20 (Ethereum)': {
    USDT: '0xdac17f958d2ee523a2206206994597c13d831ec7',
    USDC: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  },
};

// Jeton optionnel sur le testnet Arbitrum Sepolia (adresse fournie par l'opérateur).
export function getEvmTokenAddress(network: string, asset: string): string | undefined {
  const known = EVM_TOKENS[network]?.[asset.toUpperCase()];
  if (known) return known;
  if (network === 'Arbitrum Sepolia (Testnet)' && asset.toUpperCase() === 'USDT') {
    const configured = process.env.CUSTODY_EVM_SEPOLIA_USDT_ADDRESS?.trim().toLowerCase();
    if (configured && /^0x[0-9a-f]{40}$/.test(configured)) return configured;
  }
  return undefined;
}

const SOL_MINTS: Record<string, string> = {
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
};

const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function fetchWithTimeout(input: string, init?: RequestInit, timeoutMs = 8_000): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

/** Décode une adresse Base58 (Tron ou Solana) en octets. */
function base58Decode(value: string): Uint8Array | null {
  if (!value) return null;
  let leadingZeros = 0;
  for (const ch of value) {
    if (ch === '1') leadingZeros += 1;
    else break;
  }
  const bytes: number[] = [];
  for (const ch of value) {
    const idx = BASE58_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    let carry = idx;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (let i = 0; i < leadingZeros; i++) bytes.push(0);
  bytes.reverse();
  // Retire le préfixe éventuel de longueur (Tron: 0x41 + 20 octets + 4 de contrôle)
  const out = new Uint8Array(bytes.length + leadingZeros * 0);
  out.set(bytes);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function tronAddressHex(address: string): string | null {
  const decoded = base58Decode(address.trim());
  if (!decoded || decoded.length < 21) return null;
  // Base58Check Tron : 25 octets (1 préfixe + 20 adresse + 4 contrôle).
  // Certaines variantes sans contrôle existent : on prend les 20 octets utiles.
  if (decoded.length >= 25) return toHex(decoded.slice(1, 21));
  if (decoded.length === 21) return toHex(decoded.slice(1));
  return null;
}

function amountMatches(received: number, grossAmount: number, expectedNetAmount: number): boolean {
  if (!Number.isFinite(received) || received <= 0) return false;
  const low = Math.min(grossAmount, expectedNetAmount);
  const high = Math.max(grossAmount, expectedNetAmount);
  const tolerance = Math.max(0.02, high * 0.1);
  return received >= Math.max(0, low - tolerance) && received <= high + tolerance;
}

function result(
  status: OnChainVerifyStatus,
  provider: string,
  detail: string,
  values: Partial<Pick<OnChainVerifyResult, 'confirmations' | 'receivedAmount' | 'requiredConfirmations'>> = {}
): OnChainVerifyResult {
  return {
    status,
    ok: status === 'VERIFIED',
    confirmations: values.confirmations ?? 0,
    requiredConfirmations: values.requiredConfirmations ?? 0,
    receivedAmount: values.receivedAmount ?? null,
    provider,
    detail,
  };
}

async function rpcJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function evmRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const payload = (await rpcJson(url, { jsonrpc: '2.0', id: 1, method, params })) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (payload.error) throw new Error(payload.error.message || 'Erreur RPC');
  return payload.result;
}

function hexToNumber(value: unknown): number {
  if (typeof value !== 'string') return 0;
  const parsed = Number.parseInt(value, 16);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function verifyEvm(input: OnChainVerifyInput): Promise<OnChainVerifyResult> {
  const provider = 'EVM JSON-RPC';
  const network = input.network;
  const asset = input.asset.toUpperCase();
  const txHash = input.txHash.trim();
  const required = input.requiredConfirmations;
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return result('FAILED', provider, 'Hash de transaction EVM invalide.', { requiredConfirmations: required });
  }
  const rpcUrl = (process.env[EVM_RPC_ENV[network]] || EVM_RPC_DEFAULT[network] || '').trim();
  if (!rpcUrl) {
    return result('UNAVAILABLE', provider, 'Aucun nœud RPC configuré pour ce réseau.', { requiredConfirmations: required });
  }
  let tx: { to?: string | null; from?: string; value?: string; hash?: string } | null;
  let receipt: {
    status?: string;
    blockNumber?: string;
    logs?: Array<{ address?: string; topics?: string[]; data?: string }>;
  } | null;
  let latestBlockHex: string;
  try {
    [tx, receipt, latestBlockHex] = (await Promise.all([
      evmRpc(rpcUrl, 'eth_getTransactionByHash', [txHash]),
      evmRpc(rpcUrl, 'eth_getTransactionReceipt', [txHash]),
      evmRpc(rpcUrl, 'eth_blockNumber', []),
    ])) as [
      { to?: string | null; from?: string; value?: string; hash?: string } | null,
      { status?: string; blockNumber?: string; logs?: Array<{ address?: string; topics?: string[]; data?: string }> } | null,
      string,
    ];
  } catch (error) {
    return result(
      'UNAVAILABLE',
      provider,
      `Nœud RPC indisponible : ${error instanceof Error ? error.message.slice(0, 140) : 'erreur inconnue'}.`,
      { requiredConfirmations: required }
    );
  }
  if (!tx || !receipt) {
    return result('PENDING', provider, 'Transaction introuvable ou pas encore minée.', { requiredConfirmations: required });
  }
  if (receipt.status !== '0x1') {
    return result('FAILED', provider, 'Transaction rejetée ou annulée sur la chaîne (statut 0x0).', {
      requiredConfirmations: required,
    });
  }
  if (typeof receipt.blockNumber !== 'string') {
    return result('PENDING', provider, 'Bloc de la transaction indisponible.', { requiredConfirmations: required });
  }

  const target = normalizeAddress(input.toAddress);
  const expectedFrom = input.fromAddress ? normalizeAddress(input.fromAddress) : null;
  if (expectedFrom && tx.from && normalizeAddress(tx.from) !== expectedFrom) {
    return result('FAILED', provider, 'Adresse émettrice différente du wallet attendu.', {
      requiredConfirmations: required,
    });
  }

  let receivedAmount: number | null = null;
  if (asset === 'ETH') {
    if (!tx.to || normalizeAddress(tx.to) !== target) {
      return result('FAILED', provider, 'Destinataire ETH différent de l’adresse prévue.', {
        requiredConfirmations: required,
      });
    }
    receivedAmount = Number(BigInt(tx.value && /^0x[0-9a-fA-F]+$/.test(tx.value) ? tx.value : '0x0')) / 1e18;
  } else {
    const tokenAddress = getEvmTokenAddress(network, asset);
    if (!tokenAddress) {
      return result('UNAVAILABLE', provider, `Contrat ${asset} non configuré pour ${network}.`, {
        requiredConfirmations: required,
      });
    }
    let total = BigInt(0);
    for (const log of receipt.logs ?? []) {
      if (!log.address || normalizeAddress(log.address) !== tokenAddress) continue;
      const topics = log.topics ?? [];
      if (topics.length < 3 || normalizeAddress(topics[0]) !== TRANSFER_TOPIC) continue;
      const toTopic = topics[2].toLowerCase();
      if (!toTopic.endsWith(target.replace(/^0x/, ''))) continue;
      const raw = log.data && /^0x[0-9a-fA-F]+$/.test(log.data) ? BigInt(log.data) : BigInt(0);
      total += raw;
    }
    receivedAmount = Number(total) / 1e6;
  }

  if (receivedAmount === null || !amountMatches(receivedAmount, input.grossAmount, input.expectedNetAmount)) {
    return result(
      'FAILED',
      provider,
      `Montant reçu incompatible : ${receivedAmount ?? 0} ${asset} pour un attendu entre ${input.expectedNetAmount} et ${input.grossAmount} ${asset}.`,
      { requiredConfirmations: required, receivedAmount }
    );
  }

  const confirmations = Math.max(0, hexToNumber(latestBlockHex) - hexToNumber(receipt.blockNumber) + 1);
  if (confirmations < required) {
    return result('PENDING', provider, `Transaction détectée, confirmations insuffisantes (${confirmations}/${required}).`, {
      confirmations,
      receivedAmount,
      requiredConfirmations: required,
    });
  }
  return result('VERIFIED', provider, `Transaction vérifiée sur la chaîne (${confirmations} confirmations).`, {
    confirmations,
    receivedAmount,
    requiredConfirmations: required,
  });
}

async function verifyXrp(input: OnChainVerifyInput): Promise<OnChainVerifyResult> {
  const provider = 'XRPL JSON-RPC';
  const required = input.requiredConfirmations;
  const txHash = input.txHash.trim().toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(txHash)) {
    return result('FAILED', provider, 'Hash de transaction XRP invalide.', { requiredConfirmations: required });
  }
  const rpcUrl = (process.env.ONCHAIN_RPC_XRP || 'https://s1.ripple.com:51234').trim();
  try {
    const txPayload = (await rpcJson(rpcUrl, {
      method: 'tx',
      params: [{ transaction: txHash, binary: false }],
    })) as {
      result?: {
        status?: string;
        validated?: boolean;
        Destination?: string;
        Amount?: string | { value?: string; currency?: string };
        DestinationTag?: number;
        ledger_index?: number;
        meta?: { TransactionResult?: string };
        error_message?: string;
      };
    };
    const tx = txPayload.result;
    if (!tx || tx.status !== 'success') {
      if (tx?.error_message) return result('PENDING', provider, 'Transaction XRP introuvable ou en attente.', { requiredConfirmations: required });
      return result('PENDING', provider, 'Transaction XRP introuvable ou en attente.', { requiredConfirmations: required });
    }
    if (tx.meta?.TransactionResult && tx.meta.TransactionResult !== 'tesSUCCESS') {
      return result('FAILED', provider, `Transaction XRP échouée (${tx.meta.TransactionResult}).`, {
        requiredConfirmations: required,
      });
    }
    if (!tx.validated || typeof tx.ledger_index !== 'number') {
      return result('PENDING', provider, 'Transaction XRP non encore validée.', { requiredConfirmations: required });
    }
    if (!tx.Destination || tx.Destination.trim() !== input.toAddress.trim()) {
      return result('FAILED', provider, 'Destinataire XRP différent de l’adresse prévue.', {
        requiredConfirmations: required,
      });
    }
    if (input.memoRequired && input.memoTag) {
      if (String(tx.DestinationTag ?? '') !== String(input.memoTag).trim()) {
        return result('FAILED', provider, 'Destination Tag XRP absent ou différent du memo attendu.', {
          requiredConfirmations: required,
        });
      }
    }
    if (typeof tx.Amount !== 'string') {
      return result('UNAVAILABLE', provider, 'Actif XRP émis (non natif) non pris en charge par la vérification.', {
        requiredConfirmations: required,
      });
    }
    const receivedAmount = Number(tx.Amount) / 1e6;
    if (!amountMatches(receivedAmount, input.grossAmount, input.expectedNetAmount)) {
      return result('FAILED', provider, `Montant XRP reçu incompatible (${receivedAmount} XRP).`, {
        requiredConfirmations: required,
        receivedAmount,
      });
    }
    const currentPayload = (await rpcJson(rpcUrl, { method: 'ledger_current', params: [{}] })) as {
      result?: { current_ledger_index?: number };
    };
    const current = currentPayload.result?.current_ledger_index ?? 0;
    const confirmations = Math.max(0, current - tx.ledger_index + 1);
    if (confirmations < required) {
      return result('PENDING', provider, `Confirmations XRP insuffisantes (${confirmations}/${required}).`, {
        confirmations,
        receivedAmount,
        requiredConfirmations: required,
      });
    }
    return result('VERIFIED', provider, `Transaction XRP vérifiée (${confirmations} confirmations).`, {
      confirmations,
      receivedAmount,
      requiredConfirmations: required,
    });
  } catch (error) {
    return result(
      'UNAVAILABLE',
      provider,
      `Nœud XRP indisponible : ${error instanceof Error ? error.message.slice(0, 140) : 'erreur inconnue'}.`,
      { requiredConfirmations: required }
    );
  }
}

async function verifyTron(input: OnChainVerifyInput): Promise<OnChainVerifyResult> {
  const provider = 'TronGrid';
  const required = input.requiredConfirmations;
  const txHash = input.txHash.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(txHash)) {
    return result('FAILED', provider, 'Hash de transaction Tron invalide.', { requiredConfirmations: required });
  }
  const base = (process.env.ONCHAIN_RPC_TRON || 'https://api.trongrid.io').replace(/\/+$/, '');
  try {
    const txResponse = await fetchWithTimeout(`${base}/v1/transactions/${txHash}`);
    if (txResponse.status === 404) {
      return result('PENDING', provider, 'Transaction Tron introuvable ou en attente.', { requiredConfirmations: required });
    }
    if (!txResponse.ok) throw new Error(`HTTP ${txResponse.status}`);
    const body = (await txResponse.json()) as {
      data?: Array<{
        blockNumber?: number;
        ret?: Array<{ contractRet?: string }>;
        raw_data?: {
          contract?: Array<{
            type?: string;
            parameter?: { value?: { amount?: number; to_address?: string; contract_address?: string; data?: string } };
          }>;
        };
      }>;
    };
    const tx = body.data?.[0];
    if (!tx) return result('PENDING', provider, 'Transaction Tron introuvable ou en attente.', { requiredConfirmations: required });
    if (tx.ret?.[0]?.contractRet && tx.ret[0].contractRet !== 'SUCCESS') {
      return result('FAILED', provider, `Transaction Tron échouée (${tx.ret[0].contractRet}).`, {
        requiredConfirmations: required,
      });
    }
    const contract = tx.raw_data?.contract?.[0];
    const value = contract?.parameter?.value;
    if (!contract || !value) {
      return result('FAILED', provider, 'Contrat Tron illisible.', { requiredConfirmations: required });
    }
    const targetHex = tronAddressHex(input.toAddress);
    if (!targetHex) {
      return result('FAILED', provider, 'Adresse Tron invalide.', { requiredConfirmations: required });
    }
    const asset = input.asset.toUpperCase();
    let receivedAmount: number | null = null;
    if (contract.type === 'TransferContract' && asset === 'TRX') {
      const to = (value.to_address ?? '').toLowerCase();
      if (!to.endsWith(targetHex)) {
        return result('FAILED', provider, 'Destinataire TRX différent de l’adresse prévue.', {
          requiredConfirmations: required,
        });
      }
      receivedAmount = Number(value.amount ?? 0) / 1e6;
    } else if (contract.type === 'TriggerSmartContract' && ['USDT', 'USDC'].includes(asset)) {
      const usdtHex = tronAddressHex(TRON_USDT);
      const contractAddress = (value.contract_address ?? '').toLowerCase();
      if (asset === 'USDC' || !usdtHex || !contractAddress.endsWith(usdtHex)) {
        return result('UNAVAILABLE', provider, `Contrat ${asset} Tron non configuré pour la vérification.`, {
          requiredConfirmations: required,
        });
      }
      const data = (value.data ?? '').toLowerCase();
      if (!data.startsWith('a9059cbb') || data.length < 8 + 64 + 64) {
        return result('FAILED', provider, 'Appel TRC20 non reconnu (transfert attendu).', {
          requiredConfirmations: required,
        });
      }
      const toWord = data.slice(8, 72);
      const amountWord = data.slice(72, 136);
      if (!toWord.endsWith(targetHex)) {
        return result('FAILED', provider, 'Destinataire TRC20 différent de l’adresse prévue.', {
          requiredConfirmations: required,
        });
      }
      receivedAmount = Number(BigInt(`0x${amountWord}`)) / 1e6;
    } else {
      return result('UNAVAILABLE', provider, `Type de transaction Tron non pris en charge (${contract.type ?? 'inconnu'}).`, {
        requiredConfirmations: required,
      });
    }
    if (receivedAmount === null || !amountMatches(receivedAmount, input.grossAmount, input.expectedNetAmount)) {
      return result('FAILED', provider, `Montant Tron reçu incompatible (${receivedAmount ?? 0} ${asset}).`, {
        requiredConfirmations: required,
        receivedAmount,
      });
    }
    let blockNumber = typeof tx.blockNumber === 'number' ? tx.blockNumber : null;
    if (blockNumber === null) {
      try {
        const solid = await rpcJson(`${base}/walletsolidity/gettransactionbyid`, { value: txHash });
        const candidate = (solid as { blockNumber?: number }).blockNumber;
        if (typeof candidate === 'number') blockNumber = candidate;
      } catch {
        // best effort
      }
    }
    if (blockNumber === null) {
      return result('PENDING', provider, 'Transaction Tron détectée, numéro de bloc indisponible.', {
        receivedAmount,
        requiredConfirmations: required,
      });
    }
    const nowBlock = (await rpcJson(`${base}/wallet/getnowblock`, {})) as {
      block_header?: { raw_data?: { number?: number } };
    };
    const current = nowBlock.block_header?.raw_data?.number ?? 0;
    const confirmations = Math.max(0, current - blockNumber + 1);
    if (confirmations < required) {
      return result('PENDING', provider, `Confirmations Tron insuffisantes (${confirmations}/${required}).`, {
        confirmations,
        receivedAmount,
        requiredConfirmations: required,
      });
    }
    return result('VERIFIED', provider, `Transaction Tron vérifiée (${confirmations} confirmations).`, {
      confirmations,
      receivedAmount,
      requiredConfirmations: required,
    });
  } catch (error) {
    return result(
      'UNAVAILABLE',
      provider,
      `Nœud Tron indisponible : ${error instanceof Error ? error.message.slice(0, 140) : 'erreur inconnue'}.`,
      { requiredConfirmations: required }
    );
  }
}

async function solanaRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const payload = (await rpcJson(url, { jsonrpc: '2.0', id: 1, method, params })) as {
    result?: unknown;
    error?: { message?: string };
  };
  if (payload.error) throw new Error(payload.error.message || 'Erreur RPC Solana');
  return payload.result;
}

async function verifySolana(input: OnChainVerifyInput): Promise<OnChainVerifyResult> {
  const provider = 'Solana JSON-RPC';
  const required = input.requiredConfirmations;
  const txHash = input.txHash.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(txHash)) {
    return result('FAILED', provider, 'Signature de transaction Solana invalide.', { requiredConfirmations: required });
  }
  const rpcUrl = (process.env.ONCHAIN_RPC_SOLANA || 'https://api.mainnet-beta.solana.com').trim();
  try {
    const tx = (await solanaRpc(rpcUrl, 'getTransaction', [
      txHash,
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 },
    ])) as {
      slot?: number;
      meta?: { err?: unknown };
      transaction?: {
        message?: {
          instructions?: Array<{ program?: string; parsed?: { type?: string; info?: Record<string, unknown> } }>;
        };
      };
    } | null;
    if (!tx) {
      return result('PENDING', provider, 'Transaction Solana introuvable ou en attente.', { requiredConfirmations: required });
    }
    if (tx.meta?.err) {
      return result('FAILED', provider, 'Transaction Solana échouée sur la chaîne.', { requiredConfirmations: required });
    }
    if (typeof tx.slot !== 'number') {
      return result('PENDING', provider, 'Slot de la transaction indisponible.', { requiredConfirmations: required });
    }
    const asset = input.asset.toUpperCase();
    const target = input.toAddress.trim();
    const instructions = tx.transaction?.message?.instructions ?? [];
    let receivedAmount: number | null = null;
    const destinations: Array<{ account: string; amount: number }> = [];

    for (const ix of instructions) {
      const type = ix.parsed?.type;
      const info = ix.parsed?.info ?? {};
      if (ix.program === 'system' && type === 'transfer' && asset === 'SOL') {
        if (String(info.destination ?? '') === target) {
          receivedAmount = Number(info.lamports ?? 0) / 1e9;
        }
      } else if (ix.program === 'spl-token' && (type === 'transfer' || type === 'transferChecked')) {
        const destination = String(info.destination ?? '');
        const amount =
          type === 'transferChecked'
            ? Number((info.tokenAmount as { uiAmountString?: string } | undefined)?.uiAmountString ?? 0)
            : Number(info.amount ?? 0) / 1e6;
        const mint = String(info.mint ?? '');
        if (mint && SOL_MINTS[asset] && mint !== SOL_MINTS[asset]) continue;
        if (destination) destinations.push({ account: destination, amount });
      }
    }

    if (asset !== 'SOL' && destinations.length > 0) {
      for (const entry of destinations) {
        try {
          const account = (await solanaRpc(rpcUrl, 'getAccountInfo', [
            entry.account,
            { encoding: 'jsonParsed', commitment: 'confirmed' },
          ])) as { value?: { data?: { parsed?: { info?: { owner?: string; mint?: string } } } } } | null;
          const owner = account?.value?.data?.parsed?.info?.owner;
          const mint = account?.value?.data?.parsed?.info?.mint;
          if (owner !== target) continue;
          if (SOL_MINTS[asset] && mint && mint !== SOL_MINTS[asset]) continue;
          receivedAmount = entry.amount;
        } catch {
          // compte introuvable : on continue
        }
      }
    }

    if (receivedAmount === null || !amountMatches(receivedAmount, input.grossAmount, input.expectedNetAmount)) {
      return result('FAILED', provider, `Montant Solana reçu incompatible ou destinataire différent (${receivedAmount ?? 0} ${asset}).`, {
        requiredConfirmations: required,
        receivedAmount,
      });
    }
    const currentSlot = (await solanaRpc(rpcUrl, 'getSlot', [{ commitment: 'confirmed' }])) as number;
    const confirmations = Math.max(0, Number(currentSlot) - tx.slot + 1);
    if (confirmations < required) {
      return result('PENDING', provider, `Confirmations Solana insuffisantes (${confirmations}/${required}).`, {
        confirmations,
        receivedAmount,
        requiredConfirmations: required,
      });
    }
    return result('VERIFIED', provider, `Transaction Solana vérifiée (${confirmations} confirmations).`, {
      confirmations,
      receivedAmount,
      requiredConfirmations: required,
    });
  } catch (error) {
    return result(
      'UNAVAILABLE',
      provider,
      `Nœud Solana indisponible : ${error instanceof Error ? error.message.slice(0, 140) : 'erreur inconnue'}.`,
      { requiredConfirmations: required }
    );
  }
}

export async function verifyOnChainTransfer(input: OnChainVerifyInput): Promise<OnChainVerifyResult> {
  if (input.network === 'XRP Ledger') return verifyXrp(input);
  if (input.network === 'TRC20 (Tron)') return verifyTron(input);
  if (input.network === 'Solana') return verifySolana(input);
  if (EVM_RPC_DEFAULT[input.network]) return verifyEvm(input);
  return result('UNAVAILABLE', 'UNKNOWN', `Vérification on-chain indisponible pour le réseau ${input.network}.`, {
    requiredConfirmations: input.requiredConfirmations,
  });
}
