import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { decryptSecretEnvelope, encryptSecretEnvelope, secretEnvelopeAad } from './crypto.ts';
import {
  EVM_RPC_DEFAULT,
  EVM_RPC_ENV,
  getEvmTokenAddress,
  TRANSFER_TOPIC,
} from './onchainVerify.ts';

/**
 * Wallet en garde étape 2 : clés privées EVM et mouvements on-chain.
 *
 * - La clé privée est un scalaire secp256k1 tiré par `crypto.randomBytes`.
 * - Elle est chiffrée avec l'enveloppe AES-256-GCM existante, avec une AAD
 *   liée au compte et au wallet (`custody:evm:<walletId>`).
 * - Elle n'est jamais renvoyée au client ni journalisée.
 * - Les transactions sont des EIP-1559 (type 2) signées localement, puis
 *   diffusées par un nœud JSON-RPC.
 */

export class CustodyEvmError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CustodyEvmError';
    this.code = code;
  }
}

export interface CustodyEvmToken {
  address: string;
  decimals: number;
}

export interface CustodyEvmNetwork {
  network: string;
  chainId: number;
  rpcEnv: string;
  rpcDefault: string;
  tokens: Record<string, CustodyEvmToken>;
}

const TOKEN_DECIMALS: Record<string, number> = { USDT: 6, USDC: 6 };

function buildTokenMap(network: string): Record<string, CustodyEvmToken> {
  const tokens: Record<string, CustodyEvmToken> = {};
  for (const asset of ['USDT', 'USDC']) {
    const address = getEvmTokenAddress(network, asset);
    if (address && TOKEN_DECIMALS[asset]) {
      tokens[asset] = { address: address.toLowerCase(), decimals: TOKEN_DECIMALS[asset] };
    }
  }
  return tokens;
}

/** Réseaux EVM acceptés par le wallet en garde (stablecoins ERC-20). */
export function getCustodyEvmNetwork(network: string): CustodyEvmNetwork | null {
  if (!EVM_RPC_DEFAULT[network] || !EVM_RPC_ENV[network]) return null;
  const chainId =
    network === 'Arbitrum One' ? 42161 : network === 'Arbitrum Sepolia (Testnet)' ? 421614 : network === 'ERC20 (Ethereum)' ? 1 : 0;
  if (!chainId) return null;
  const tokens = buildTokenMap(network);
  if (Object.keys(tokens).length === 0) return null;
  return {
    network,
    chainId,
    rpcEnv: EVM_RPC_ENV[network],
    rpcDefault: EVM_RPC_DEFAULT[network],
    tokens,
  };
}

export function getCustodyEvmToken(network: string, asset: string): CustodyEvmToken | null {
  const cfg = getCustodyEvmNetwork(network);
  if (!cfg) return null;
  return cfg.tokens[asset.toUpperCase()] ?? null;
}

export function getCustodyRpcUrl(network: string): string {
  const cfg = getCustodyEvmNetwork(network);
  if (!cfg) throw new CustodyEvmError('CUSTODY_EVM_NETWORK_UNSUPPORTED', `Réseau EVM non supporté : ${network}.`);
  const configured = process.env[cfg.rpcEnv]?.trim();
  return configured || cfg.rpcDefault;
}

// ── Utilitaires hexadécimaux ─────────────────────────────────

function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_HEX', 'Valeur hexadécimale invalide.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function bigintToMinimalBytes(value: bigint): Uint8Array {
  if (value < 0n) throw new CustodyEvmError('CUSTODY_EVM_INVALID_INTEGER', 'Entier négatif interdit.');
  if (value === 0n) return new Uint8Array();
  const hex = value.toString(16);
  return hexToBytes(hex.length % 2 === 0 ? hex : `0${hex}`);
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  const hex = bytesToHex(bytes);
  return hex ? BigInt(`0x${hex}`) : 0n;
}

export function normalizeEvmAddress(address: string): string {
  const clean = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean)) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_ADDRESS', 'Adresse EVM invalide.');
  }
  return clean;
}

