import express from "express";
import { readFileSync } from "node:fs";
import { createPgDatabase, migrate, t } from "./db.js";

const CATEGORIES = ["Lavage", "Pré-lavage", "Décontamination", "Polissage", "Protection", "Intérieur", "Roues et pneus", "Vitres", "Accessoires", "Autre"];
const UNITS = ["ml", "g", "unité"];

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const bad = (message) => new HttpError(400, message);

/* ---------- Validation ---------- */
const text = (value, max, field) => {
  const v = String(value ?? "").trim();
  if (v.length > max) throw bad(`${field} : ${max} caractères maximum.`);
  return v;
};
const num = (value, field, { min = 0, allowNull = true } = {}) => {
  if (value === "" || value === null || value === undefined) {
    if (allowNull) return null;
    throw bad(`${field} est requis.`);
  }
  const n = Number(String(value).replace(",", "."));
  if (!Number.isFinite(n) || n < min || n > 1e9) throw bad(`${field} : nombre invalide.`);
  return Math.round(n * 100) / 100;
};
const date = (value) => {
  if (!value) return new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw bad("Date invalide.");
  return value;
};
const uuid = (value, field = "Identifiant") => {
  if (!/^[0-9a-f-]{36}$/i.test(String(value || ""))) throw bad(`${field} invalide.`);
  return String(value).toLowerCase();
};
const RATIO_RE = /^\s*1\s*:\s*(\d+(?:[.,]\d+)?)\s*$/;
function dilutions(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > 12) throw bad("12 dilutions maximum.");
  return list
    .map((d) => ({ usage: text(d?.usage, 60, "Usage"), ratio: text(d?.ratio, 20, "Ratio") }))
    .filter((d) => d.usage || d.ratio)
    .map((d) => {
      if (d.ratio && !RATIO_RE.test(d.ratio)) throw bad(`Ratio « ${d.ratio} » : utiliser le format 1:10.`);
      return { usage: d.usage, ratio: d.ratio.replace(/\s+/g, "").replace(",", ".") };
    });
}
function imageUrl(value) {
  const v = text(value, 1000, "Lien de la photo");
  if (!v) return "";
  let url;
  try { url = new URL(v); } catch { throw bad("Lien de la photo invalide."); }
  if (url.protocol !== "https:") throw bad("Le lien de la photo doit commencer par https://");
  return url.href;
}
function productInput(body) {
  const name = text(body.name, 120, "Nom");
  if (!name) throw bad("Le nom du produit est requis.");
  const unit = UNITS.includes(body.unit) ? body.unit : "ml";
  const category = CATEGORIES.includes(body.category) ? body.category : "Autre";
  return {
    name, unit, category,
    brand: text(body.brand, 80, "Marque"),
    container_size: num(body.container_size, "Format", { min: 0.01 }),
    usage_notes: text(body.usage_notes, 2000, "Notes d'utilisation"),
    dilutions: dilutions(body.dilutions),
    image_url: imageUrl(body.image_url),
  };
}

