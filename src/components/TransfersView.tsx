import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  History,
  Lock,
  Plus,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { NetworkFeeParam, TransferIntent, UserProfile, WalletConnection } from '../types/domain';

interface TransfersViewProps {
  user: UserProfile;
  wallets: WalletConnection[];
  transfers: TransferIntent[];
  onChanged: () => void;
}

const NETWORK_LIST = [
  'Arbitrum Sepolia (Testnet)',
  'Arbitrum One',
  'ERC20 (Ethereum)',
  'TRC20 (Tron)',
  'Solana',
  'XRP Ledger',
];

const ASSET_LIST = ['USDT', 'USDC', 'ETH', 'TRX', 'SOL', 'XRP'];

export const TransfersView: React.FC<TransfersViewProps> = ({ user, wallets, transfers, onChanged }) => {
  const t = getTranslations(user.language);
  const [subTab, setSubTab] = useState<'DEPOSIT' | 'WITHDRAW' | 'HISTORY'>('DEPOSIT');
  const [selectedWalletId, setSelectedWalletId] = useState<string>(wallets[0]?.id ?? '');
  const activeWallet = wallets.find((w) => w.id === selectedWalletId) ?? wallets[0] ?? null;

  // Wallet connect form
  const [showWalletForm, setShowWalletForm] = useState(false);
  const [walletAddrInput, setWalletAddrInput] = useState('');
  const [walletNetInput, setWalletNetInput] = useState('Arbitrum Sepolia (Testnet)');
  const [walletLabelInput, setWalletLabelInput] = useState('Mon Wallet Non Dépositaire');
  const [walletDemoBalance, setWalletDemoBalance] = useState('10');

  // Deposit form
  const [depAsset, setDepAsset] = useState('USDT');
  const [depNetwork, setDepNetwork] = useState(activeWallet?.network || 'Arbitrum Sepolia (Testnet)');
  const [depAmount, setDepAmount] = useState('15');
  const [depInternal, setDepInternal] = useState(false);

  // Withdraw form
  const [wdAsset, setWdAsset] = useState('USDT');
  const [wdNetwork, setWdNetwork] = useState(activeWallet?.network || 'Arbitrum Sepolia (Testnet)');
  const [wdToAddress, setWdToAddress] = useState('');
  const [wdMemoTag, setWdMemoTag] = useState('');
  const [wdAmount, setWdAmount] = useState('5');
  const [wdInternal, setWdInternal] = useState(false);

  // Confirmation modal before signature
  const [pendingConfirmIntent, setPendingConfirmIntent] = useState<TransferIntent | null>(null);
  const [customTxHash, setCustomTxHash] = useState('');
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [custodyEnabled, setCustodyEnabled] = useState(false);
  const [custodyEvmEnabled, setCustodyEvmEnabled] = useState(false);
  const [custodyDisclaimer, setCustodyDisclaimer] = useState('');
  const [custodyLedgerDisclaimer, setCustodyLedgerDisclaimer] = useState('');
  const [custodyEvmDisclaimer, setCustodyEvmDisclaimer] = useState('');

  // Frais versionnés et allowlist (phase fiabilisation).
  const [feeParams, setFeeParams] = useState<NetworkFeeParam[]>([]);
  const [allowAddrInput, setAllowAddrInput] = useState('');
  const [allowLabelInput, setAllowLabelInput] = useState('Adresse de dépôt exchange');
  const [allowNetworkInput, setAllowNetworkInput] = useState(activeWallet?.network || 'Arbitrum One');

  useEffect(() => {
    apiFetch<{ fees: NetworkFeeParam[] }>('/api/v1/transfers/network-params')
      .then((res) => setFeeParams(res.fees))
      .catch(() => {});
    apiFetch<{
      custodyEnabled?: boolean;
      custodyEvmEnabled?: boolean;
      custodyDisclaimer?: string;
      custodyLedgerDisclaimer?: string;
      custodyEvmDisclaimer?: string;
    }>('/api/v1/wallets')
      .then((res) => {
        setCustodyEnabled(Boolean(res.custodyEnabled));
        setCustodyEvmEnabled(Boolean(res.custodyEvmEnabled));
        setCustodyDisclaimer(res.custodyDisclaimer ?? '');
        setCustodyLedgerDisclaimer(res.custodyLedgerDisclaimer ?? res.custodyDisclaimer ?? '');
        setCustodyEvmDisclaimer(res.custodyEvmDisclaimer ?? res.custodyDisclaimer ?? '');
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeWallet) {
      setDepNetwork(activeWallet.network);
      setWdNetwork(activeWallet.network);
      setAllowNetworkInput(activeWallet.network);
    }
  }, [activeWallet?.id]);

  const depFeeParam = feeParams.find((f) => f.network === depNetwork && f.asset === depAsset);
  const wdFeeParam = feeParams.find((f) => f.network === wdNetwork && f.asset === wdAsset);
  const assetOptions = activeWallet?.custodyMode === 'EVM' ? ['USDT', 'USDC'] : ASSET_LIST;

  const handleAddAllowlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWallet) return;
    setFeedback(null);
    setBusy(true);
    try {
      await apiFetch(`/api/v1/wallets/${activeWallet.id}/allowlist`, {
        method: 'POST',
        body: JSON.stringify({
          address: allowAddrInput.trim(),
          network: allowNetworkInput,
          label: allowLabelInput,
        }),
      });
      setAllowAddrInput('');
      setFeedback({
        type: 'success',
        msg: 'Adresse ajoutée à l’allowlist. Le retrait sera possible après le délai de sécurité de 15 minutes.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Ajout allowlist impossible' });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectBrowserWallet = async () => {
    setFeedback(null);
    const eth = (window as unknown as { ethereum?: { request: (args: { method: string }) => Promise<string[]> } }).ethereum;
    if (!eth) {
      setShowWalletForm(true);
      setFeedback({
        type: 'error',
        msg: 'Aucun connecteur EIP-1193 (MetaMask/Rabby) détecté dans ce navigateur. Utilisez le mode Testnet/DEMO ou Watch-only ci-dessous.',
      });
      return;
    }
    try {
      const accounts = await eth.request({ method: 'eth_requestAccounts' });
      const addr = accounts[0];
      if (!addr) throw new Error('Aucune adresse retournée par le wallet.');
      const res = await apiFetch<{ wallet: WalletConnection }>('/api/v1/wallets/connect', {
        method: 'POST',
        body: JSON.stringify({
          address: addr,
          network: 'Arbitrum One',
          connectorType: 'EVM_INJECTED',
          label: 'Wallet Navigateur EIP-1193',
          balanceUsdt: 0,
        }),
      });
      setSelectedWalletId(res.wallet.id);
      setFeedback({ type: 'success', msg: `Adresse publique ${addr.slice(0, 8)}... connectée sans exposition de clé privée.` });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Connexion wallet annulée' });
    }
  };

  const handleOpenCustodyWallet = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ wallet: WalletConnection; created: boolean; mode?: string; disclaimer?: string }>(
        '/api/v1/custody/wallet',
        { method: 'POST', body: JSON.stringify({ network: 'Arbitrum One' }) }
      );
      setSelectedWalletId(res.wallet.id);
      if (res.disclaimer) setCustodyDisclaimer(res.disclaimer);
      setFeedback({
        type: 'success',
        msg:
          res.mode === 'evm'
            ? 'Wallet en garde EVM ouvert : adresse on-chain et clé privée chiffrée créées. Déposez des USDT/USDC sur cette adresse, puis synchronisez les dépôts. Le gaz natif (ETH) doit être présent pour les virements.'
            : 'Wallet en garde interne ouvert (registre applicatif, sans blockchain ni clé privée). Confirmez chaque dépôt ou virement via l’opérateur.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Ouverture du wallet en garde impossible' });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectManualOrTestnet = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ wallet: WalletConnection }>('/api/v1/wallets/connect', {
        method: 'POST',
        body: JSON.stringify({
          address: walletAddrInput.trim() || '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209',
          network: walletNetInput,
          connectorType: walletNetInput.includes('Testnet') ? 'WALLETCONNECT_DEMO' : 'WATCH_ONLY',
          label: walletLabelInput,
          balanceUsdt: Number(walletDemoBalance || 0),
        }),
      });
      setSelectedWalletId(res.wallet.id);
      setShowWalletForm(false);
      setFeedback({ type: 'success', msg: `Wallet public connecté (${res.wallet.address.slice(0, 8)}...).` });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Adresse invalide' });
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWallet) {
      setFeedback({ type: 'error', msg: 'Connectez d’abord un portefeuille non dépositaire.' });
      return;
    }
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ transfer: TransferIntent }>('/api/v1/transfers/deposit-intents', {
        method: 'POST',
        body: JSON.stringify({
          walletId: activeWallet.id,
          asset: depAsset,
          network: depNetwork,
          grossAmount: Number(depAmount),
          isInternalTransfer: depInternal,
        }),
      });
      setPendingConfirmIntent(res.transfer);
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Validation échouée' });
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWallet) {
      setFeedback({ type: 'error', msg: 'Connectez d’abord un portefeuille non dépositaire.' });
      return;
    }
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ transfer: TransferIntent }>('/api/v1/transfers/withdraw-intents', {
        method: 'POST',
        body: JSON.stringify({
          walletId: activeWallet.id,
          asset: wdAsset,
          network: wdNetwork,
          toAddress: wdToAddress,
          memoTag: wdMemoTag || null,
          grossAmount: Number(wdAmount),
          isInternalTransfer: wdInternal,
        }),
      });
      if (res.transfer.custodyMode === 'EVM') {
        setPendingConfirmIntent(null);
        setSubTab('HISTORY');
        setFeedback({
          type: 'success',
          msg: 'Virement EVM préparé. L’opérateur doit valider l’allowlist puis signer et diffuser la transaction on-chain. Le débit n’aura lieu qu’après vérification des confirmations.',
        });
      } else {
        setPendingConfirmIntent(res.transfer);
      }
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Blocage de sécurité avant signature' });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncCustodyEvm = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await apiFetch<{
        scan?: { creditedCount?: number; creditedAmount?: number };
        balance?: { totalUsdt?: number; nativeBalanceWei?: string };
      }>('/api/v1/custody/evm/sync', { method: 'POST' });
      setFeedback({
        type: 'success',
        msg: `Synchronisation on-chain terminée : ${res.scan?.creditedCount ?? 0} dépôt(s) crédité(s) pour ${res.scan?.creditedAmount ?? 0} USDT/USDC, solde lu ${res.balance?.totalUsdt ?? '—'} USDT.`,
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Synchronisation on-chain impossible' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPending = async (intent: TransferIntent) => {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/transfers/${intent.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ txHash: customTxHash.trim() || undefined }),
      });
      setPendingConfirmIntent(null);
      setCustomTxHash('');
      setSubTab('HISTORY');
      setFeedback({
        type: 'success',
        msg: intent.ledgerOnly
          ? 'Transfert en garde interne en état PENDING. Il attend la confirmation de l’opérateur sur le registre interne (sans on-chain).'
          : 'Transaction soumise en état PENDING. Le capital confirmé reste inchangé jusqu’aux confirmations on-chain.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Erreur soumission' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmChain = async (id: string, outcome: 'CONFIRMED' | 'FAILED') => {
    const target = transfers.find((t) => t.id === id);
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/transfers/${id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      });
      setFeedback({
        type: outcome === 'CONFIRMED' ? 'success' : 'error',
        msg:
          outcome === 'CONFIRMED'
            ? target?.isDemo
              ? 'Confirmation simulée (démo) : événement ledger idempotent enregistré avec hash de test.'
              : 'Transaction vérifiée sur la chaîne : événement ledger idempotent enregistré avec hash.'
            : 'Transaction marquée FAILED : événement d’audit conservé, aucun crédit appliqué.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Erreur confirmation' });
      onChanged();
    }
  };

  const copyAddress = async (addr: string) => {
    await navigator.clipboard.writeText(addr).catch(() => {});
    setClipboardNotice('Adresse copiée — vérifiez toujours les 6 premiers et 6 derniers caractères après collage.');
    setTimeout(() => setClipboardNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.transfersTitle}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.transfersSub}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleConnectBrowserWallet}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs sm:text-sm font-medium text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Wallet className="w-4 h-4" />
            <span>Connecter Wallet Web3</span>
          </button>
          <button
            type="button"
            onClick={() => setShowWalletForm((v) => !v)}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm font-medium text-[var(--text-primary)] whitespace-nowrap transition-colors"
          >
            Wallet Testnet / Adresse
          </button>
          {custodyEnabled && !wallets.some((w) => w.connectorType === 'CUSTODY') && (
            <button
              type="button"
              onClick={handleOpenCustodyWallet}
              disabled={busy}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] text-xs sm:text-sm font-medium whitespace-nowrap disabled:opacity-50"
            >
              {custodyEvmEnabled ? 'Ouvrir un wallet en garde EVM' : 'Ouvrir un wallet en garde interne'}
            </button>
          )}
        </div>
      </div>

      {/* Security reminder */}
      <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-start gap-3 text-xs text-[var(--text-secondary)]">
        <Lock className="w-4 h-4 text-[var(--accent-secondary)] shrink-0 mt-0.5" />
        <span>
          USDT Growth Agent ne demande jamais de seed phrase, clé privée ni approbation token illimitée. Aucun mouvement n’est crédité avant confirmation vérifiée (on-chain, opérateur, ou scan de dépôts pour le wallet en garde EVM).
        </span>
      </div>

      {activeWallet?.connectorType === 'CUSTODY' && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-100">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {(activeWallet?.custodyMode === 'EVM'
              ? custodyEvmDisclaimer || custodyDisclaimer
              : custodyLedgerDisclaimer || custodyDisclaimer ||
                'Wallet en garde étape 1 : registre interne sans clé privée et sans transaction on-chain. Les dépôts et virements vers l’exchange sont déclarés puis confirmés par l’opérateur.')}{' '}
            {activeWallet?.custodyMode === 'EVM'
              ? 'Déposez des USDT/USDC sur l’adresse de ce wallet sur le même réseau, puis synchronisez les dépôts. Pour un virement, ajoutez l’adresse exchange à l’allowlist, attendez 15 minutes, puis l’opérateur signe et diffuse la transaction.'
              : 'Pour un dépôt, déclarez le montant ci-dessous ; pour un virement vers l’exchange, ajoutez d’abord l’adresse de dépôt à l’allowlist puis attendez 15 minutes.'}
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs sm:text-sm flex items-start gap-3 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <ShieldAlert className="w-5 h-5 text-[var(--status-error)] shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-[var(--status-confirmed)] shrink-0 mt-0.5" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {clipboardNotice && (
        <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
          {clipboardNotice}
        </div>
      )}

      {/* Manual / Testnet wallet connection drawer */}
      {showWalletForm && (
        <form onSubmit={handleConnectManualOrTestnet} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Lier une adresse publique / Testnet</h2>
            <button
              type="button"
              onClick={() => setShowWalletForm(false)}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Libellé</label>
            <input
              type="text"
              value={walletLabelInput}
              onChange={(e) => setWalletLabelInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Réseau principal du wallet</label>
            <select
              value={walletNetInput}
              onChange={(e) => setWalletNetInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              {NETWORK_LIST.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Adresse publique uniquement</label>
            <input
              type="text"
              value={walletAddrInput}
              onChange={(e) => setWalletAddrInput(e.target.value)}
              placeholder="0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209"
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Solde testnet/DEMO (USDT)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={walletDemoBalance}
              onChange={(e) => setWalletDemoBalance(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
          </div>
          <div className="md:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] text-sm font-semibold"
            >
              Enregistrer l’adresse publique
            </button>
          </div>
        </form>
      )}

      {/* Active Wallet selector */}
      {wallets.length > 0 && (
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="text-xs text-[var(--text-muted)]">
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? 'Wallet en garde EVM (adresse on-chain, clé privée chiffrée)'
                  : 'Wallet en garde interne (registre interne, sans blockchain)'
                : 'Portefeuille connecté actif'}{' '}
              {activeWallet?.isDemo ? '(TESTNET / DEMO)' : ''}
            </span>
            <p className="mt-1 font-mono text-sm text-[var(--text-primary)] break-all">{activeWallet?.address}</p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {activeWallet?.network} · Solde suivi :{' '}
              <span className="font-mono font-semibold text-[var(--accent-secondary)] tabular-nums">
                {formatMoney(activeWallet?.balanceUsdt ?? 0, user.referenceCurrency)}
              </span>
            </p>
            <p className="mt-1 text-[11px] text-[var(--status-pending)]">
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? activeWallet?.balanceSource === 'ONCHAIN_VERIFIED'
                    ? 'Solde lu on-chain via RPC (USDT/USDC).'
                    : 'Solde estimé en garde EVM — lancez une synchronisation on-chain.'
                  : 'Solde tenu par le registre interne en garde (sans clé privée, sans on-chain).'
                : activeWallet?.balanceSource === 'DEMO' || activeWallet?.isDemo
                  ? 'Solde DÉMO / ESTIMÉ — aucune valeur réelle.'
                  : activeWallet?.balanceSource === 'ONCHAIN_VERIFIED'
                    ? 'Solde lu on-chain via RPC.'
                    : 'Solde ESTIMÉ — non vérifié on-chain.'}{' '}
              {activeWallet?.balanceUpdatedAtUtc ? `Mis à jour le ${formatDateTime(activeWallet.balanceUpdatedAtUtc, user.timezone)}.` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {wallets.length > 1 && (
              <select
                value={activeWallet?.id}
                onChange={(e) => setSelectedWalletId(e.target.value)}
                className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>{w.label}</option>
                ))}
              </select>
            )}
            {activeWallet?.connectorType === 'CUSTODY' && activeWallet?.custodyMode === 'EVM' && (
              <button
                type="button"
                onClick={handleSyncCustodyEvm}
                disabled={busy}
                className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Synchroniser dépôts & solde on-chain</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => activeWallet && copyAddress(activeWallet.address)}
              className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
              <span>Copier adresse</span>
            </button>
          </div>
        </div>
      )}

      {/* Allowlist des destinations de retrait */}
      {wallets.length > 0 && activeWallet && (
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--accent-secondary)] shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Allowlist du wallet : adresses de retrait autorisées
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Un retrait est refusé si la destination n’est pas dans cette liste, ou si le délai de sécurité de 15 minutes n’est pas écoulé. Le contrôle est fait par le serveur.
              </p>
            </div>
          </div>
          {activeWallet.allowlistedAddresses.length === 0 ? (
            <p className="text-xs text-[var(--status-pending)]">Aucune adresse autorisée pour ce wallet.</p>
          ) : (
            <ul className="space-y-1.5">
              {activeWallet.allowlistedAddresses.map((entry) => {
                const locked = Number.isFinite(Date.parse(entry.unlocksAtUtc)) && Date.now() < Date.parse(entry.unlocksAtUtc);
                return (
                  <li key={`${entry.address}-${entry.network}`} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[10px] px-3 py-2">
                    <span className="font-mono text-[var(--text-secondary)] break-all">
                      {entry.label} · {entry.network} · {entry.address}
                    </span>
                    <span className={locked ? 'text-[var(--status-pending)] font-semibold shrink-0' : 'text-[var(--status-confirmed)] font-semibold shrink-0'}>
                      {locked ? `Débloquée le ${formatDateTime(entry.unlocksAtUtc, user.timezone)}` : 'Autorisée'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <form onSubmit={handleAddAllowlist} className="grid grid-cols-1 md:grid-cols-4 gap-2.5 items-end">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">Adresse publique de dépôt exchange</label>
              <input
                type="text"
                required
                value={allowAddrInput}
                onChange={(e) => setAllowAddrInput(e.target.value)}
                placeholder="Adresse exacte sur le réseau choisi"
                className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">Réseau</label>
              <select
                value={allowNetworkInput}
                onChange={(e) => setAllowNetworkInput(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              >
                {NETWORK_LIST.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter à l’allowlist</span>
            </button>
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">Libellé (optionnel)</label>
              <input
                type="text"
                value={allowLabelInput}
                onChange={(e) => setAllowLabelInput(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
            </div>
          </form>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex p-1 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setSubTab('DEPOSIT')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-4 rounded-[9px] text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
            subTab === 'DEPOSIT' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ArrowDownLeft className="w-4 h-4 text-[var(--accent-secondary)]" />
          <span>Déposer</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('WITHDRAW')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-4 rounded-[9px] text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
            subTab === 'WITHDRAW' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ArrowUpRight className="w-4 h-4 text-[var(--accent-primary)]" />
          <span>Retirer</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('HISTORY')}
          className={`flex-1 sm:flex-initial min-h-[44px] px-4 rounded-[9px] text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
            subTab === 'HISTORY' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <History className="w-4 h-4 text-[var(--text-secondary)]" />
          <span>Historique ({transfers.length})</span>
        </button>
      </div>

      {/* DEPOSIT TAB */}
      {subTab === 'DEPOSIT' && (
        <form onSubmit={handlePrepareDeposit} className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? 'Déposer des USDT/USDC sur votre wallet en garde EVM'
                  : 'Déclarer un dépôt sur votre wallet en garde interne'
                : 'Déposer depuis un exchange vers votre wallet non dépositaire'}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? `Envoyez uniquement des USDT/USDC sur le réseau ${activeWallet?.network} à l’adresse ${activeWallet?.address}. Alimentez aussi l’adresse en ETH pour le gaz. Les dépôts sont détectés on-chain par synchronisation, ou vous pouvez déclarer le montant puis soumettre le hash de la transaction pour vérification.`
                  : 'Étape sans blockchain : aucune adresse on-chain n’est fournie. Déclarez le montant ; l’opérateur confirme le crédit sur le registre interne. Le solde n’est pas utilisable par les robots avant cette confirmation.'
                : 'L’adresse de réception provient de votre wallet connecté. Vous effectuez le retrait dans votre exchange officiel puis vous suivez le hash ici.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Actif</label>
              <select
                value={depAsset}
                onChange={(e) => setDepAsset(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
              >
                {assetOptions.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Réseau exact</label>
              <select
                value={depNetwork}
                onChange={(e) => setDepNetwork(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
              >
                {NETWORK_LIST.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Montant brut attendu</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={depAmount}
                onChange={(e) => setDepAmount(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          {depFeeParam && (
            <p className="text-xs text-[var(--text-muted)]">
              Frais réseau estimé : <strong className="text-[var(--text-primary)]">{depFeeParam.estimatedFeeUsdt} USDT</strong>{' '}
              ({depFeeParam.source}, version {depFeeParam.version}, {formatDateTime(depFeeParam.updatedAtUtc, user.timezone)}).
              {depFeeParam.isFallback ? ' Barème de secours : vérifiez le prix affiché par votre exchange.' : ''}
            </p>
          )}

          <label className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={depInternal}
              onChange={(e) => setDepInternal(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-primary)]"
            />
            <span>Marquer comme transfert interne entre mes propres comptes (évite le double comptage dans le capital)</span>
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || !activeWallet}
              className="min-h-[44px] px-6 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
            >
              Préparer le suivi de dépôt
            </button>
          </div>
        </form>
      )}

      {/* WITHDRAW TAB */}
      {subTab === 'WITHDRAW' && (
        <form onSubmit={handlePrepareWithdraw} className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? 'Virer du wallet en garde EVM vers une adresse de dépôt exchange'
                  : 'Virer du wallet en garde interne vers une adresse de dépôt exchange'
                : 'Retirer du wallet vers une adresse de dépôt exchange'}
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Validation stricte de compatibilité réseau/actif, format d’adresse, memo/tag et simulation de frais avant toute signature.{' '}
              {activeWallet?.connectorType === 'CUSTODY'
                ? activeWallet?.custodyMode === 'EVM'
                  ? 'Allowlist et délai de 15 minutes obligatoires. L’opérateur signe et diffuse ensuite un transfert ERC-20 on-chain depuis le wallet ; le débit n’est appliqué qu’après vérification des confirmations. Le gaz est payé en ETH natif par le wallet.'
                  : 'Le virement est débité du registre interne après confirmation de l’opérateur (allowlist et délai de 15 minutes obligatoires).'
                : ''}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Actif</label>
              <select
                value={wdAsset}
                onChange={(e) => setWdAsset(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
              >
                {assetOptions.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Réseau exact</label>
              <select
                value={wdNetwork}
                onChange={(e) => setWdNetwork(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
              >
                {NETWORK_LIST.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Montant brut</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={wdAmount}
                onChange={(e) => setWdAmount(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Adresse de dépôt fournie par votre exchange (vérifiée intégralement)
              </label>
              <input
                type="text"
                required
                value={wdToAddress}
                onChange={(e) => setWdToAddress(e.target.value)}
                placeholder="Collez l'adresse exacte correspondant au réseau choisi"
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Memo / Tag {wdAsset === 'XRP' ? '(OBLIGATOIRE)' : '(si requis par exchange)'}
              </label>
              <input
                type="text"
                value={wdMemoTag}
                onChange={(e) => setWdMemoTag(e.target.value)}
                placeholder="Ex. 10492811"
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>

          {wdFeeParam && (
            <p className="text-xs text-[var(--text-muted)]">
              Frais réseau estimé : <strong className="text-[var(--text-primary)]">{wdFeeParam.estimatedFeeUsdt} USDT</strong>{' '}
              ({wdFeeParam.source}, version {wdFeeParam.version}, {formatDateTime(wdFeeParam.updatedAtUtc, user.timezone)}).
            </p>
          )}

          {activeWallet && (
            <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs space-y-2">
              <p className="text-[var(--text-secondary)]">
                <strong>Allowlist obligatoire :</strong> la destination doit figurer dans les adresses autorisées de ce wallet sur le réseau {wdNetwork}, et le délai de 15 minutes doit être écoulé.
              </p>
              {activeWallet.allowlistedAddresses.filter((entry) => entry.network === wdNetwork).length === 0 ? (
                <p className="text-[var(--status-pending)]">Aucune adresse autorisée sur ce réseau. Ajoutez-la dans la section Allowlist ci-dessus.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {activeWallet.allowlistedAddresses
                    .filter((entry) => entry.network === wdNetwork)
                    .map((entry) => (
                      <button
                        key={entry.address}
                        type="button"
                        onClick={() => setWdToAddress(entry.address)}
                        className="min-h-[36px] px-3 rounded-[8px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)]"
                      >
                        Utiliser {entry.label} · {entry.address.slice(0, 6)}…{entry.address.slice(-4)}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          <label className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={wdInternal}
              onChange={(e) => setWdInternal(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-primary)]"
            />
            <span>Transfert interne vers mon propre compte exchange (sans double comptage)</span>
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || !activeWallet}
              className="min-h-[44px] px-6 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-50 text-sm font-semibold text-white transition-colors"
            >
              Vérifier et préparer la signature
            </button>
          </div>
        </form>
      )}

      {/* HISTORY TAB */}
      {subTab === 'HISTORY' && (
        <div className="space-y-3">
          {transfers.length === 0 ? (
            <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
              Aucun transfert préparé ou suivi pour le moment.
            </div>
          ) : (
            transfers.map((trf) => (
              <div key={trf.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {trf.direction === 'DEPOSIT_TO_WALLET' ? 'Dépôt vers Wallet' : 'Retrait vers Exchange'}
                    </span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span className="text-[var(--text-secondary)]">{trf.network}</span>
                    <span className="text-[var(--text-muted)]">·</span>
                    <span
                      className={`font-semibold ${
                        trf.state === 'CONFIRMED'
                          ? 'text-[var(--status-confirmed)]'
                          : trf.state === 'FAILED' || trf.state === 'REJECTED'
                            ? 'text-[var(--status-error)]'
                            : 'text-[var(--status-pending)]'
                      }`}
                    >
                      {trf.state} ({trf.confirmations}/{trf.requiredConfirmations})
                    </span>
                    {trf.isDemo && <span className="text-[var(--accent-secondary)] font-semibold">· DEMO</span>}
                    {trf.ledgerOnly && <span className="text-[var(--accent-secondary)] font-semibold">· GARDE INTERNE</span>}
                    {trf.custodyMode === 'EVM' && <span className="text-[var(--accent-secondary)] font-semibold">· GARDE EVM</span>}
                  </div>

                  <p className="font-mono text-xs text-[var(--text-muted)] break-all">
                    Destination : {trf.toAddress}
                  </p>
                  {trf.txHash && (
                    <p className="font-mono text-xs text-[var(--accent-secondary)] break-all">
                      Hash : {trf.txHash}
                    </p>
                  )}
                  <p className="text-xs text-[var(--text-muted)] tabular-nums">
                    Brut : {trf.grossAmount} {trf.asset} · Frais : {trf.estimatedFee}{trf.feeVersion ? ` (v${trf.feeVersion})` : ''} · Net attendu :{' '}
                    <strong className="text-[var(--text-primary)]">{trf.netAmount} {trf.asset}</strong> · {formatDateTime(trf.updatedAtUtc, user.timezone)}
                  </p>
                  {trf.verificationStatus && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Vérification :{' '}
                      <span className={trf.verificationStatus === 'VERIFIED' ? 'text-[var(--status-confirmed)] font-semibold' : trf.verificationStatus === 'FAILED' ? 'text-[var(--status-error)] font-semibold' : 'text-[var(--status-pending)] font-semibold'}>
                        {trf.verificationStatus}
                      </span>
                      {trf.verificationProvider ? ` · ${trf.verificationProvider}` : ''}
                      {trf.receivedAmount !== null && trf.receivedAmount !== undefined ? ` · reçu ${trf.receivedAmount} ${trf.asset}` : ''}
                      {trf.verificationDetail ? ` · ${trf.verificationDetail}` : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(trf.state === 'AWAITING_SIGNATURE' || trf.state === 'DRAFT') &&
                    !(trf.custodyMode === 'EVM' && trf.direction === 'WITHDRAW_TO_EXCHANGE') && (
                    <button
                      type="button"
                      onClick={() => setPendingConfirmIntent(trf)}
                      className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-medium text-white"
                    >
                      {trf.custodyMode === 'EVM' ? 'Soumettre le hash on-chain' : 'Signer / Soumettre hash'}
                    </button>
                  )}
                  {trf.state === 'AWAITING_SIGNATURE' && trf.custodyMode === 'EVM' && trf.direction === 'WITHDRAW_TO_EXCHANGE' && (
                    <span className="text-xs text-[var(--status-pending)] font-medium">
                      En attente de signature et diffusion on-chain par l’opérateur
                    </span>
                  )}
                  {trf.state === 'PENDING' && trf.ledgerOnly && (
                    <span className="text-xs text-[var(--status-pending)] font-medium">
                      En attente de confirmation opérateur (registre interne)
                    </span>
                  )}
                  {trf.state === 'PENDING' && !trf.ledgerOnly && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleConfirmChain(trf.id, 'CONFIRMED')}
                        className="min-h-[44px] px-3.5 rounded-[10px] bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-500/40 text-xs font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                      >
                        {trf.isDemo ? 'Simuler confirmation on-chain' : 'Vérifier on-chain et confirmer'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfirmChain(trf.id, 'FAILED')}
                        className="min-h-[44px] px-3.5 rounded-[10px] bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50"
                      >
                        {trf.isDemo ? 'Simuler échec' : 'Marquer en échec'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Explicit Confirmation Modal */}
      {pendingConfirmIntent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 space-y-4 my-auto shadow-xl">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                Confirmation explicite avant signature
              </h3>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setPendingConfirmIntent(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-[10px] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-100">
              <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>
                {pendingConfirmIntent.ledgerOnly
                  ? 'Wallet en garde interne : aucune transaction on-chain n’est signée. Le transfert est inscrit au registre interne seulement après confirmation de l’opérateur.'
                  : 'Avertissement d’irréversibilité : toute transaction blockchain signée et diffusée est définitive. Vérifiez l’adresse complète et le réseau ci-dessous.'}
              </span>
            </div>

            <div className="space-y-2.5 text-xs bg-[var(--bg-elevated)] p-4 rounded-xl border border-[var(--border-subtle)]">
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Direction</span>
                <span className="text-[var(--text-primary)] font-medium">{pendingConfirmIntent.direction}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Réseau & Actif</span>
                <span className="text-[var(--accent-secondary)] font-semibold">{pendingConfirmIntent.asset} sur {pendingConfirmIntent.network}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block mb-1">Adresse de destination intégrale</span>
                <p className="font-mono text-[var(--text-primary)] break-all bg-[var(--bg-surface)] p-2.5 rounded-lg border border-[var(--border-subtle)]">
                  {pendingConfirmIntent.toAddress}
                </p>
              </div>
              {pendingConfirmIntent.memoTag && (
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Memo / Tag</span>
                  <span className="font-mono text-[var(--text-primary)]">{pendingConfirmIntent.memoTag}</span>
                </div>
              )}
              <div className="flex justify-between gap-2 tabular-nums">
                <span className="text-[var(--text-muted)]">Frais simulés ({pendingConfirmIntent.feeSource})</span>
                <span className="font-mono text-[var(--text-secondary)]">{pendingConfirmIntent.estimatedFee} {pendingConfirmIntent.asset}</span>
              </div>
              <div className="flex justify-between gap-2 tabular-nums pt-2 border-t border-[var(--border-subtle)]">
                <span className="text-[var(--text-secondary)] font-medium">Montant net attendu</span>
                <span className="font-mono text-base font-bold text-[var(--text-primary)]">{pendingConfirmIntent.netAmount} {pendingConfirmIntent.asset}</span>
              </div>
            </div>

            {!pendingConfirmIntent.ledgerOnly && (
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  {pendingConfirmIntent.custodyMode === 'EVM'
                    ? 'Hash de la transaction on-chain (0x…, requis pour vérifier le dépôt)'
                    : 'Hash de transaction (collez un txHash réel ou laissez vide pour hash testnet DEMO)'}
                </label>
                <input
                  type="text"
                  value={customTxHash}
                  onChange={(e) => setCustomTxHash(e.target.value)}
                  placeholder="0x..."
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
                />
              </div>
            )}

            <div className="flex flex-col sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirmIntent(null)}
                className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] text-sm font-medium text-[var(--text-secondary)]"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitPending(pendingConfirmIntent)}
                className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white inline-flex items-center justify-center gap-2"
              >
                <Clock className="w-4 h-4" />
                <span>Passer en état PENDING</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