function pad32(bytes: Uint8Array): Uint8Array {
  if (bytes.length > 32) throw new CustodyEvmError('CUSTODY_EVM_INVALID_WORD', 'Mot de 32 octets attendu.');
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

function padAddress(address: string): Uint8Array {
  return pad32(hexToBytes(normalizeEvmAddress(address)));
}

// ── RLP (Ethereum) ───────────────────────────────────────────

export type RlpItem = Uint8Array | RlpItem[];

function encodeLength(length: number, offset: number): Uint8Array {
  if (length <= 55) return Uint8Array.of(offset + length);
  const lenBytes = bigintToMinimalBytes(BigInt(length));
  return concatBytes([Uint8Array.of(offset + 55 + lenBytes.length), lenBytes]);
}

export function rlpEncode(item: RlpItem): Uint8Array {
  if (Array.isArray(item)) {
    const payload = concatBytes(item.map((child) => rlpEncode(child)));
    return concatBytes([encodeLength(payload.length, 0xc0), payload]);
  }
  if (item.length === 1 && item[0] < 0x80) return item;
  return concatBytes([encodeLength(item.length, 0x80), item]);
}

// ── Clés et adresses ─────────────────────────────────────────

export function isValidEvmPrivateKey(privateKeyHex: string): boolean {
  try {
    const bytes = hexToBytes(privateKeyHex);
    return bytes.length === 32 && secp256k1.utils.isValidSecretKey(bytes);
  } catch {
    return false;
  }
}

export function generateEvmPrivateKeyHex(): string {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const bytes = crypto.randomBytes(32);
    if (secp256k1.utils.isValidSecretKey(bytes)) return bytesToHex(bytes);
  }
  throw new CustodyEvmError('CUSTODY_EVM_KEYGEN_FAILED', 'Génération de clé EVM impossible.');
}

export function addressFromEvmPrivateKey(privateKeyHex: string): string {
  const bytes = hexToBytes(privateKeyHex);
  if (bytes.length !== 32 || !secp256k1.utils.isValidSecretKey(bytes)) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_KEY', 'Clé privée EVM invalide.');
  }
  const publicKey = secp256k1.getPublicKey(bytes, false);
  const hash = keccak_256(publicKey.slice(1));
  return `0x${bytesToHex(hash.slice(-20))}`;
}

export function custodyKeyAad(userId: string, walletId: string): string {
  return secretEnvelopeAad(userId, `custody:evm:${walletId}`);
}

/** Crée une clé, son adresse et l'enveloppe chiffrée prête à stocker. */
export function createCustodyEvmKey(
  userId: string,
  walletId: string
): { address: string; encryptedPrivateKey: string } {
  const privateKeyHex = generateEvmPrivateKeyHex();
  const address = addressFromEvmPrivateKey(privateKeyHex);
  const encryptedPrivateKey = encryptSecretEnvelope(privateKeyHex, custodyKeyAad(userId, walletId));
  return { address, encryptedPrivateKey };
}

export function decryptCustodyEvmKey(
  envelope: string,
  userId: string,
  walletId: string
): string | null {
  const privateKeyHex = decryptSecretEnvelope(envelope, custodyKeyAad(userId, walletId));
  if (!privateKeyHex) return null;
  return isValidEvmPrivateKey(privateKeyHex) ? privateKeyHex : null;
}

// ── ERC-20 et transactions EIP-1559 ──────────────────────────

export function encodeErc20Transfer(toAddress: string, amountUnits: bigint): string {
  if (amountUnits <= 0n) throw new CustodyEvmError('CUSTODY_EVM_INVALID_AMOUNT', 'Montant de transfert nul.');
  if (amountUnits >= 1n << 256n) throw new CustodyEvmError('CUSTODY_EVM_INVALID_AMOUNT', 'Montant hors limite.');
  const selector = hexToBytes('a9059cbb');
  const data = concatBytes([selector, padAddress(toAddress), pad32(bigintToMinimalBytes(amountUnits))]);
  return `0x${bytesToHex(data)}`;
}

export function tokenAmountToUnits(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_AMOUNT', 'Le montant doit être strictement positif.');
  }
  const fixed = amount.toFixed(decimals);
  const [whole, fraction = ''] = fixed.split('.');
  const digits = `${whole}${fraction.padEnd(decimals, '0')}`.replace(/^0+/, '') || '0';
  const units = BigInt(digits);
  if (units <= 0n) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_AMOUNT', 'Le montant est trop petit pour la précision du jeton.');
  }
  return units;
}

