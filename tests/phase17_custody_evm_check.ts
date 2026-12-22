/**
 * Phase 17 — contrôles unitaires du wallet en garde EVM.
 * Aucun serveur applicatif requis ; un nœud JSON-RPC local simule la chaîne.
 */
import http from 'node:http';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import {
  CustodyEvmError,
  addressFromEvmPrivateKey,
  createCustodyEvmKey,
  decryptCustodyEvmKey,
  encodeErc20Transfer,
  fetchErc20Deposits,
  generateEvmPrivateKeyHex,
  isValidEvmPrivateKey,
  rlpEncode,
  sendErc20Transfer,
  serializeEip1559Unsigned,
  signEip1559Transaction,
  tokenAmountToUnits,
  unitsToTokenAmount,
} from '../server/custodyEvm.ts';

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

function hexBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<boolean> {
  try {
    await promise;
    return false;
  } catch (error) {
    return error instanceof CustodyEvmError && error.code === code;
  }
}

async function main(): Promise<void> {
  // 1. Clés et adresses.
  const pkOne = `0x${'0'.repeat(63)}1`;
  check(
    'adresse dérivée de la clé 1 = adresse Ethereum connue',
    addressFromEvmPrivateKey(pkOne) === '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf'
  );
  check('clé 1 valide', isValidEvmPrivateKey(pkOne));
  check('clé nulle refusée', !isValidEvmPrivateKey(`0x${'0'.repeat(64)}`));
  const generatedA = generateEvmPrivateKeyHex();
  const generatedB = generateEvmPrivateKeyHex();
  check(
    'deux clés générées sont valides et différentes',
    isValidEvmPrivateKey(generatedA) && isValidEvmPrivateKey(generatedB) && generatedA !== generatedB
  );

  // 2. Chiffrement de la clé privée.
  process.env.ENVELOPE_MASTER_KEY = 'a'.repeat(64);
  delete process.env.ENVELOPE_MASTER_KEY_PREVIOUS;
  const created = createCustodyEvmKey('usr-1', 'wal-1');
  check('adresse EVM créée', /^0x[0-9a-f]{40}$/.test(created.address));
  check(
    'clé privée chiffrée dans une enveloppe sans clé en clair',
    created.encryptedPrivateKey.startsWith('{') && !created.encryptedPrivateKey.includes(created.address)
  );
  const decrypted = decryptCustodyEvmKey(created.encryptedPrivateKey, 'usr-1', 'wal-1');
  check(
    'déchiffrement avec bon compte et bon wallet',
    Boolean(decrypted) && addressFromEvmPrivateKey(decrypted!) === created.address
  );
  check(
    'déchiffrement refusé avec un autre wallet (AAD)',
    decryptCustodyEvmKey(created.encryptedPrivateKey, 'usr-1', 'wal-2') === null
  );
  check(
    'déchiffrement refusé avec un autre compte (AAD)',
    decryptCustodyEvmKey(created.encryptedPrivateKey, 'usr-2', 'wal-1') === null
  );

  // 3. RLP.
  check('RLP chaîne vide = 0x80', toHex(rlpEncode(new Uint8Array())) === '80');
  check('RLP "dog" = 0x83646f67', toHex(rlpEncode(hexBytes('646f67'))) === '83646f67');
  check(
    'RLP liste ["cat","dog"]',
    toHex(rlpEncode([hexBytes('636174'), hexBytes('646f67')])) === 'c88363617483646f67'
  );
  check('RLP 1024 = 0x820400', toHex(rlpEncode(hexBytes('0400'))) === '820400');
  check('RLP liste vide = 0xc0', toHex(rlpEncode([])) === 'c0');
  const longString = new Uint8Array(56).fill(0x61);
  const longEncoded = toHex(rlpEncode(longString));
  check(
    'RLP chaîne longue (56 octets) préfixée 0xb8 0x38',
    longEncoded.startsWith('b838') && longEncoded.length === 2 + 2 + 56 * 2
  );

  // 4. Calldata ERC-20 transfer.
  const to = '0x2222222222222222222222222222222222222222';
  const calldata = encodeErc20Transfer(to, 5_000_000n);
  const expected =
    '0xa9059cbb' +
    '0000000000000000000000002222222222222222222222222222222222222222' +
    '00000000000000000000000000000000000000000000000000000000004c4b40';
  check('calldata ERC-20 transfer exact', calldata === expected, calldata.slice(0, 20));
  check('conversion 12,5 USDT en unités', tokenAmountToUnits(12.5, 6) === 12_500_000n);
  check('conversion inverse 6 décimales', unitsToTokenAmount(12_500_000n, 6) === 12.5);

  // 5. Signature EIP-1559 et récupération de l'émetteur.
  const tokenAddress = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9';
  const tx = {
    chainId: 42161,
    nonce: 7,
    maxPriorityFeePerGas: 1_000_000n,
    maxFeePerGas: 2_000_000n,
    gasLimit: 80_000n,
    to: tokenAddress,
    value: 0n,
    data: hexBytes(calldata),
    accessList: [],
  };
  const signed = signEip1559Transaction(tx, pkOne);
  const expectedHash = `0x${toHex(keccak_256(hexBytes(signed.rawTransaction)))}`;
  check('hash de transaction = keccak256 de la transaction signée', signed.txHash === expectedHash);
  const unsigned = serializeEip1559Unsigned(tx);
  check(
    'transaction signée de type 2 (EIP-1559)',
    signed.rawTransaction.startsWith('0x02') && unsigned[0] === 0x02
  );
  const messageHash = keccak_256(unsigned);
  const recoveredSig = new Uint8Array([signed.yParity, ...hexBytes(signed.r), ...hexBytes(signed.s)]);
  const recoveredPub = secp256k1.recoverPublicKey(recoveredSig, messageHash, { prehash: false });
  const expectedPub = secp256k1.getPublicKey(hexBytes(pkOne), true);
  check(
    'signature récupère la clé publique de l’émetteur (yParity + r + s)',
    toHex(recoveredPub) === toHex(expectedPub)
  );
  check(
    'signature compacte valide pour la clé publique',
    secp256k1.verify(recoveredSig.slice(1), messageHash, expectedPub, { prehash: false })
  );

  // 6. Nœud JSON-RPC simulé : envoi ERC-20, gaz, mauvais réseau, logs de dépôt.
  let nativeBalance = 10n ** 18n;
  let chainIdHex = '0xa4b1'; // 42161
  let tokenBalance = 50_000_000n; // 50 USDT
  let sentRaw = '';
  let sentCount = 0;
  const rpcServer = http.createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => {
      raw += chunk;
    });
    request.on('end', () => {
      let body: { method?: string; params?: unknown[] } = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        body = {};
      }
      let result: unknown = null;
      let error: { message: string } | undefined;
      const params = body.params ?? [];
      switch (body.method) {
        case 'eth_chainId':
          result = chainIdHex;
          break;
        case 'eth_estimateGas':
          result = '0x10000';
          break;
        case 'eth_getTransactionCount':
          result = '0x7';
          break;
        case 'eth_maxPriorityFeePerGas':
          result = '0x3b9aca00';
          break;
        case 'eth_getBlockByNumber':
          result = { baseFeePerGas: '0x3b9aca00' };
          break;
        case 'eth_getBalance':
          result = `0x${nativeBalance.toString(16)}`;
          break;
        case 'eth_call':
          result = `0x${tokenBalance.toString(16).padStart(64, '0')}`;
          break;
        case 'eth_sendRawTransaction':
          sentRaw = String(params[0] ?? '');
          sentCount += 1;
          result = `0x${toHex(keccak_256(hexBytes(sentRaw)))}`;
          break;
        case 'eth_blockNumber':
          result = '0x3e8';
          break;
        case 'eth_getLogs': {
          const filter = (params[0] ?? {}) as { address?: string };
          if (filter.address === tokenAddress) {
            result = [
              {
                address: tokenAddress,
                topics: [
                  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
                  '0x0000000000000000000000001111111111111111111111111111111111111111',
                  `0x000000000000000000000000${'7e5f4552091a69125d5dfcb7b8c2659029395bdf'}`,
                ],
                data: `0x${(12_500_000n).toString(16).padStart(64, '0')}`,
                blockNumber: '0x64',
                transactionHash: `0x${'c'.repeat(64)}`,
                logIndex: '0x2',
              },
            ];
          } else {
            result = [];
          }
          break;
        }
        default:
          error = { message: `méthode inconnue ${body.method}` };
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result, ...(error ? { error } : {}) }));
    });
  });
  await new Promise<void>((resolve) => rpcServer.listen(0, '127.0.0.1', () => resolve()));
  const address = rpcServer.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const rpcUrl = `http://127.0.0.1:${port}`;

  try {
    const sent = await sendErc20Transfer({
      network: 'Arbitrum One',
      privateKeyHex: pkOne,
      tokenAddress,
      toAddress: to,
      amountUnits: 5_000_000n,
      rpcUrl,
    });
    check(
      'transaction ERC-20 signée et diffusée via eth_sendRawTransaction',
      sentCount === 1 &&
        sentRaw.length > 0 &&
        sent.txHash === `0x${toHex(keccak_256(hexBytes(sentRaw)))}` &&
        sentRaw.startsWith('0x02') &&
        sent.nonce === 7
    );
    check(
      'transaction brute contient le sélecteur ERC-20 et l’adresse destinataire',
      sentRaw.includes('a9059cbb') && sentRaw.includes('2222222222222222222222222222222222222222')
    );
    check(
      'frais EIP-1559 calculés (2 × baseFee + priorité)',
      sent.maxFeePerGas === '0xb2d05e00' && sent.maxPriorityFeePerGas === '0x3b9aca00',
      `maxFee=${sent.maxFeePerGas}`
    );

    nativeBalance = 0n;
    check(
      'gaz natif insuffisant refusé avant signature',
      await expectCode(
        sendErc20Transfer({
          network: 'Arbitrum One',
          privateKeyHex: pkOne,
          tokenAddress,
          toAddress: to,
          amountUnits: 5_000_000n,
          rpcUrl,
        }),
        'CUSTODY_EVM_GAS_REQUIRED'
      )
    );
    nativeBalance = 10n ** 18n;
    chainIdHex = '0x1';
    check(
      'mauvais chainId RPC refusé',
      await expectCode(
        sendErc20Transfer({
          network: 'Arbitrum One',
          privateKeyHex: pkOne,
          tokenAddress,
          toAddress: to,
          amountUnits: 5_000_000n,
          rpcUrl,
        }),
        'CUSTODY_EVM_CHAIN_ID_MISMATCH'
      )
    );
    chainIdHex = '0xa4b1';

    const deposits = await fetchErc20Deposits({
      network: 'Arbitrum One',
      walletAddress: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
      fromBlock: 100,
      toBlock: 200,
      rpcUrl,
    });
    check(
      'log ERC-20 reçu décodé (USDT 12,5, émetteur, bloc, log)',
      deposits.length === 1 &&
        deposits[0].asset === 'USDT' &&
        deposits[0].amount === 12.5 &&
        deposits[0].amountUnits === 12_500_000n &&
        deposits[0].fromAddress === '0x1111111111111111111111111111111111111111' &&
        deposits[0].toAddress === '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf' &&
        deposits[0].logIndex === 2 &&
        deposits[0].blockNumber === 100,
      `${deposits.length} dépôt(s)`
    );
  } finally {
    await new Promise<void>((resolve) => rpcServer.close(() => resolve()));
  }

  delete process.env.ENVELOPE_MASTER_KEY;
  console.log(`\nPhase 17 garde EVM unitaire: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Erreur test phase 17 :', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
