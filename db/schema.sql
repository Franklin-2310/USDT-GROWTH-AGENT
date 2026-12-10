-- ============================================================
-- Schéma de persistance — migration 001
-- Appliqué au démarrage par server/db.ts (idempotent).
-- ============================================================

-- Entités applicatives : une ligne par enregistrement, payload JSONB.
-- Le modèle applicatif reste en mémoire (cache de travail) ; cette table
-- assure la durabilité et permet les requêtes par utilisateur.
create table if not exists app_records (
  store_name text not null,
  id          text not null,
  user_id     text,
  payload     jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (store_name, id)
);

create index if not exists app_records_user_idx
  on app_records (store_name, user_id);

-- Unicité de l'e-mail insensible à la casse : la contrainte vit en base,
-- pas seulement dans la logique applicative.
create unique index if not exists app_users_email_unique
  on app_records (lower(payload ->> 'email'))
  where store_name = 'users';

-- Journal d'audit : colonnes réelles et index, en append-only.
-- Les entrées sont immuables (on conflict do nothing).
create table if not exists audit_events (
  id           text primary key,
  user_id      text not null,
  actor_masked text not null,
  action       text not null,
  result       text not null check (result in ('SUCCESS', 'REJECTED', 'ERROR')),
  detail       text not null,
  created_at   timestamptz not null default now()
);

create index if not exists audit_events_user_idx
  on audit_events (user_id, created_at desc);

create index if not exists audit_events_recent_idx
  on audit_events (created_at desc);

create table if not exists schema_migrations (
  version    text primary key,
  applied_at timestamptz not null default now()
);