export function unitsToTokenAmount(units: bigint, decimals: number): number {
  return Number((Number(units) / 10 ** decimals).toFixed(6));
}

export interface Eip1559TxInput {
  chainId: number | bigint;
  nonce: number | bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: string;
  value?: bigint;
  data?: Uint8Array;
  accessList?: RlpItem[];
}

function eip1559Fields(tx: Eip1559TxInput): RlpItem[] {
  return [
    bigintToMinimalBytes(BigInt(tx.chainId)),
    bigintToMinimalBytes(BigInt(tx.nonce)),
    bigintToMinimalBytes(tx.maxPriorityFeePerGas),
    bigintToMinimalBytes(tx.maxFeePerGas),
    bigintToMinimalBytes(tx.gasLimit),
    hexToBytes(normalizeEvmAddress(tx.to)),
    bigintToMinimalBytes(tx.value ?? 0n),
    tx.data ?? new Uint8Array(),
    tx.accessList ?? [],
  ];
}

export function serializeEip1559Unsigned(tx: Eip1559TxInput): Uint8Array {
  return concatBytes([Uint8Array.of(0x02), rlpEncode(eip1559Fields(tx))]);
}

export function signEip1559Transaction(
  tx: Eip1559TxInput,
  privateKeyHex: string
): { rawTransaction: string; txHash: string; r: string; s: string; yParity: number } {
  if (!isValidEvmPrivateKey(privateKeyHex)) {
    throw new CustodyEvmError('CUSTODY_EVM_INVALID_KEY', 'Clé privée EVM invalide.');
  }
  const unsigned = serializeEip1559Unsigned(tx);
  const messageHash = keccak_256(unsigned);
  const signature = secp256k1.sign(messageHash, hexToBytes(privateKeyHex), {
    prehash: false,
    lowS: true,
    format: 'recovered',
  });
  const yParity = signature[0];
  if (yParity !== 0 && yParity !== 1) {
    throw new CustodyEvmError('CUSTODY_EVM_SIGNATURE', 'Bit de parité de signature invalide.');
  }
  const r = signature.slice(1, 33);
  const s = signature.slice(33, 65);
  const signed = concatBytes([
    Uint8Array.of(0x02),
    rlpEncode([...eip1559Fields(tx), bigintToMinimalBytes(BigInt(yParity)), r, s]),
  ]);
  return {
    rawTransaction: `0x${bytesToHex(signed)}`,
    txHash: `0x${bytesToHex(keccak_256(signed))}`,
    r: `0x${bytesToHex(r)}`,
    s: `0x${bytesToHex(s)}`,
    yParity,
  };
}

// ── JSON-RPC ─────────────────────────────────────────────────

async function rpcCall(url: string, method: string, params: unknown[], timeoutMs = 10_000): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new CustodyEvmError(
      'CUSTODY_EVM_RPC_UNAVAILABLE',
      `Nœud RPC indisponible : ${error instanceof Error ? error.message.slice(0, 120) : 'erreur inconnue'}.`
    );
  }
  if (!response.ok) {
    throw new CustodyEvmError('CUSTODY_EVM_RPC_UNAVAILABLE', `Nœud RPC indisponible : HTTP ${response.status}.`);
  }
  const payload = (await response.json().catch(() => null)) as
    | { result?: unknown; error?: { message?: string } }
    | null;
  if (!payload) throw new CustodyEvmError('CUSTODY_EVM_RPC_UNAVAILABLE', 'Réponse RPC illisible.');
  if (payload.error) {
    throw new CustodyEvmError('CUSTODY_EVM_RPC_ERROR', payload.error.message || 'Erreur RPC.');
  }
  return payload.result;
}

function asHexString(value: unknown): string {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]*$/.test(value)) {
    throw new CustodyEvmError('CUSTODY_EVM_RPC_ERROR', 'Réponse RPC inattendue.');
  }
  return value;
}

export async function getEvmBlockNumber(rpcUrl: string): Promise<number> {
  const result = asHexString(await rpcCall(rpcUrl, 'eth_blockNumber', []));
  return Number.parseInt(result, 16);
}

export async function getEvmNativeBalance(rpcUrl: string, address: string): Promise<bigint> {
  const result = asHexString(await rpcCall(rpcUrl, 'eth_getBalance', [normalizeEvmAddress(address), 'latest']));
  return BigInt(result);
}

