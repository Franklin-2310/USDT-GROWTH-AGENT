/**
 * Test d'accès horizontal (IDOR) : le compte A tente d'agir sur les ressources
 * du compte B. Chaque route doit répondre 404/403 et laisser l'état de B intact.
 *
 * Prérequis : un serveur déjà lancé.
 *   npm run build && npm start          # dans un terminal
 *   IDOR_BASE_URL=http://127.0.0.1:3000 npm run test:idor
 *
 * Les comptes sont créés via /api/v1/auth/demo : aucun e-mail n'est envoyé et
 * chaque compte possède déjà un exchange, un portefeuille et des alertes.
 */
const BASE = process.env.IDOR_BASE_URL || 'http://127.0.0.1:3000';

let failures = 0;
const lines = [];

async function req(path, { token, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function record(label, ok, detail) {
  lines.push(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function expectDenied(label, result, allowed = [403, 404]) {
  record(label, allowed.includes(result.status), `HTTP ${result.status}`);
}

async function createDemoUser(label) {
  const res = await req('/api/v1/auth/demo', { method: 'POST', body: {} });
  if (res.status !== 200 || !res.json?.token) {
    throw new Error(`Création du compte ${label} impossible: HTTP ${res.status} ${res.text.slice(0, 160)}`);
  }
  return { token: res.json.token, user: res.json.user };
}

async function main() {
  const a = await createDemoUser('A');
  const b = await createDemoUser('B');

  const bExchanges = (await req('/api/v1/exchanges', { token: b.token })).json.exchanges;
  const bWallets = (await req('/api/v1/wallets', { token: b.token })).json.wallets;
  if (!bExchanges?.length || !bWallets?.length) {
    throw new Error('Le compte B n’a pas de ressource de départ (exchange/portefeuille).');
  }
  const bExchangeId = bExchanges[0].id;
  const bWalletId = bWallets[0].id;

  // Ressources supplémentaires possédées par B.
  await req('/api/v1/opportunities/opp-okx-learn-01/action', {
    token: b.token,
    method: 'POST',
    body: { action: 'FOLLOWING' },
  });
  const bMissions = (await req('/api/v1/missions', { token: b.token })).json.missions;
  const bMissionId = bMissions?.[0]?.id;
  const bMissionStatusBefore = bMissions?.[0]?.status;

  const deposit = await req('/api/v1/transfers/deposit-intents', {
    token: b.token,
    method: 'POST',
    body: { walletId: bWalletId, asset: 'USDT', network: 'Arbitrum Sepolia (Testnet)', grossAmount: 25 },
  });
  const bTransferId = deposit.json?.intent?.id ?? deposit.json?.transfer?.id ?? null;

  const bReport = (await req('/api/v1/reports', { token: b.token })).json;
  const bAlert = (bReport?.alerts ?? []).find((alert) => !alert.read) ?? null;

  const bSessions = (await req('/api/v1/auth/sessions', { token: b.token })).json.sessions;
  const bSessionId = bSessions?.[0]?.id ?? null;

  const bEventRes = await req('/api/v1/portfolio/events', {
    token: b.token,
    method: 'POST',
    body: { type: 'ADJUSTMENT', asset: 'USDT', grossAmount: 5, fee: 0, note: 'Test IDOR B', source: 'MANUAL' },
  });
  const bEventId = bEventRes.json?.event?.id ?? null;

  // ── Tentatives du compte A sur les ressources de B ──
  expectDenied('A teste l’exchange de B', await req(`/api/v1/exchanges/${bExchangeId}/test`, { token: a.token, method: 'POST', body: {} }));
  expectDenied('A synchronise l’exchange de B', await req(`/api/v1/exchanges/${bExchangeId}/sync`, { token: a.token, method: 'POST', body: {} }));
  expectDenied('A supprime l’exchange de B', await req(`/api/v1/exchanges/${bExchangeId}`, { token: a.token, method: 'DELETE' }));
  expectDenied(
    'A modifie l’allowlist du portefeuille de B',
    await req(`/api/v1/wallets/${bWalletId}/allowlist`, {
      token: a.token,
      method: 'POST',
      body: { address: '0x1111111111111111111111111111111111111111', network: 'Arbitrum Sepolia (Testnet)', label: 'intrusion' },
    })
  );

  if (bTransferId) {
    expectDenied('A soumet le transfert de B', await req(`/api/v1/transfers/${bTransferId}/submit`, { token: a.token, method: 'POST', body: { txHash: '0xdeadbeefdeadbeef' } }));
    expectDenied('A confirme le transfert de B', await req(`/api/v1/transfers/${bTransferId}/confirm`, { token: a.token, method: 'POST', body: { outcome: 'CONFIRMED' } }));
  } else {
    record('Transfert de B créé pour le test', false, `HTTP ${deposit.status} ${deposit.text.slice(0, 120)}`);
  }

  if (bMissionId) {
    expectDenied(
      'A modifie la mission de B',
      await req(`/api/v1/missions/${bMissionId}`, { token: a.token, method: 'PATCH', body: { status: 'COMPLETED' } })
    );
  } else {
    record('Mission de B créée pour le test', false, 'aucune mission');
  }

  if (bSessionId) {
    await req(`/api/v1/auth/sessions/${bSessionId}`, { token: a.token, method: 'DELETE' });
    const stillValid = await req('/api/v1/auth/me', { token: b.token });
    record('La session de B survit à une suppression venue de A', stillValid.status === 200, `HTTP ${stillValid.status}`);
  }

  if (bAlert) {
    await req(`/api/v1/alerts/${bAlert.id}/read`, { token: a.token, method: 'POST' });
    const after = (await req('/api/v1/reports', { token: b.token })).json.alerts.find((alert) => alert.id === bAlert.id);
    record('L’alerte de B reste non lue après action de A', after?.read === false, `read=${String(after?.read)}`);
  }

  if (bEventId) {
    expectDenied(
      'A compense l’écriture ledger de B',
      await req(`/api/v1/portfolio/events/${bEventId}/reverse`, {
        token: a.token,
        method: 'POST',
        body: { reason: 'Tentative IDOR' },
      })
    );
    const bLedgerAfter = (await req('/api/v1/portfolio/summary', { token: b.token })).json.ledger ?? [];
    const originalStillConfirmed = bLedgerAfter.find((l) => l.id === bEventId)?.status === 'CONFIRMED';
    const noReversal = bLedgerAfter.every((l) => l.reversalOf !== bEventId && !String(l.idempotencyKey ?? '').includes(bEventId));
    record('L’écriture de B reste confirmée et non compensée', originalStillConfirmed && noReversal);
  } else {
    record('Écriture ledger de B créée pour le test', false, `HTTP ${bEventRes.status} ${bEventRes.text.slice(0, 120)}`);
  }

  // Routes à identifiant non couvertes par les ressources DEMO de B : elles
  // doivent au minimum refuser un identifiant inconnu (404) ou un compte DEMO (403).
  expectDenied('Tick de robot sur identifiant inconnu refusé', await req('/api/v1/bots/runs/run-inexistant/tick', { token: a.token, method: 'POST', body: {} }));
  expectDenied('Arrêt de robot sur identifiant inconnu refusé', await req('/api/v1/bots/runs/run-inexistant/stop', { token: a.token, method: 'POST', body: {} }));
  expectDenied('Sortie de position simulée inconnue refusée', await req('/api/v1/capital/positions/pos-inexistante/exit', { token: a.token, method: 'POST', body: {} }));
  expectDenied('Annulation d’ordre réel inconnu refusée', await req('/api/v1/real/orders/ord-inexistant/cancel', { token: a.token, method: 'POST', body: {} }));
  expectDenied('Suppression de connexion réelle inconnue refusée', await req('/api/v1/real/connections/conn-inexistante', { token: a.token, method: 'DELETE' }));

  // ── Vérifications d'état et de listes ──
  const bExchangeStillThere = (await req('/api/v1/exchanges', { token: b.token })).json.exchanges.some((e) => e.id === bExchangeId);
  record('L’exchange de B existe toujours', bExchangeStillThere);

  const aExchanges = (await req('/api/v1/exchanges', { token: a.token })).json.exchanges;
  record('La liste de A ne contient aucun exchange de B', aExchanges.every((e) => e.id !== bExchangeId));

  const aSessions = (await req('/api/v1/auth/sessions', { token: a.token })).json.sessions;
  record('La liste de sessions de A ne contient pas celle de B', aSessions.every((s) => s.id !== bSessionId));

  if (bMissionId) {
    const missionsAfter = (await req('/api/v1/missions', { token: b.token })).json.missions;
    const mission = missionsAfter.find((m) => m.id === bMissionId);
    record('La mission de B garde son statut', mission?.status === bMissionStatusBefore, `${bMissionStatusBefore} → ${mission?.status}`);
  }

  // ── Contrôles négatifs : le propriétaire doit pouvoir agir ──
  const ownTest = await req(`/api/v1/exchanges/${bExchangeId}/test`, { token: b.token, method: 'POST', body: {} });
  record('B peut tester son propre exchange', ownTest.status === 200, `HTTP ${ownTest.status}`);

  console.log(lines.join('\n'));
  console.log(failures === 0 ? `\nIDOR: ${lines.length} contrôles passés.` : `\nIDOR: ${failures} échec(s) sur ${lines.length} contrôles.`);
  // process.exit() pendant que les sockets keep-alive de fetch se ferment
  // provoque une assertion libuv sous Windows : on laisse Node terminer seul.
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error('IDOR: exécution interrompue —', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
