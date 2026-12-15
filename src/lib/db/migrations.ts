/* ══════════════════════════════════════════════════════════════
   MIGRATIONS.SQL — schéma de la couche interne de gestion

   Règles, non négociables :
   • une migration publiée ne se modifie plus jamais : on en ajoute une ;
   • uniquement des ajouts (tables, colonnes, index). Aucune
     suppression, aucun renommage, aucune réécriture de données : une
     migration destructive se décide avec l'utilisatrice, hors de ce
     fichier ;
   • chaque migration s'applique dans une transaction, sous verrou, une
     seule fois (table `schema_migrations`).

   Ce que la base contient : ce que Shopify ne sait pas. Les commandes,
   le stock et les fiches restent dans Shopify, la source de vérité du
   commerce ; ici vivent les données de gestion (coûts d'achat…), qu'aucune
   synchronisation Shopify ne vient jamais écraser.
   ══════════════════════════════════════════════════════════════ */

export interface Migration {
  version: number;
  name: string;
  statements: string[];
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "cost_entries",
    statements: [
      /* Registre des coûts d'achat, en ajout seul : une saisie ne
         s'efface ni ne se modifie, la suivante la remplace. Le coût
         courant d'une variante est sa saisie la plus récente ; l'historique
         complet reste lisible (qui, quand, combien, pourquoi). */
      `create table if not exists cost_entries (
        id bigserial primary key,
        variant_id text not null check (variant_id ~ '^[0-9]{1,20}$'),
        product_id text not null check (product_id ~ '^[0-9]{1,20}$'),
        unit_cost_cents integer not null check (unit_cost_cents >= 0),
        currency text not null default 'EUR',
        reason text not null default 'saisie' check (reason in ('saisie', 'correction', 'lot')),
        lot_id bigint,
        note text check (note is null or length(note) <= 200),
        recorded_by text not null,
        recorded_at timestamptz not null default now()
      )`,
      `create index if not exists cost_entries_variant_idx on cost_entries (variant_id, recorded_at desc, id desc)`,
      `create index if not exists cost_entries_product_idx on cost_entries (product_id)`,
    ],
  },
  {
    version: 2,
    name: "purchase_lots",
    statements: [
      /* Lot d'achat : un prix payé (plus des frais) pour plusieurs pièces,
         réparti en coûts unitaires. Le lot et sa répartition ne se
         modifient pas ; un coût se corrige ensuite pièce par pièce. */
      `create table if not exists purchase_lots (
        id bigserial primary key,
        label text not null check (length(label) between 1 and 80),
        supplier text check (supplier is null or length(supplier) <= 80),
        purchased_on date not null,
        total_cents integer not null check (total_cents >= 0),
        fees_cents integer not null default 0 check (fees_cents >= 0),
        allocation text not null check (allocation in ('equal', 'price')),
        note text check (note is null or length(note) <= 200),
        created_by text not null,
        created_at timestamptz not null default now()
      )`,
      /* Une pièce n'appartient qu'à un lot. */
      `create table if not exists purchase_lot_items (
        lot_id bigint not null references purchase_lots (id),
        variant_id text not null unique check (variant_id ~ '^[0-9]{1,20}$'),
        product_id text not null check (product_id ~ '^[0-9]{1,20}$'),
        allocated_cents integer not null check (allocated_cents >= 0),
        primary key (lot_id, variant_id)
      )`,
      `alter table cost_entries add constraint cost_entries_lot_fk foreign key (lot_id) references purchase_lots (id)`,
    ],
  },
  {
    version: 3,
    name: "tasks",
    statements: [
      /* Tâches : automatiques (une par signalement, clé « règle:pièce »,
         unique : jamais deux fois la même) et manuelles. On ne supprime
         rien : une tâche se ferme, s'ignore ou se rouvre. */
      `create table if not exists tasks (
        id bigserial primary key,
        key text not null unique check (length(key) between 1 and 120),
        kind text not null check (kind in ('auto', 'manual')),
        rule text check (rule is null or length(rule) <= 40),
        product_id text check (product_id is null or product_id ~ '^[0-9]{1,20}$'),
        variant_id text check (variant_id is null or variant_id ~ '^[0-9]{1,20}$'),
        title text not null check (length(title) between 1 and 300),
        detail text check (detail is null or length(detail) <= 500),
        priority smallint not null default 2 check (priority between 1 and 3),
        due_on date,
        status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
        created_by text not null,
        created_at timestamptz not null default now(),
        resolved_by text,
        resolved_at timestamptz,
        reopened integer not null default 0 check (reopened >= 0)
      )`,
      `create index if not exists tasks_status_idx on tasks (kind, status)`,
    ],
  },
  {
    version: 4,
    name: "webhooks",
    statements: [
      /* Journal des webhooks Shopify : dédoublonnage (une livraison
         répétée garde le même identifiant d'événement) et santé. Aucun
         corps n'est conservé : une commande contient des données
         personnelles. */
      `create table if not exists webhook_events (
        event_id text primary key check (length(event_id) between 1 and 100),
        topic text not null check (length(topic) between 1 and 61),
        resource_id text check (resource_id is null or resource_id ~ '^[0-9]{1,20}$'),
        triggered_at timestamptz,
        received_at timestamptz not null default now(),
        status text not null check (status in ('pending', 'processing', 'done', 'failed', 'ignored')),
        detail text check (detail is null or length(detail) <= 300),
        processed_at timestamptz
      )`,
      `create index if not exists webhook_events_received_idx on webhook_events (received_at)`,
      `create index if not exists webhook_events_open_idx on webhook_events (status)
        where status in ('pending', 'processing')`,
      /* Dernier changement signalé par Shopify, par périmètre : un cache
         plus ancien est périmé, sur toutes les instances. */
      `create table if not exists sync_state (
        scope text primary key check (scope in ('catalogue', 'orders')),
        changed_at timestamptz not null
      )`,
    ],
  },
  {
    version: 5,
    name: "webhook_rejections",
    statements: [
      /* Livraisons Shopify refusées (signature, boutique), par motif :
         sans cette trace, un webhook refusé ressemble à un webhook
         jamais envoyé. Ni corps ni en-tête n'est conservé. */
      `create table if not exists webhook_rejections (
        reason text primary key check (reason in ('signature', 'shop')),
        total integer not null default 0 check (total >= 0),
        last_at timestamptz not null,
        last_topic text check (last_topic is null or length(last_topic) between 1 and 61)
      )`,
    ],
  },
  {
    version: 6,
    name: "webhook_rejections_detail",
    statements: [
      /* Domaines myshopify reçu et attendu d'un refus « boutique » :
         ni secret ni donnée cliente, et sans eux le refus est opaque. */
      `alter table webhook_rejections add column if not exists detail text
        check (detail is null or length(detail) <= 200)`,
    ],
  },
];