export async function getEvmTokenBalance(
  rpcUrl: string,
  tokenAddress: string,
  holderAddress: string
): Promise<bigint> {
  const data = `0x70a08231${bytesToHex(padAddress(holderAddress))}`;
  const result = asHexString(
    await rpcCall(rpcUrl, 'eth_call', [{ to: normalizeEvmAddress(tokenAddress), data }, 'latest'])
  );
  return result === '0x' ? 0n : BigInt(result);
}

async function getChainId(rpcUrl: string): Promise<number> {
  const result = asHexString(await rpcCall(rpcUrl, 'eth_chainId', []));
  return Number.parseInt(result, 16);
}

async function getFeeData(rpcUrl: string): Promise<{ maxPriorityFeePerGas: bigint; maxFeePerGas: bigint }> {
  let priority = 0n;
  try {
    priority = BigInt(asHexString(await rpcCall(rpcUrl, 'eth_maxPriorityFeePerGas', [])));
  } catch {
    priority = 0n;
  }
  if (priority <= 0n) priority = 100_000_000n; // 0,1 gwei de repli
  const block = (await rpcCall(rpcUrl, 'eth_getBlockByNumber', ['latest', false])) as
    | { baseFeePerGas?: string }
    | null;
  const baseFee = block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
  return { maxPriorityFeePerGas: priority, maxFeePerGas: baseFee * 2n + priority };
}

export interface SendErc20TransferInput {
  network: string;
  privateKeyHex: string;
  tokenAddress: string;
  toAddress: string;
  amountUnits: bigint;
  rpcUrl?: string;
}

export interface SendErc20TransferResult {
  txHash: string;
  nonce: number;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
}

/** Signe et diffuse un transfert ERC-20 depuis le wallet en garde. */
export async function sendErc20Transfer(input: SendErc20TransferInput): Promise<SendErc20TransferResult> {
  const cfg = getCustodyEvmNetwork(input.network);
  if (!cfg) {
    throw new CustodyEvmError('CUSTODY_EVM_NETWORK_UNSUPPORTED', `Réseau EVM non supporté : ${input.network}.`);
  }
  const rpcUrl = input.rpcUrl?.trim() || getCustodyRpcUrl(input.network);
  const tokenAddress = normalizeEvmAddress(input.tokenAddress);
  const toAddress = normalizeEvmAddress(input.toAddress);
  const fromAddress = addressFromEvmPrivateKey(input.privateKeyHex);

  const rpcChainId = await getChainId(rpcUrl);
  if (rpcChainId !== cfg.chainId) {
    throw new CustodyEvmError(
      'CUSTODY_EVM_CHAIN_ID_MISMATCH',
      `Le nœud RPC répond sur la chaîne ${rpcChainId} au lieu de ${cfg.chainId} (${input.network}).`
    );
  }

  const data = hexToBytes(encodeErc20Transfer(toAddress, input.amountUnits));
  let gasEstimate: bigint;
  try {
    const rawEstimate = asHexString(
      await rpcCall(rpcUrl, 'eth_estimateGas', [
        { from: fromAddress, to: tokenAddress, value: '0x0', data: `0x${bytesToHex(data)}` },
      ])
    );
    gasEstimate = BigInt(rawEstimate);
  } catch (error) {
    if (error instanceof CustodyEvmError && error.code === 'CUSTODY_EVM_RPC_ERROR') {
      throw new CustodyEvmError(
        'CUSTODY_EVM_ESTIMATE_FAILED',
        `Estimation du gaz impossible (solde de gaz natif ou jeton insuffisant) : ${error.message.slice(0, 140)}`
      );
    }
    throw error;
  }
  if (gasEstimate <= 0n) {
    throw new CustodyEvmError('CUSTODY_EVM_ESTIMATE_FAILED', 'Estimation de gaz nulle.');
  }
  const gasLimit = (gasEstimate * 12n) / 10n + 1000n;
  const nonceResult = asHexString(
    await rpcCall(rpcUrl, 'eth_getTransactionCount', [fromAddress, 'pending'])
  );
  const nonce = Number.parseInt(nonceResult, 16);
  const { maxPriorityFeePerGas, maxFeePerGas } = await getFeeData(rpcUrl);

  const nativeBalance = await getEvmNativeBalance(rpcUrl, fromAddress);
  const maxGasCost = gasLimit * maxFeePerGas;
  if (nativeBalance < maxGasCost) {
    throw new CustodyEvmError(
      'CUSTODY_EVM_GAS_REQUIRED',
      'Solde en jeton natif (ETH) insuffisant pour payer le gaz. Alimentez l’adresse du wallet en ETH sur le même réseau.'
    );
  }

  const signed = signEip1559Transaction(
    {
      chainId: cfg.chainId,
      nonce,
      maxPriorityFeePerGas,
      maxFeePerGas,
      gasLimit,
      to: tokenAddress,
      value: 0n,
      data,
      accessList: [],
    },
    input.privateKeyHex
  );

  // Le hash local est la référence : il est calculé sur la transaction signée
  // avant l'envoi. Une réponse RPC différente est ignorée.
  await rpcCall(rpcUrl, 'eth_sendRawTransaction', [signed.rawTransaction]);

  return {
    txHash: signed.txHash,
    nonce,
    gasLimit: `0x${gasLimit.toString(16)}`,
    maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
    maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
  };
}

