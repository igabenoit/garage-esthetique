import pg from "pg";

const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,40}$/;
export const SCHEMA = process.env.APP_DB_SCHEMA || "esthetique";
if (!SCHEMA_RE.test(SCHEMA)) throw new Error("APP_DB_SCHEMA invalide");

/** Nom de table qualifié par le schéma privé. */
export const t = (name) => `${SCHEMA}.${name}`;

/**
 * Base PostgreSQL (Supabase via le pooler). Interface commune :
 *   query(text, params) -> { rows }
 *   tx(async (client) => …) -> résultat, en transaction
 */
export function createPgDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error("DATABASE_URL manquant");
  const local = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DB_POOL_MAX || 3),
    idleTimeoutMillis: 10_000,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  return {
    query: (text, params) => pool.query(text, params),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({ query: (text, params) => client.query(text, params) });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    end: () => pool.end(),
  };
}

/** Base PGlite en mémoire pour les tests et l'essai local sans PostgreSQL. */
export async function createPgliteDatabase(dataDir) {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(dataDir);
  await db.waitReady;
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };
  return {
    query: (text, params) => serial(() => (params?.length ? db.query(text, params) : db.exec(text).then((r) => r.at(-1) || { rows: [] }))),
    tx: (fn) => serial(() => db.transaction((tx) => fn({ query: (text, params) => (params?.length ? tx.query(text, params) : tx.exec(text).then((r) => r.at(-1) || { rows: [] })) }))),
    end: () => db.close(),
  };
}

const MIGRATION = `
CREATE TABLE IF NOT EXISTS ${t("members")}(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  name_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${t("products")}(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  brand TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Autre',
  unit TEXT NOT NULL DEFAULT 'ml' CHECK (unit IN ('ml','g','unité')),
  container_size NUMERIC(12,2) CHECK (container_size IS NULL OR container_size > 0),
  usage_notes TEXT NOT NULL DEFAULT '',
  dilutions JSONB NOT NULL DEFAULT '[]',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES ${t("members")}(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${t("stock")}(
  product_id UUID NOT NULL REFERENCES ${t("products")}(id),
  member_id UUID NOT NULL REFERENCES ${t("members")}(id),
  quantity NUMERIC(12,2) NOT NULL DEFAULT 0,
  low_threshold NUMERIC(12,2),
  location TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, member_id)
);
CREATE TABLE IF NOT EXISTS ${t("purchases")}(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES ${t("products")}(id),
  member_id UUID NOT NULL REFERENCES ${t("members")}(id),
  purchased_on DATE NOT NULL DEFAULT CURRENT_DATE,
  store TEXT NOT NULL DEFAULT '',
  containers NUMERIC(10,2) NOT NULL DEFAULT 1 CHECK (containers > 0),
  quantity NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  price NUMERIC(10,2) CHECK (price IS NULL OR price >= 0),
  rating SMALLINT CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${t("usages")}(
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES ${t("products")}(id),
  member_id UUID NOT NULL REFERENCES ${t("members")}(id),
  used_on DATE NOT NULL DEFAULT CURRENT_DATE,
  quantity NUMERIC(12,2) NOT NULL CHECK (quantity >= 0),
  dilution TEXT NOT NULL DEFAULT '',
  vehicle TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ${t("events")}(
  id BIGSERIAL PRIMARY KEY,
  member_id UUID,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  before_value JSONB,
  after_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE ${t("products")} ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS purchases_product_idx ON ${t("purchases")}(product_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS usages_product_idx ON ${t("usages")}(product_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS events_created_idx ON ${t("events")}(created_at DESC);
`;

/** Crée les tables si elles n'existent pas. Idempotent; verrou pour les démarrages simultanés. */
export async function migrate(db) {
  await db.tx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [471205]);
    // En production, le schéma est créé d'avance par l'administrateur : le rôle de l'appli
    // n'a pas le droit CREATE sur la base, même avec IF NOT EXISTS.
    const { rows } = await client.query("SELECT 1 FROM pg_namespace WHERE nspname=$1", [SCHEMA]);
    if (!rows.length) await client.query(`CREATE SCHEMA ${SCHEMA}`);
    await client.query(MIGRATION);
  });
}
