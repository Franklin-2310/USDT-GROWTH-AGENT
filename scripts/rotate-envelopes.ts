/**
 * Re-chiffre les enveloppes (clés API, chat_id Telegram) de l'ancienne clé
 * `ENVELOPE_MASTER_KEY_PREVIOUS` vers la clé courante `ENVELOPE_MASTER_KEY`.
 *
 * Procédure :
 *   1. Définir ENVELOPE_MASTER_KEY = nouvelle clé, ENVELOPE_MASTER_KEY_PREVIOUS = ancienne.
 *   2. Lancer `npm run rotate:envelopes` (ajouter --dry-run pour compter sans écrire).
 *   3. Vérifier le résultat, puis retirer ENVELOPE_MASTER_KEY_PREVIOUS.
 *
 * Sans DATABASE_URL, le serveur tourne en mémoire : rien à tourner en base.
 */
import pg from 'pg';
import { rotateSecretEnvelope, secretEnvelopeAad } from '../server/crypto.ts';

const DATABASE_URL = process.env.DATABASE_URL?.trim();
const DRY_RUN = process.argv.includes('--dry-run');

if (!DATABASE_URL) {
  console.log('[rotate] DATABASE_URL absent : stockage mémoire uniquement, rien à re-chiffrer.');
  process.exit(0);
}

if (!process.env.ENVELOPE_MASTER_KEY_PREVIOUS?.trim()) {
  console.error('[rotate] ENVELOPE_MASTER_KEY_PREVIOUS absent : définissez l’ancienne clé avant de tourner.');
  process.exit(1);
}

type Row = { store_name: string; id: string; payload: Record<string, unknown> };

type Job = {
  store: 'users' | 'exchanges' | 'realConnections' | 'custodyKeys';
  id: string;
  field: 'telegramChatIdEncrypted' | 'encryptedCredentialsRef' | 'encryptedPrivateKey';
  aad: string;
};

function jobsFor(row: Row): Job[] {
  const payload = row.payload;
  if (row.store_name === 'users' && typeof payload.telegramChatIdEncrypted === 'string') {
    return [
      {
        store: 'users',
        id: row.id,
        field: 'telegramChatIdEncrypted',
        aad: secretEnvelopeAad(row.id, 'telegram:chat_id'),
      },
    ];
  }
  if (row.store_name === 'exchanges' && typeof payload.encryptedCredentialsRef === 'string') {
    const userId = String(payload.userId ?? '');
    return [
      {
        store: 'exchanges',
        id: row.id,
        field: 'encryptedCredentialsRef',
        aad: secretEnvelopeAad(userId, `exchange:${String(payload.id ?? row.id)}`),
      },
    ];
  }
  if (row.store_name === 'realConnections' && typeof payload.encryptedCredentialsRef === 'string') {
    const userId = String(payload.userId ?? '');
    return [
      {
        store: 'realConnections',
        id: row.id,
        field: 'encryptedCredentialsRef',
        aad: secretEnvelopeAad(userId, `real:${String(payload.id ?? row.id)}`),
      },
    ];
  }
  if (row.store_name === 'custodyKeys' && typeof payload.encryptedPrivateKey === 'string') {
    const userId = String(payload.userId ?? '');
    const walletId = String(payload.walletId ?? '');
    return [
      {
        store: 'custodyKeys',
        id: row.id,
        field: 'encryptedPrivateKey',
        aad: secretEnvelopeAad(userId, `custody:evm:${walletId}`),
      },
    ];
  }
  return [];
}

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
  try {
    const { rows } = await pool.query<Row>(
      `select store_name, id, payload from app_records
        where store_name in ('users', 'exchanges', 'realConnections', 'custodyKeys')
          and (
            payload ? 'telegramChatIdEncrypted'
            or payload ? 'encryptedCredentialsRef'
            or payload ? 'encryptedPrivateKey'
          )`
    );

    let rotated = 0;
    let alreadyCurrent = 0;
    let unreadable = 0;
    let updatedRows = 0;

    for (const row of rows) {
      const jobs = jobsFor(row);
      if (jobs.length === 0) continue;
      const nextPayload = { ...row.payload };
      let rowChanged = false;

      for (const job of jobs) {
        const currentValue = nextPayload[job.field];
        if (typeof currentValue !== 'string') continue;
        const result = rotateSecretEnvelope(currentValue, job.aad);
        if (!result) {
          unreadable += 1;
          console.warn(`[rotate] illisible : ${job.store}/${job.id} (${job.field})`);
          continue;
        }
        if (result.rotated) {
          rotated += 1;
          rowChanged = true;
          if (!DRY_RUN) nextPayload[job.field] = result.envelope;
        } else {
          alreadyCurrent += 1;
        }
      }

      if (rowChanged && !DRY_RUN) {
        await pool.query(
          `update app_records set payload = $1, updated_at = now() where store_name = $2 and id = $3`,
          [JSON.stringify(nextPayload), row.store_name, row.id]
        );
        updatedRows += 1;
      }
    }

    console.log(
      `[rotate] ${DRY_RUN ? '(simulation) ' : ''}${rows.length} enregistrement(s) lu(s), ` +
        `${rotated} enveloppe(s) ${DRY_RUN ? 'à re-chiffrer' : 're-chiffrée(s)'}, ` +
        `${alreadyCurrent} déjà à jour, ${unreadable} illisible(s), ${updatedRows} ligne(s) mise(s) à jour.`
    );
    if (unreadable > 0) {
      console.error('[rotate] Des enveloppes restent illisibles : vérifiez la clé précédente avant de la retirer.');
      process.exitCode = 1;
    }
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[rotate] échec :', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