// ── Dépôts ERC-20 ────────────────────────────────────────────

export interface EvmDeposit {
  asset: string;
  tokenAddress: string;
  txHash: string;
  logIndex: number;
  blockNumber: number;
  fromAddress: string;
  toAddress: string;
  amountUnits: bigint;
  amount: number;
  decimals: number;
}

export async function fetchErc20Deposits(params: {
  network: string;
  walletAddress: string;
  fromBlock: number;
  toBlock: number;
  rpcUrl?: string;
}): Promise<EvmDeposit[]> {
  const cfg = getCustodyEvmNetwork(params.network);
  if (!cfg) {
    throw new CustodyEvmError('CUSTODY_EVM_NETWORK_UNSUPPORTED', `Réseau EVM non supporté : ${params.network}.`);
  }
  if (params.toBlock < params.fromBlock) return [];
  const rpcUrl = params.rpcUrl?.trim() || getCustodyRpcUrl(params.network);
  const wallet = normalizeEvmAddress(params.walletAddress);
  const walletTopic = `0x${bytesToHex(padAddress(wallet))}`;
  const deposits: EvmDeposit[] = [];

  for (const [asset, token] of Object.entries(cfg.tokens)) {
    const rawLogs = await rpcCall(rpcUrl, 'eth_getLogs', [
      {
        address: token.address,
        fromBlock: `0x${params.fromBlock.toString(16)}`,
        toBlock: `0x${params.toBlock.toString(16)}`,
        topics: [TRANSFER_TOPIC, null, walletTopic],
      },
    ]);
    if (!Array.isArray(rawLogs)) {
      throw new CustodyEvmError('CUSTODY_EVM_RPC_ERROR', 'Réponse eth_getLogs inattendue.');
    }
    for (const raw of rawLogs) {
      const log = raw as {
        address?: string;
        topics?: string[];
        data?: string;
        blockNumber?: string;
        transactionHash?: string;
        logIndex?: string;
      };
      if (!log.address || normalizeEvmAddress(log.address) !== token.address) continue;
      const topics = log.topics ?? [];
      if (topics.length < 3) continue;
      if (String(topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
      const toTopic = String(topics[2]).toLowerCase();
      if (toTopic !== walletTopic) continue;
      const fromTopic = String(topics[1] ?? '').toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(fromTopic)) continue;
      if (typeof log.data !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(log.data)) continue;
      if (typeof log.transactionHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) continue;
      const amountUnits = BigInt(log.data);
      if (amountUnits <= 0n) continue;
      const blockNumber = Number.parseInt(String(log.blockNumber ?? '0x0'), 16);
      const logIndex = Number.parseInt(String(log.logIndex ?? '0x0'), 16);
      deposits.push({
        asset,
        tokenAddress: token.address,
        txHash: log.transactionHash.toLowerCase(),
        logIndex,
        blockNumber,
        fromAddress: `0x${fromTopic.slice(-40)}`,
        toAddress: wallet,
        amountUnits,
        amount: unitsToTokenAmount(amountUnits, token.decimals),
        decimals: token.decimals,
      });
    }
  }
  return deposits;
}