/* ---------- Application ---------- */
export function createApp({ db, ready = Promise.resolve() } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use((req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "same-origin");
    next();
  });
  app.use(express.static("public", { extensions: ["html"] }));
  // Sur Vercel, public/ est servi par le CDN mais la racine passe par la fonction.
  app.get("/", (_req, res) => {
    let html;
    try { html = readFileSync(new URL("./public/index.html", import.meta.url), "utf8"); } catch { return res.redirect(302, "/index.html"); }
    res.type("html").set("Cache-Control", "no-cache").send(html);
  });

  // Les migrations doivent être terminées avant toute requête de l'API.
  app.use("/api", async (_req, _res, next) => { try { await (typeof ready === "function" ? ready() : ready); next(); } catch (e) { next(e); } });

  // Écritures : même origine seulement (protection contre les formulaires d'autres sites).
  const sameOrigin = (req, _res, next) => {
    const origin = req.get("origin");
    if (origin && new URL(origin).host !== req.get("host")) return next(new HttpError(403, "Origine refusée."));
    next();
  };
  // Qui fait l'action : choisi à l'ouverture de l'appli, sans code.
  const member = async (req) => {
    const id = uuid(req.get("x-member-id"), "Membre");
    const { rows } = await db.query(`SELECT id, name FROM ${t("members")} WHERE id=$1`, [id]);
    if (!rows[0]) throw new HttpError(401, "Profil introuvable. Choisir son nom à nouveau.");
    return rows[0];
  };
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  const log = (c, memberId, action, entity, id, before, after) =>
    c.query(`INSERT INTO ${t("events")}(member_id,action,entity,entity_id,before_value,after_value) VALUES($1,$2,$3,$4,$5,$6)`,
      [memberId, action, entity, id, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null]);
  const addStock = (c, productId, memberId, delta) =>
    c.query(`INSERT INTO ${t("stock")}(product_id,member_id,quantity) VALUES($1,$2,GREATEST($3::numeric,0))
             ON CONFLICT(product_id,member_id) DO UPDATE SET quantity=GREATEST(${t("stock")}.quantity+$3::numeric,0),version=${t("stock")}.version+1,updated_at=now()`,
      [productId, memberId, delta]);

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/meta", (_req, res) => res.json({ categories: CATEGORIES, units: UNITS }));

  /* Membres */
  app.get("/api/members", wrap(async (_req, res) => {
    const { rows } = await db.query(`SELECT id,name FROM ${t("members")} ORDER BY name`);
    res.json(rows);
  }));
  app.post("/api/members", sameOrigin, wrap(async (req, res) => {
    const name = text(req.body.name, 40, "Prénom");
    if (!name) throw bad("Le prénom est requis.");
    const key = name.toLocaleLowerCase("fr-CA").normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const { rows } = await db.query(
      `INSERT INTO ${t("members")}(name,name_key) VALUES($1,$2) ON CONFLICT(name_key) DO UPDATE SET name_key=EXCLUDED.name_key RETURNING id,name`, [name, key]);
    res.status(201).json(rows[0]);
  }));

  /* Produits */
  app.get("/api/products", wrap(async (req, res) => {
    const me = req.get("x-member-id") ? uuid(req.get("x-member-id"), "Membre") : null;
    const { rows } = await db.query(`
      SELECT p.id,p.name,p.brand,p.category,p.unit,p.container_size,p.dilutions,p.image_url,p.archived,p.version,p.updated_at,
        r.avg_rating,r.rating_count,r.last_price,
        s.quantity AS my_quantity,s.low_threshold AS my_low_threshold,s.location AS my_location
      FROM ${t("products")} p
      LEFT JOIN LATERAL (
        SELECT round(avg(rating)::numeric,1) AS avg_rating, count(rating)::int AS rating_count,
          (SELECT price FROM ${t("purchases")} x WHERE x.product_id=p.id AND x.deleted_at IS NULL AND x.price IS NOT NULL ORDER BY purchased_on DESC, created_at DESC LIMIT 1) AS last_price
        FROM ${t("purchases")} WHERE product_id=p.id AND deleted_at IS NULL) r ON TRUE
      LEFT JOIN ${t("stock")} s ON s.product_id=p.id AND s.member_id=$1
      WHERE p.archived=FALSE
      ORDER BY p.category,p.name`, [me]);
    res.json(rows);
  }));

  app.get("/api/products/:id", wrap(async (req, res) => {
    const id = uuid(req.params.id, "Produit");
    const [{ rows: [product] }, { rows: purchases }, { rows: usages }, { rows: stocks }] = await Promise.all([
      db.query(`SELECT * FROM ${t("products")} WHERE id=$1`, [id]),
      db.query(`SELECT pu.*,m.name AS member_name FROM ${t("purchases")} pu JOIN ${t("members")} m ON m.id=pu.member_id
                WHERE product_id=$1 AND deleted_at IS NULL ORDER BY purchased_on DESC,created_at DESC LIMIT 100`, [id]),
      db.query(`SELECT u.*,m.name AS member_name FROM ${t("usages")} u JOIN ${t("members")} m ON m.id=u.member_id
                WHERE product_id=$1 AND deleted_at IS NULL ORDER BY used_on DESC,created_at DESC LIMIT 100`, [id]),
      db.query(`SELECT s.*,m.name AS member_name FROM ${t("stock")} s JOIN ${t("members")} m ON m.id=s.member_id
                WHERE product_id=$1 ORDER BY m.name`, [id]),
    ]);
    if (!product) throw new HttpError(404, "Produit introuvable.");
    res.json({ product, purchases, usages, stocks });
  }));

  app.post("/api/products", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const p = productInput(req.body);
    const created = await db.tx(async (c) => {
      const { rows: [row] } = await c.query(
        `INSERT INTO ${t("products")}(name,brand,category,unit,container_size,usage_notes,dilutions,image_url,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [p.name, p.brand, p.category, p.unit, p.container_size, p.usage_notes, JSON.stringify(p.dilutions), p.image_url, who.id]);
      await log(c, who.id, "create", "product", row.id, null, row);
      return row;
    });
    res.status(201).json(created);
  }));

  app.put("/api/products/:id", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const id = uuid(req.params.id, "Produit");
    const version = Number(req.body.version);
    const p = productInput(req.body);
    const updated = await db.tx(async (c) => {
      const { rows: [before] } = await c.query(`SELECT * FROM ${t("products")} WHERE id=$1 FOR UPDATE`, [id]);
      if (!before) throw new HttpError(404, "Produit introuvable.");
      if (before.version !== version) throw new HttpError(409, "Ce produit a été modifié par quelqu'un d'autre. Actualiser avant d'enregistrer.");
      const { rows: [row] } = await c.query(
        `UPDATE ${t("products")} SET name=$2,brand=$3,category=$4,unit=$5,container_size=$6,usage_notes=$7,dilutions=$8,image_url=$9,
         version=version+1,updated_at=now() WHERE id=$1 RETURNING *`,
        [id, p.name, p.brand, p.category, p.unit, p.container_size, p.usage_notes, JSON.stringify(p.dilutions), p.image_url]);
      await log(c, who.id, "update", "product", id, before, row);
      return row;
    });
    res.json(updated);
  }));

  app.post("/api/products/:id/archive", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const id = uuid(req.params.id, "Produit");
    const archived = req.body.archived !== false;
    await db.tx(async (c) => {
      const { rowCount } = await c.query(`UPDATE ${t("products")} SET archived=$2,version=version+1,updated_at=now() WHERE id=$1`, [id, archived]);
      if (!rowCount) throw new HttpError(404, "Produit introuvable.");
      await log(c, who.id, archived ? "archive" : "restore", "product", id, null, { archived });
    });
    res.json({ ok: true });
  }));

  /* Inventaire personnel */
  app.put("/api/stock/:productId", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const productId = uuid(req.params.productId, "Produit");
    const quantity = num(req.body.quantity, "Quantité", { allowNull: false });
    const low = num(req.body.low_threshold, "Seuil d'alerte");
    const location = text(req.body.location, 80, "Emplacement");
    const expected = req.body.version === undefined || req.body.version === null ? null : Number(req.body.version);
    const row = await db.tx(async (c) => {
      const { rows: [before] } = await c.query(`SELECT * FROM ${t("stock")} WHERE product_id=$1 AND member_id=$2 FOR UPDATE`, [productId, who.id]);
      if (before && expected !== null && before.version !== expected) throw new HttpError(409, "L'inventaire a changé depuis l'ouverture. Actualiser.");
      const { rows: [after] } = await c.query(
        `INSERT INTO ${t("stock")}(product_id,member_id,quantity,low_threshold,location) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(product_id,member_id) DO UPDATE SET quantity=$3,low_threshold=$4,location=$5,version=${t("stock")}.version+1,updated_at=now()
         RETURNING *`, [productId, who.id, quantity, low, location]);
      await log(c, who.id, "set", "stock", productId, before || null, after);
      return after;
    });
    res.json(row);
  }));

  // Retirer un produit de son garage (le produit, les achats et les avis restent)
  app.delete("/api/stock/:productId", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const productId = uuid(req.params.productId, "Produit");
    await db.tx(async (c) => {
      const { rows: [before] } = await c.query(`DELETE FROM ${t("stock")} WHERE product_id=$1 AND member_id=$2 RETURNING *`, [productId, who.id]);
      if (!before) throw new HttpError(404, "Ce produit n'est pas dans ton garage.");
      await log(c, who.id, "remove", "stock", productId, before, null);
    });
    res.json({ ok: true });
  }));

  /* Achats (avec cote) */
  app.post("/api/purchases", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const productId = uuid(req.body.product_id, "Produit");
    const containers = num(req.body.containers ?? 1, "Nombre", { min: 0.01, allowNull: false });
    const rating = req.body.rating ? Number(req.body.rating) : null;
    if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw bad("La cote doit être de 1 à 5.");
    const row = await db.tx(async (c) => {
      const { rows: [product] } = await c.query(`SELECT id,container_size FROM ${t("products")} WHERE id=$1`, [productId]);
      if (!product) throw new HttpError(404, "Produit introuvable.");
      const quantity = num(req.body.quantity, "Quantité") ?? Math.round(containers * Number(product.container_size || 0) * 100) / 100;
      const { rows: [r] } = await c.query(
        `INSERT INTO ${t("purchases")}(product_id,member_id,purchased_on,store,containers,quantity,price,rating,comment)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [productId, who.id, date(req.body.purchased_on), text(req.body.store, 80, "Magasin"), containers, quantity,
          num(req.body.price, "Prix"), rating, text(req.body.comment, 1000, "Commentaire")]);
      if (req.body.add_to_stock !== false && quantity > 0) await addStock(c, productId, who.id, quantity);
      await log(c, who.id, "create", "purchase", r.id, null, { ...r, added_to_stock: req.body.add_to_stock !== false });
      return r;
    });
    res.status(201).json(row);
  }));

  // Cote et avis d'un achat existant (seulement par la personne qui l'a fait)
  app.patch("/api/purchases/:id", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const id = uuid(req.params.id, "Achat");
    const rating = req.body.rating ? Number(req.body.rating) : null;
    if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw bad("La cote doit être de 1 à 5.");
    const comment = text(req.body.comment, 1000, "Commentaire");
    const row = await db.tx(async (c) => {
      const { rows: [before] } = await c.query(`SELECT * FROM ${t("purchases")} WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, [id]);
      if (!before) throw new HttpError(404, "Achat introuvable.");
      if (before.member_id !== who.id) throw new HttpError(403, "Seule la personne qui a fait l'achat peut le coter.");
      const { rows: [after] } = await c.query(`UPDATE ${t("purchases")} SET rating=$2,comment=$3 WHERE id=$1 RETURNING *`, [id, rating, comment]);
      await log(c, who.id, "rate", "purchase", id, before, after);
      return after;
    });
    res.json(row);
  }));

  app.delete("/api/purchases/:id", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const id = uuid(req.params.id, "Achat");
    await db.tx(async (c) => {
      const { rows: [row] } = await c.query(`UPDATE ${t("purchases")} SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING *`, [id]);
      if (!row) throw new HttpError(404, "Achat introuvable ou déjà retiré.");
      const { rows: [ev] } = await c.query(`SELECT after_value FROM ${t("events")} WHERE entity='purchase' AND entity_id=$1 AND action='create' LIMIT 1`, [id]);
      if (ev?.after_value?.added_to_stock !== false) await addStock(c, row.product_id, row.member_id, -Number(row.quantity));
      await log(c, who.id, "delete", "purchase", id, row, null);
    });
    res.json({ ok: true });
  }));

  /* Utilisations */
  app.post("/api/usages", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const productId = uuid(req.body.product_id, "Produit");
    const quantity = num(req.body.quantity, "Quantité de produit", { allowNull: false });
    const dilution = text(req.body.dilution, 20, "Dilution");
    if (dilution && !RATIO_RE.test(dilution)) throw bad("Dilution : utiliser le format 1:10.");
    const row = await db.tx(async (c) => {
      const { rows: [product] } = await c.query(`SELECT id FROM ${t("products")} WHERE id=$1`, [productId]);
      if (!product) throw new HttpError(404, "Produit introuvable.");
      const { rows: [r] } = await c.query(
        `INSERT INTO ${t("usages")}(product_id,member_id,used_on,quantity,dilution,vehicle,notes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [productId, who.id, date(req.body.used_on), quantity, dilution, text(req.body.vehicle, 80, "Véhicule"), text(req.body.notes, 1000, "Notes")]);
      if (quantity > 0) await addStock(c, productId, who.id, -quantity);
      await log(c, who.id, "create", "usage", r.id, null, r);
      return r;
    });
    res.status(201).json(row);
  }));

  app.delete("/api/usages/:id", sameOrigin, wrap(async (req, res) => {
    const who = await member(req);
    const id = uuid(req.params.id, "Utilisation");
    await db.tx(async (c) => {
      const { rows: [row] } = await c.query(`UPDATE ${t("usages")} SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING *`, [id]);
      if (!row) throw new HttpError(404, "Utilisation introuvable ou déjà retirée.");
      await addStock(c, row.product_id, row.member_id, Number(row.quantity));
      await log(c, who.id, "delete", "usage", id, row, null);
    });
    res.json({ ok: true });
  }));

  /* Activité récente du groupe */
  app.get("/api/activity", wrap(async (_req, res) => {
    const { rows } = await db.query(`
      SELECT e.id,e.action,e.entity,e.created_at,m.name AS member_name,
        COALESCE(e.after_value->>'name',e.before_value->>'name',p.name) AS product_name,
        COALESCE(e.after_value,e.before_value) AS detail
      FROM ${t("events")} e
      LEFT JOIN ${t("members")} m ON m.id=e.member_id
      LEFT JOIN ${t("products")} p ON p.id::text=COALESCE(e.after_value->>'product_id',e.before_value->>'product_id',CASE WHEN e.entity='stock' THEN e.entity_id END)
      ORDER BY e.created_at DESC LIMIT 60`);
    res.json(rows);
  }));

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Adresse inconnue.")));
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    const status = error.status || (error.type === "entity.parse.failed" ? 400 : 500);
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status >= 500 ? "Erreur du serveur. Réessayer dans un instant." : error.message, ...error.extra });
  });
  return app;
}

/* Vercel importe ce fichier et utilise l'application exportée. */
let app;
if (process.env.DATABASE_URL) {
  const db = createPgDatabase();
  let migration = null;
  const ready = () => (migration ??= migrate(db).catch((error) => { migration = null; throw error; }));
  app = createApp({ db, ready });
} else {
  app = express();
  app.use((_req, res) => res.status(503).json({ error: "DATABASE_URL n'est pas configurée." }));
}
export default app;
