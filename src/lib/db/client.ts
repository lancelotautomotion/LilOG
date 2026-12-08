import "server-only";
import postgres from "postgres";
import { MIGRATIONS } from "./migrations";

/* ══════════════════════════════════════════════════════════════
   DB.SYS — connexion à la base interne (Postgres, Neon via Vercel)

   La base est facultative : sans DATABASE_URL, `dbConfigured()` vaut
   false et la console fonctionne comme avant, sans les données de
   gestion (coûts d'achat…), en le disant. Rien ne casse.

   Connexion : l'URL « poolée » de Neon passe par PgBouncer en mode
   transaction, qui ne garde pas les requêtes préparées d'une requête à
   l'autre : `prepare: false`. Peu de connexions par instance : une
   fonction Vercel sert une requête à la fois.

   Le schéma se met à jour de lui-même au premier accès d'une instance
   (`ready()`), sous verrou transactionnel : deux instances qui démarrent
   ensemble n'appliquent pas deux fois la même migration.
   ══════════════════════════════════════════════════════════════ */

export type Sql = postgres.Sql;

function databaseUrl(): string | null {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
}

export function dbConfigured(): boolean {
  return databaseUrl() !== null;
}

let client: Sql | null = null;

function connect(): Sql {
  const url = databaseUrl();
  if (!url) throw new Error("Base interne non configurée (DATABASE_URL absente).");
  const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  return postgres(url, {
    max: 3,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: local ? false : "require",
    /* Les avis du serveur (« relation already exists, skipping ») ne
       disent rien d'utile ici. */
    onnotice: () => {},
  });
}

/** Verrou consultatif propre aux migrations de Lil'OG (valeur arbitraire, fixe). */
const MIGRATION_LOCK = 73_104_242;

export async function migrate(sql: Sql): Promise<number[]> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`create table if not exists schema_migrations (
      version integer primary key,
      name text not null,
      applied_at timestamptz not null default now()
    )`;
    const done = new Set(
      (await tx<{ version: number }[]>`select version from schema_migrations`).map((r) => r.version),
    );
    const applied: number[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      for (const statement of m.statements) await tx.unsafe(statement);
      await tx`insert into schema_migrations (version, name) values (${m.version}, ${m.name})`;
      applied.push(m.version);
    }
    return applied;
  });
}

let readyPromise: Promise<Sql> | null = null;

/** La base, schéma à jour. Rejette si la base n'est pas configurée ou injoignable. */
export function db(): Promise<Sql> {
  if (!readyPromise) {
    readyPromise = (async () => {
      client ??= connect();
      await migrate(client);
      return client;
    })();
    /* Un échec (base injoignable) ne doit pas condamner l'instance : le
       prochain appel réessaie. */
    readyPromise.catch(() => {
      readyPromise = null;
    });
  }
  return readyPromise;
}

/** Pour les tests : une connexion explicite, hors variables d'environnement. */
export function connectTo(url: string): Sql {
  return postgres(url, { max: 2, prepare: false, onnotice: () => {} });
}
