#!/usr/bin/env node
/**
 * Contrôle du domaine d'envoi e-mail (phase 5).
 *
 * Vérifie, sans dépendance externe :
 *   1. que `EMAIL_FROM` utilise un domaine (pas une adresse gmail/free) ;
 *   2. l'enregistrement SPF du domaine, et la présence de l'include Brevo ;
 *   3. l'enregistrement DMARC (`_dmarc.<domaine>`) ;
 *   4. la clé DKIM Brevo (`mail._domainkey` ou `brevo._domainkey`) ;
 *   5. que le domaine est bien déclaré comme expéditeur validé dans le compte
 *      Brevo (`GET /v3/senders`).
 *
 * Les requêtes DNS utilisent le résolveur système via `node:dns` : aucun
 * binaire `dig` ou `nslookup` n'est requis, et le résultat est identique sur
 * Windows, Linux et dans un conteneur.
 *
 * Usage : npm run mail:preflight
 * Sortie : code 1 si au moins un contrôle échoue.
 */

import dns from 'node:dns/promises';
import process from 'node:process';

const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'yahoo.com', 'free.fr', 'orange.fr', 'wanadoo.fr', 'laposte.net', 'icloud.com',
]);

function parseEmailFrom(raw) {
  const value = (raw || '').trim();
  const match = value.match(/<([^>]+)>/);
  const email = (match ? match[1] : value).trim().toLowerCase();
  const at = email.lastIndexOf('@');
  return at > 0 ? { email, domain: email.slice(at + 1) } : { email: '', domain: '' };
}

/** Enregistrements TXT d'un nom, chaque entrée concaténée (TXT peut être découpé). */
async function dnsQuery(name, type = 'TXT') {
  if (type !== 'TXT') throw new Error(`type non géré : ${type}`);
  const chunks = await dns.resolveTxt(name);
  return chunks.map((parts) => parts.join(''));
}

const results = [];
function record(label, ok, detail) {
  results.push({ label, ok, detail });
}

async function main() {
  const { email, domain } = parseEmailFrom(process.env.EMAIL_FROM);
  console.log(`EMAIL_FROM = ${email || '(vide)'}`);
  if (!domain) {
    console.error('EMAIL_FROM est vide ou mal formé.');
    process.exitCode = 1;
    return;
  }

  console.log(`Domaine d'envoi : ${domain}\n`);

  if (FREE_MAIL_DOMAINS.has(domain)) {
    record('Domaine d’envoi dédié', false, `${domain} est une boîte gratuite : SPF/DKIM/DMARC ne sont pas modifiables, l’envoi sera refusé ou classé en spam. Prendre un domaine et l’authentifier dans Brevo.`);
  } else {
    record('Domaine d’envoi dédié', true, domain);
  }

  // SPF
  try {
    const txt = await dnsQuery(domain, 'TXT');
    const spf = txt.find((t) => t.startsWith('v=spf1'));
    const hasBrevo = Boolean(spf && /include:(spf\.sendinblue\.com|spf\.brevo\.com)/i.test(spf));
    record('SPF présent', Boolean(spf), spf || 'aucun enregistrement v=spf1');
    record('SPF inclut Brevo', hasBrevo, hasBrevo ? 'include Brevo trouvé' : 'ajouter include:spf.sendinblue.com');
  } catch (error) {
    record('SPF présent', false, error.message);
  }

  // DMARC
  try {
    const txt = await dnsQuery(`_dmarc.${domain}`, 'TXT');
    const dmarc = txt.find((t) => t.startsWith('v=DMARC1'));
    record('DMARC présent', Boolean(dmarc), dmarc || `aucun TXT sur _dmarc.${domain}`);
  } catch (error) {
    record('DMARC présent', false, error.message);
  }

  // DKIM Brevo (deux sélecteurs possibles selon l'installation)
  let dkimOk = false;
  for (const selector of ['mail', 'brevo']) {
    try {
      const txt = await dnsQuery(`${selector}._domainkey.${domain}`, 'TXT');
      const key = txt.find((t) => /(p=|k=)/.test(t));
      if (key) {
        dkimOk = true;
        record('DKIM Brevo', true, `${selector}._domainkey.${domain} (${key.slice(0, 40)}…)`);
        break;
      }
    } catch {
      // sélecteur absent : on essaie le suivant
    }
  }
  if (!dkimOk) record('DKIM Brevo', false, 'ni mail._domainkey ni brevo._domainkey ne répondent');

  // Compte Brevo : le domaine doit être un expéditeur validé
  const apiKey = process.env.BREVO_API_KEY?.trim();
  if (!apiKey) {
    record('Expéditeur validé dans Brevo', false, 'BREVO_API_KEY absente : impossible de vérifier');
  } else {
    try {
      const res = await fetch('https://api.brevo.com/v3/senders', {
        headers: { 'api-key': apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        record('Expéditeur validé dans Brevo', false, `HTTP ${res.status}`);
      } else {
        const body = await res.json();
        const senders = (body.senders || []).map((s) => ({
          email: String(s.email || '').toLowerCase(),
          active: Boolean(s.active),
        }));
        const own = senders.find((s) => s.email === email) || senders.find((s) => s.email.endsWith(`@${domain}`));
        record(
          'Expéditeur validé dans Brevo',
          Boolean(own && own.active),
          own ? `${own.email} (${own.active ? 'actif' : 'non vérifié'})` : `${senders.length} expéditeur(s), aucun sur @${domain}`
        );
      }
    } catch (error) {
      record('Expéditeur validé dans Brevo', false, error.message);
    }
  }

  console.log('');
  for (const r of results) {
    console.log(`${r.ok ? 'OK  ' : 'ÉCHEC'} ${r.label} — ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} contrôles réussis.`);
  if (failed.length > 0) {
    console.log('\nÉtapes Brevo : Senders, Domains & Dedicated IPs → Domains → Authenticate this domain,');
    console.log('puis copier les enregistrements DKIM/DMARC fournis chez le registrar.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Échec du contrôle :', error.message);
  process.exitCode = 1;
});
