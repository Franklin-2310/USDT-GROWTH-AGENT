import crypto from 'node:crypto';
import type { ReconciliationItem, ReconciliationReport, UserProfile } from '../src/types/domain.ts';
import { computePortfolioSummary } from './engines.ts';
import { saveStore, store } from './store.ts';

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function hoursSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return (Date.now() - ms) / 3600_000;
}

/**
 * Construit un rapport de réconciliation sans modifier les montants.
 *
 * Il vérifie : l'arithmétique du capital confirmé, l'unicité des clés
 * d'idempotence, l'intégrité des écritures compensatoires, la fraîcheur des
 * synchronisations exchange, le statut estimé des wallets et les transferts
 * en attente. Un écart est signalé, jamais corrigé en silence.
 */
export async function buildReconciliationReport(user: UserProfile): Promise<ReconciliationReport> {
  const summary = await computePortfolioSummary(user);
  const userLedger = store.ledger.filter((l) => l.userId === user.id);
  const userRewards = store.rewards.filter((r) => r.userId === user.id);
  const userExchanges = store.exchanges.filter((e) => e.userId === user.id);
  const userWallets = store.wallets.filter((w) => w.userId === user.id);
  const userTransfers = store.transfers.filter((t) => t.userId === user.id);

  const items: ReconciliationItem[] = [];

  const manualLedgerDelta = userLedger
    .filter(
      (l) =>
        l.status === 'CONFIRMED' &&
        l.source === 'MANUAL' &&
        ['INITIAL_CAPITAL', 'DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT', 'REVERSAL'].includes(l.type)
    )
    .reduce((acc, item) => acc + item.netAmount, 0);
  const confirmedRewards = userRewards
    .filter((r) => r.status === 'CONFIRMED')
    .reduce((acc, r) => acc + r.netAmountUsdt, 0);
  const fees = userLedger
    .filter((l) => l.status === 'CONFIRMED' && l.type === 'FEE')
    .reduce((acc, l) => acc + Math.abs(l.fee || l.netAmount), 0);
  const exchangeCapital = userExchanges
    .filter((e) => e.status === 'CONNECTED')
    .reduce((acc, e) => acc + e.syncedCapitalUsdt, 0);
  const walletCapital = userWallets.reduce((acc, w) => acc + w.balanceUsdt, 0);

  const ledgerCapitalUsdt = round4(manualLedgerDelta + confirmedRewards - fees);
  const externalCapitalUsdt = round4(exchangeCapital + walletCapital);
  const recomputed = round4(ledgerCapitalUsdt + externalCapitalUsdt);
  const differenceUsdt = round4(recomputed - summary.confirmedCapitalUsdt);

  items.push({
    id: 'arithmetic',
    label: 'Arithmétique du capital confirmé',
    status: Math.abs(differenceUsdt) < 0.0001 ? 'OK' : 'GAP',
    internalValue: `${recomputed} USDT`,
    externalValue: `${summary.confirmedCapitalUsdt} USDT`,
    detail:
      Math.abs(differenceUsdt) < 0.0001
        ? 'Le capital confirmé est recalculé à l’identique depuis le ledger, les récompenses, les exchanges et les wallets.'
        : `Écart de ${differenceUsdt} USDT entre le recalcul et le résumé affiché.`,
  });

  const seenKeys = new Set<string>();
  const duplicates = new Set<string>();
  for (const event of userLedger) {
    if (seenKeys.has(event.idempotencyKey)) duplicates.add(event.idempotencyKey);
    seenKeys.add(event.idempotencyKey);
  }
  items.push({
    id: 'idempotence',
    label: 'Unicité des écritures (idempotence)',
    status: duplicates.size === 0 ? 'OK' : 'GAP',
    internalValue: `${userLedger.length} écriture(s)`,
    externalValue: `${duplicates.size} doublon(s)`,
    detail:
      duplicates.size === 0
        ? 'Aucune clé d’idempotence répétée.'
        : `Clés répétées : ${[...duplicates].slice(0, 5).join(', ')}.`,
  });

  const reversals = userLedger.filter((l) => l.reversesEventId);
  const reversedIds = new Set<string>();
  const badReversals: string[] = [];
  for (const reversal of reversals) {
    if (reversedIds.has(reversal.reversesEventId!)) badReversals.push(`double annulation de ${reversal.reversesEventId}`);
    reversedIds.add(reversal.reversesEventId!);
    const original = userLedger.find((l) => l.id === reversal.reversesEventId);
    if (!original) badReversals.push(`original introuvable pour ${reversal.id}`);
    else if (Math.abs(original.netAmount + reversal.netAmount) > 0.0001) {
      badReversals.push(`montant compensatoire différent de l’original ${original.id}`);
    }
  }
  items.push({
    id: 'reversals',
    label: 'Écritures compensatoires',
    status: badReversals.length === 0 ? 'OK' : 'GAP',
    internalValue: `${reversals.length} compensation(s)`,
    externalValue: badReversals.length === 0 ? 'cohérentes' : `${badReversals.length} anomalie(s)`,
    detail: badReversals.length === 0 ? 'Chaque compensation annule exactement une écriture originale, sans modification de l’original.' : badReversals.join('; '),
  });

  for (const exchange of userExchanges) {
    const age = hoursSince(exchange.lastSyncAtUtc);
    const connected = exchange.status === 'CONNECTED';
    let status: ReconciliationItem['status'] = 'OK';
    let detail = `Dernière synchronisation il y a ${age === null ? 'plus de 24 h (jamais)' : `${Math.round(age)} h`}.`;
    if (!connected) {
      status = exchange.syncedCapitalUsdt > 0 ? 'GAP' : 'WARNING';
      detail = `Connexion ${exchange.status} : ${exchange.errorMessage ?? 'reconnexion requise'}.`;
    } else if (age === null || age > 24) {
      status = 'WARNING';
      detail = age === null ? 'Jamais synchronisé : solde exchange non daté.' : `Dernière synchronisation ancienne (${Math.round(age)} h).`;
    }
    items.push({
      id: `exchange:${exchange.id}`,
      label: `Exchange ${exchange.providerName} (${exchange.label})`,
      status,
      internalValue: `${exchange.syncedCapitalUsdt} USDT`,
      externalValue: exchange.lastSyncAtUtc ? `synchro ${exchange.lastSyncAtUtc}` : 'aucune preuve datée',
      detail,
    });
  }

  for (const wallet of userWallets) {
    const verifiedOnChain = wallet.balanceSource === 'ONCHAIN_VERIFIED' && !wallet.isDemo;
    const estimated = !verifiedOnChain;
    items.push({
      id: `wallet:${wallet.id}`,
      label: `Wallet ${wallet.label}`,
      status: estimated ? 'WARNING' : 'OK',
      internalValue: `${wallet.balanceUsdt} USDT${estimated ? ' (estimé)' : ' (lu on-chain)'}`,
      externalValue: wallet.isDemo
        ? 'démo / testnet'
        : verifiedOnChain
          ? 'lecture on-chain RPC'
          : 'non vérifié on-chain',
      detail: verifiedOnChain
        ? 'Solde lu on-chain via RPC (wallet en garde EVM) : preuve de détention vérifiée.'
        : estimated
          ? 'Solde estimé ou de démonstration : il n’est pas une preuve de détention on-chain.'
          : 'Solde issu des écritures du ledger, sans lecture on-chain du wallet.',
    });
  }

  const now = Date.now();
  for (const transfer of userTransfers) {
    if (transfer.state !== 'PENDING') continue;
    const updatedMs = Date.parse(transfer.updatedAtUtc);
    const ageHours = Number.isFinite(updatedMs) ? (now - updatedMs) / 3600_000 : 0;
    const tooOld = ageHours > 24;
    items.push({
      id: `transfer:${transfer.id}`,
      label: `Transfert ${transfer.direction} ${transfer.asset}`,
      status: tooOld ? 'GAP' : 'WARNING',
      internalValue: `${transfer.netAmount} ${transfer.asset} en attente`,
      externalValue: transfer.txHash ?? 'sans hash',
      detail: tooOld
        ? `En attente depuis ${Math.round(ageHours)} h : vérification ou action nécessaire.`
        : `En attente de confirmations (${transfer.confirmations}/${transfer.requiredConfirmations}).`,
    });
  }

  if (summary.priceStale) {
    items.push({
      id: 'prices',
      label: 'Fraîcheur des prix',
      status: 'WARNING',
      internalValue: summary.priceSource,
      externalValue: summary.priceTimestampUtc,
      detail: 'Prix de valorisation anciens : les montants en USDT restent valables, les conversions locales peuvent être partielles.',
    });
  }

  const hasGap = items.some((item) => item.status === 'GAP');
  const hasWarning = items.some((item) => item.status === 'WARNING');
  const report: ReconciliationReport = {
    id: `rec-${crypto.randomUUID()}`,
    userId: user.id,
    createdAtUtc: new Date().toISOString(),
    status: hasGap ? 'GAP' : hasWarning ? 'PARTIAL' : 'OK',
    confirmedCapitalUsdt: summary.confirmedCapitalUsdt,
    ledgerCapitalUsdt,
    externalCapitalUsdt,
    differenceUsdt,
    priceStale: summary.priceStale,
    items,
    isDemo: user.isDemo,
  };

  store.reconciliations.unshift(report);
  const mine = store.reconciliations.filter((r) => r.userId === user.id);
  if (mine.length > 20) {
    const excess = new Set(mine.slice(20).map((r) => r.id));
    store.reconciliations = store.reconciliations.filter((r) => !excess.has(r.id));
  }
  saveStore();
  return report;
}
