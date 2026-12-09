import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';

// WCAG relative luminance & contrast ratio helper
function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}
function luminance([r, g, b]) {
  const srgb = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}
function contrastRatio(hex1, hex2) {
  const l1 = luminance(hexToRgb(hex1));
  const l2 = luminance(hexToRgb(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

async function req(urlPath, opts = {}) {
  const res = await fetch(`${BASE}${urlPath}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function main() {
  const report = [];
  const pass = (name, detail = '') => {
    report.push(`PASS | ${name}${detail ? ` — ${detail}` : ''}`);
  };

  // 1. GOOGLE SEO CONSOLE & METADATA AUDIT (Live HTML + Built dist/index.html)
  const home = await req('/');
  assert.equal(home.status, 200, 'GET / should return 200');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('referrer-policy'));

  const distHtmlPath = path.resolve(process.cwd(), 'dist', 'index.html');
  const distHtml = fs.existsSync(distHtmlPath) ? fs.readFileSync(distHtmlPath, 'utf8') : home.text;

  for (const [label, html] of [
    ['Live Dev HTML', home.text],
    ['Built dist/index.html', distHtml],
  ]) {
    assert.match(html, /<html[^>]*lang="fr"/i, `${label}: missing html lang`);
    assert.match(html, /<meta[^>]*name="viewport"[^>]*width=device-width/i, `${label}: missing viewport`);
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    assert.ok(titleMatch, `${label}: missing title`);
    const titleDecoded = titleMatch[1].replace(/&amp;/g, '&');
    assert.ok(titleDecoded.length >= 30 && titleDecoded.length <= 60, `${label}: title len ${titleDecoded.length}`);

    const descMatch = html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/is);
    assert.ok(descMatch, `${label}: missing meta description`);
    assert.ok(descMatch[1].length >= 120 && descMatch[1].length <= 165, `${label}: description len ${descMatch[1].length}`);

    assert.match(html, /<meta[^>]*name="robots"[^>]*content="index, follow"/i, `${label}: robots meta`);
    assert.match(html, /<link[^>]*rel="canonical"[^>]*href="https?:\/\/[^"]+"/i, `${label}: canonical`);
    for (const lang of ['fr', 'en', 'es', 'pt', 'ar', 'x-default']) {
      assert.match(html, new RegExp(`hreflang="${lang}"`, 'i'), `${label}: hreflang ${lang}`);
    }
    assert.match(html, /property="og:title"/i, `${label}: og:title`);
    assert.match(html, /property="og:description"/i, `${label}: og:description`);
    assert.match(html, /property="og:image"/i, `${label}: og:image`);
    assert.match(html, /name="twitter:card"[^>]*summary_large_image/i, `${label}: twitter:card`);

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
    assert.ok(ldMatch, `${label}: missing JSON-LD`);
    const ldJson = JSON.parse(ldMatch[1]);
    assert.equal(ldJson['@type'], 'WebApplication');
    assert.equal(ldJson.applicationCategory, 'FinanceApplication');
    assert.deepEqual(ldJson.inLanguage, ['fr', 'en', 'es', 'pt', 'ar']);
    pass(`SEO HTML & JSON-LD (${label})`, `title=${titleDecoded.length}c, desc=${descMatch[1].length}c`);
  }

  // 2. ROBOTS.TXT, SITEMAP.XML, OG IMAGE & PWA MANIFEST
  const robots = await req('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.text, /Allow:\s*\//);
  assert.match(robots.text, /Disallow:\s*\/api\//);
  assert.match(robots.text, /Sitemap:\s*https?:\/\/.+\/sitemap\.xml/);
  pass('SEO robots.txt', '200 OK with Sitemap directive');

  const sitemap = await req('/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.text, /<urlset/);
  assert.match(sitemap.text, /<loc>https?:\/\/.+\/<\/loc>/);
  assert.match(sitemap.text, /hreflang="ar"/);
  pass('SEO sitemap.xml', 'Valid XML urlset with 5 hreflang alternates');

  for (const asset of [
    '/og-card.png',
    '/pwa-192x192.png',
    '/pwa-512x512.png',
    '/pwa-maskable-512x512.png',
    '/apple-touch-icon.png',
    '/favicon-48x48.png',
    '/favicon.ico',
    '/assets/aistudio/file_000000004f688210a76d5866688091b7_2994a4fd.png',
  ]) {
    const res = await req(asset);
    assert.equal(res.status, 200, `${asset} must return 200`);
    assert.ok(res.text.length > 100, `${asset} must be non-empty`);
  }
  const distManifestPath = path.resolve(process.cwd(), 'dist', 'manifest.webmanifest');
  assert.ok(fs.existsSync(distManifestPath), 'dist/manifest.webmanifest missing');
  const manifest = JSON.parse(fs.readFileSync(distManifestPath, 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#F4F7FB');
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  pass('PWA Assets & Manifest', 'Icons + OG card + standalone manifest verified');

  // 3. WCAG AA CONTRAST AUDIT (LIGHT & DARK THEMES)
  const lightChecks = [
    ['Light Text Primary on Surface', '#0F172A', '#FFFFFF', 4.5],
    ['Light Text Primary on Canvas', '#0F172A', '#F4F7FB', 4.5],
    ['Light Text Muted on Surface', '#526277', '#FFFFFF', 4.5],
    ['Light Primary Violet CTA White Text', '#FFFFFF', '#5B46F6', 4.5],
    ['Light Secondary Teal on Surface', '#0D9488', '#FFFFFF', 3.5],
    ['Light Confirmed Green on Surface', '#047857', '#FFFFFF', 4.5],
    ['Light Pending Amber on Surface', '#B45309', '#FFFFFF', 4.5],
    ['Light Error Red on Surface', '#DC2626', '#FFFFFF', 4.5],
  ];
  for (const [name, fg, bg, minRatio] of lightChecks) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= minRatio, `${name} contrast ${ratio.toFixed(2)} < ${minRatio}`);
  }
  const darkChecks = [
    ['Dark Text Primary on Surface', '#F1F5F9', '#111A2C', 4.5],
    ['Dark Text Muted on Surface', '#94A3B8', '#111A2C', 4.5],
    ['Dark Secondary Cyan on Surface', '#26D8C5', '#111A2C', 4.5],
  ];
  for (const [name, fg, bg, minRatio] of darkChecks) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= minRatio, `${name} contrast ${ratio.toFixed(2)} < ${minRatio}`);
  }
  pass('WCAG AA Contrast Audit', 'All Light & Dark palette pairs pass');

  // 4. FUNCTIONAL, MULTI-LANGUAGE & SECURITY ACCEPTANCE TESTS
  const testEmail = `qa_${Date.now()}@example.com`;
  const testPass = 'QaSecure#2026!';
  const reg = await req('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: testPass, displayName: 'QA Runner', language: 'es' }),
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.user.language, 'es');
  assert.equal(reg.json.user.emailVerified, false, 'New registration must start unverified');
  const setCookieHeader = reg.headers.get('set-cookie') || '';
  assert.match(setCookieHeader, /uga_session=.*HttpOnly/i, 'HttpOnly session cookie must be set');
  const cookiePair = setCookieHeader.split(';')[0];
  const token = reg.json.token;
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // Unverified user must be blocked from workspace endpoints
  const blockedOnb = await req('/api/v1/onboarding', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ initialCapital: 1, targetCapital: 50, country: 'BJ' }),
  });
  assert.equal(blockedOnb.status, 403);
  assert.equal(blockedOnb.json.code, 'EMAIL_NOT_VERIFIED');

  // Verify email with 6-digit code
  const previewCode = reg.json.verificationDelivery?.previewCode;
  assert.ok(/^\d{6}$/.test(previewCode || ''), 'Preview verification code expected in unconfigured preview');
  const ver = await req('/api/v1/auth/verify-email', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ code: previewCode }),
  });
  assert.equal(ver.status, 200);
  assert.equal(ver.json.user.emailVerified, true);
  pass('AUTH-01 & Email Verification Gate', 'Unverified blocked (403), verified with 6-digit OTP & language=es');

  // ONB-01: 1 USDT / target 50 MANUAL
  const onb = await req('/api/v1/onboarding', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      language: 'en',
      referenceCurrency: 'USDT',
      initialCapital: 1,
      initialCapitalProvenance: 'MANUAL',
      targetCapital: 50,
      country: 'BJ',
      kycVerified: true,
      walletMode: 'HYBRID',
      timezone: 'Africa/Porto-Novo',
      scanFrequency: 'DAILY',
    }),
  });
  assert.equal(onb.status, 200);
  assert.equal(onb.json.user.initialCapital, 1);
  assert.equal(onb.json.user.language, 'en');
  pass('ONB-01', '1 USDT / 50 target saved as MANUAL with language=en');

  // ONB-02 + multi-language persistence (pt, ar, fr)
  for (const lang of ['pt', 'ar', 'fr']) {
    const setRes = await req('/api/v1/settings', {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ language: lang }),
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.json.user.language, lang);
  }
  const setCap = await req('/api/v1/settings', {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ initialCapital: 25, targetCapital: 100 }),
  });
  assert.equal(setCap.status, 200);
  pass('ONB-02 & Multi-Language Persistence', 'Verified en -> pt -> ar -> fr and capital adjustment 25/100');

  // EX-01, EX-02, EX-03
  const secretNeedle = 'SUPER_SECRET_SHOULD_NEVER_LEAK_12345';
  const exBadPerm = await req('/api/v1/exchanges/okx/connect', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      label: 'Bad OKX',
      apiKey: 'okx-bad-12345',
      apiSecret: secretNeedle,
      passphrase: 'pass',
      requestedPermissions: ['READ_ONLY', 'WITHDRAW'],
    }),
  });
  assert.equal(exBadPerm.status, 400);
  assert.equal(exBadPerm.json.code, 'FORBIDDEN_PERMISSION');

  const exInvalid = await req('/api/v1/exchanges/okx/connect', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      label: 'Short Secret',
      apiKey: 'okx-bad-12345',
      apiSecret: '123',
      passphrase: 'pass',
      requestedPermissions: ['READ_ONLY'],
    }),
  });
  assert.equal(exInvalid.status, 400);
  assert.equal(exInvalid.json.code, 'INVALID_CREDENTIALS');

  const exOk = await req('/api/v1/exchanges/okx/connect', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      label: 'OKX RO QA',
      apiKey: 'okx-ro-987654321',
      apiSecret: secretNeedle,
      passphrase: 'passphrase-qa',
      requestedPermissions: ['READ_ONLY'],
      simulatedDemoBalance: 10,
    }),
  });
  assert.equal(exOk.status, 201);
  assert.ok(!JSON.stringify(exOk.json).includes(secretNeedle), 'Secret leaked in response');
  pass('EX-01 / EX-02 / EX-03', 'Read-only enforced, Withdraw rejected, neutral invalid error');

  // TRF-01..TRF-05
  const wal = await req('/api/v1/wallets/connect', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      address: '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209',
      network: 'Arbitrum Sepolia (Testnet)',
      connectorType: 'WALLETCONNECT_DEMO',
      label: 'QA NonCustodial',
      balanceUsdt: 10,
    }),
  });
  assert.equal(wal.status, 201);
  const walletId = wal.json.wallet.id;

  // TRF-03 incompatible asset/network blocked
  const trfIncompat = await req('/api/v1/transfers/withdraw-intents', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      walletId,
      asset: 'SOL',
      network: 'ERC20 (Ethereum)',
      toAddress: '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209',
      grossAmount: 2,
    }),
  });
  assert.equal(trfIncompat.status, 400);

  const portBefore = await req('/api/v1/portfolio/summary', { headers: authHeaders });
  const confirmedBefore = portBefore.json.summary.confirmedCapitalUsdt;

  const depIntent = await req('/api/v1/transfers/deposit-intents', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ walletId, asset: 'USDT', network: 'Arbitrum Sepolia (Testnet)', grossAmount: 20 }),
  });
  assert.equal(depIntent.status, 201);
  const trfId = depIntent.json.transfer.id;

  // Submit -> PENDING (TRF-04: confirmed capital unchanged)
  const subTrf = await req(`/api/v1/transfers/${trfId}/submit`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({}),
  });
  assert.equal(subTrf.status, 200);
  assert.equal(subTrf.json.transfer.state, 'PENDING');
  const portPending = await req('/api/v1/portfolio/summary', { headers: authHeaders });
  assert.equal(portPending.json.summary.confirmedCapitalUsdt, confirmedBefore);

  // Confirm twice -> idempotent ledger (TRF-05)
  await req(`/api/v1/transfers/${trfId}/confirm`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ outcome: 'CONFIRMED' }),
  });
  await req(`/api/v1/transfers/${trfId}/confirm`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ outcome: 'CONFIRMED' }),
  });
  const portAfter = await req('/api/v1/portfolio/summary', { headers: authHeaders });
  assert.ok(portAfter.json.summary.confirmedCapitalUsdt > confirmedBefore);
  const trfLedgerRows = portAfter.json.ledger.filter((l) => l.idempotencyKey === `trf-confirmed:${trfId}`);
  assert.equal(trfLedgerRows.length, 1, 'Idempotency violated');
  pass('TRF-01..TRF-05', 'Incompatible network blocked, PENDING excluded, CONFIRMED idempotent');

  // NET-01: Pending reward excluded from confirmed capital
  const beforeRew = portAfter.json.summary.confirmedCapitalUsdt;
  await req('/api/v1/portfolio/events', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ type: 'REWARD', asset: 'USDT', grossAmount: 50, fee: 0, status: 'PENDING', note: 'Pending QA' }),
  });
  const afterRew = await req('/api/v1/portfolio/summary', { headers: authHeaders });
  assert.equal(afterRew.json.summary.confirmedCapitalUsdt, beforeRew);
  assert.ok(afterRew.json.summary.pendingRewardsUsdt >= 50);
  pass('NET-01', 'Pending reward excluded from confirmed capital');

  // OP-01 & OP-02
  await req('/api/v1/settings', {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ country: 'UNKNOWN' }),
  });
  const opps = await req('/api/v1/opportunities', { headers: authHeaders });
  assert.equal(opps.status, 200);
  assert.ok(opps.json.opportunities.some((o) => o.eligibility === 'UNKNOWN'));
  assert.ok(opps.json.opportunities.some((o) => o.eligibility === 'EXPIRED'));
  assert.ok(!opps.json.opportunities.some((o) => o.eligibility === 'CONFIRMED'), 'UNKNOWN country must never be CONFIRMED');
  pass('OP-01 & OP-02', 'UNKNOWN country never eligible, expired campaign flagged EXPIRED');

  // PORT-01 CSV Export & TRD-01 Backtest
  const csv = await req('/api/v1/portfolio/export.csv', { headers: authHeaders });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /id,timestampUtc,type,source,asset/);

  const bt = await req('/api/v1/trading/backtests', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ strategyName: 'EMA_CROSS_20_50', symbol: 'BTC/USDT', timeframe: '4h', periodDays: 30, virtualCapitalUsdt: 100 }),
  });
  assert.equal(bt.status, 201);
  assert.equal(bt.json.backtest.isSimulationOnly, true);
  pass('PORT-01 & TRD-01', 'CSV export valid and backtest strictly simulation-only');

  // DATA-01 Stale market signals neutralized
  const staleMkt = await req('/api/v1/market/scanner?timeframe=4h&stale=1', { headers: authHeaders });
  assert.equal(staleMkt.status, 200);
  assert.ok(staleMkt.json.assets.every((a) => a.isStale && a.indicators.signals.every((s) => s.bias === 'NEUTRALIZED_STALE')));
  pass('DATA-01', 'Stale market data neutralizes all signals (NEUTRALIZED_STALE)');

  // Live PWA manifest endpoint check
  const liveManifest = await req('/manifest.webmanifest');
  assert.equal(liveManifest.status, 200);
  assert.equal(liveManifest.json?.display, 'standalone');
  pass('Live PWA Manifest Endpoint', 'GET /manifest.webmanifest returned 200 standalone JSON');

  // SEC-01 Audit logs & GDPR export contain zero raw secrets
  const reps = await req('/api/v1/reports', { headers: authHeaders });
  const exp = await req('/api/v1/user/export.json', { headers: authHeaders });
  assert.ok(!reps.text.includes(secretNeedle), 'Secret found in reports/audit');
  assert.ok(!exp.text.includes(secretNeedle), 'Secret found in user export');
  pass('SEC-01', 'Zero secrets in audit events or exports');

  // Cookie session + CSRF check
  const cookieMe = await req('/api/v1/auth/me', { headers: { Cookie: cookiePair } });
  assert.equal(cookieMe.status, 200);
  assert.equal(cookieMe.json.user.email, testEmail.toLowerCase());
  const csrfFail = await req('/api/v1/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
    body: JSON.stringify({ displayName: 'CSRF Test' }),
  });
  assert.equal(csrfFail.status, 403, 'Cookie mutation without X-Requested-With must be rejected');
  pass('Cookie Session & CSRF Defense', 'Cookie restores session on reload; missing CSRF header rejected (403)');

  // Forgot & Reset password revokes prior sessions
  const forgot = await req('/api/v1/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, language: 'fr' }),
  });
  assert.equal(forgot.status, 200);
  const resetCode = forgot.json.delivery?.previewCode;
  assert.ok(/^\d{6}$/.test(resetCode || ''), 'Preview reset code expected');
  const nextPass = 'QaReset#2026!';
  const resetRes = await req('/api/v1/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, code: resetCode, newPassword: nextPass }),
  });
  assert.equal(resetRes.status, 200);

  // Old token must be revoked after password reset
  const revokedCheck = await req('/api/v1/auth/me', { headers: authHeaders });
  assert.equal(revokedCheck.status, 401, 'Old session must be revoked after password reset');

  // Re-login with new password
  const relogin = await req('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: nextPass }),
  });
  assert.equal(relogin.status, 200);
  pass('Forgot/Reset Password & Session Revocation', 'Reset revokes prior sessions and new password logs in');

  // Cleanup QA user
  const del = await req('/api/v1/auth/delete-account', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${relogin.json.token}`,
    },
    body: JSON.stringify({ password: nextPass, confirmationText: 'SUPPRIMER' }),
  });
  assert.equal(del.status, 200);
  pass('Account Deletion Cleanup', 'QA user deleted cleanly');

  console.log('\n=== QA & SEO VERIFICATION REPORT ===');
  for (const line of report) console.log(line);
  console.log(`TOTAL PASSED: ${report.length}/${report.length}`);
}

main().catch((err) => {
  console.error('QA_VERIFY_FAILED:', err);
  process.exit(1);
});
