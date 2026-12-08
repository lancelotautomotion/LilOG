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
];
