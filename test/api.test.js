import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { createPgliteDatabase, migrate } from "../db.js";

let server, base, db;
before(async () => {
  db = await createPgliteDatabase();
  await migrate(db);
  await migrate(db); // idempotent
  server = createApp({ db }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await db.end(); });

const call = async (path, { method = "GET", body, member, origin } = {}) => {
  const headers = { "Content-Type": "application/json" };
  if (member) headers["X-Member-Id"] = member;
  if (origin) headers.Origin = origin;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

test("parcours complet : membre, produit, achat coté, utilisation, inventaire", async () => {
  const marc = (await call("/api/members", { method: "POST", body: { name: "Marc" } })).body;
  const again = (await call("/api/members", { method: "POST", body: { name: "marc " } })).body;
  assert.equal(again.id, marc.id, "même prénom = même personne");
  const luc = (await call("/api/members", { method: "POST", body: { name: "Luc" } })).body;

  const created = await call("/api/products", { method: "POST", member: marc.id, body: {
    name: "Savon pH neutre", brand: "Gyeon", category: "Lavage", unit: "ml", container_size: "1000",
    dilutions: [{ usage: "Seau", ratio: "1:400" }, { usage: "Canon à mousse", ratio: "1 : 10" }, { usage: "", ratio: "" }],
  } });
  assert.equal(created.status, 201);
  const p = created.body;
  assert.deepEqual(p.dilutions, [{ usage: "Seau", ratio: "1:400" }, { usage: "Canon à mousse", ratio: "1:10" }]);

  assert.equal((await call("/api/purchases", { method: "POST", member: marc.id, body: { product_id: p.id, containers: 2, price: "39,98", rating: 5, comment: "Excellent" } })).status, 201);
  assert.equal((await call("/api/purchases", { method: "POST", member: luc.id, body: { product_id: p.id, rating: 3 } })).status, 201);
  const use = await call("/api/usages", { method: "POST", member: marc.id, body: { product_id: p.id, quantity: 90.9, dilution: "1:10", vehicle: "CX-70" } });
  assert.equal(use.status, 201);

  let list = (await call("/api/products", { member: marc.id })).body;
  assert.equal(Number(list[0].my_quantity), 1909.1);
  assert.equal(Number(list[0].avg_rating), 4);
  assert.equal(list[0].rating_count, 2);
  assert.equal(Number(list[0].last_price), 39.98);

  // Retirer l'utilisation remet la quantité
  assert.equal((await call(`/api/usages/${use.body.id}`, { method: "DELETE", member: marc.id })).status, 200);
  list = (await call("/api/products", { member: marc.id })).body;
  assert.equal(Number(list[0].my_quantity), 2000);

  // Inventaire de Luc séparé
  const lucList = (await call("/api/products", { member: luc.id })).body;
  assert.equal(Number(lucList[0].my_quantity), 1000);

  const detail = (await call(`/api/products/${p.id}`)).body;
  assert.equal(detail.purchases.length, 2);
  assert.equal(detail.stocks.length, 2);

  const activity = (await call("/api/activity")).body;
  assert.ok(activity.length >= 5);
  assert.equal(activity.find((e) => e.entity === "purchase").product_name, "Savon pH neutre");
});

test("modification simultanée refusée (409)", async () => {
  const m = (await call("/api/members", { method: "POST", body: { name: "Julie" } })).body;
  const p = (await call("/api/products", { method: "POST", member: m.id, body: { name: "Cire" } })).body;
  assert.equal((await call(`/api/products/${p.id}`, { method: "PUT", member: m.id, body: { name: "Cire A", version: 1 } })).status, 200);
  const stale = await call(`/api/products/${p.id}`, { method: "PUT", member: m.id, body: { name: "Cire B", version: 1 } });
  assert.equal(stale.status, 409);
});

test("validations et sécurité", async () => {
  const m = (await call("/api/members", { method: "POST", body: { name: "Sam" } })).body;
  assert.equal((await call("/api/products", { method: "POST", body: { name: "X" } })).status, 400, "sans personne");
  assert.equal((await call("/api/products", { method: "POST", member: "00000000-0000-0000-0000-000000000000", body: { name: "X" } })).status, 401);
  assert.equal((await call("/api/products", { method: "POST", member: m.id, body: { name: "" } })).status, 400);
  assert.equal((await call("/api/products", { method: "POST", member: m.id, body: { name: "X", dilutions: [{ ratio: "10%" }] } })).status, 400);
  assert.equal((await call("/api/products", { method: "POST", member: m.id, origin: "https://evil.example", body: { name: "X" } })).status, 403);
  const p = (await call("/api/products", { method: "POST", member: m.id, body: { name: "Pneus" } })).body;
  assert.equal((await call("/api/purchases", { method: "POST", member: m.id, body: { product_id: p.id, rating: 7 } })).status, 400);
  // Une utilisation ne descend jamais sous zéro
  await call("/api/usages", { method: "POST", member: m.id, body: { product_id: p.id, quantity: 50 } });
  const row = (await call("/api/products", { member: m.id })).body.find((x) => x.id === p.id);
  assert.equal(Number(row.my_quantity), 0);
  // Archivage
  await call(`/api/products/${p.id}/archive`, { method: "POST", member: m.id, body: { archived: true } });
  assert.ok(!(await call("/api/products")).body.some((x) => x.id === p.id));
});

test("photo du produit", async () => {
  const m = (await call("/api/members", { method: "POST", body: { name: "Photo" } })).body;
  assert.equal((await call("/api/products", { method: "POST", member: m.id, body: { name: "A", image_url: "javascript:alert(1)" } })).status, 400);
  assert.equal((await call("/api/products", { method: "POST", member: m.id, body: { name: "A", image_url: "http://x.test/a.jpg" } })).status, 400);
  const p = (await call("/api/products", { method: "POST", member: m.id, body: { name: "A", image_url: "https://cdn.shopify.com/a.jpg" } })).body;
  assert.equal(p.image_url, "https://cdn.shopify.com/a.jpg");
  assert.equal((await call("/api/products")).body.find((x) => x.id === p.id).image_url, "https://cdn.shopify.com/a.jpg");
});

test("coter un achat existant", async () => {
  const a = (await call("/api/members", { method: "POST", body: { name: "Coteur" } })).body;
  const b = (await call("/api/members", { method: "POST", body: { name: "Autre" } })).body;
  const p = (await call("/api/products", { method: "POST", member: a.id, body: { name: "Shampoing" } })).body;
  const buy = (await call("/api/purchases", { method: "POST", member: a.id, body: { product_id: p.id } })).body;
  assert.equal((await call(`/api/purchases/${buy.id}`, { method: "PATCH", member: b.id, body: { rating: 2 } })).status, 403);
  assert.equal((await call(`/api/purchases/${buy.id}`, { method: "PATCH", member: a.id, body: { rating: 9 } })).status, 400);
  assert.equal((await call(`/api/purchases/${buy.id}`, { method: "PATCH", member: a.id, body: { rating: 4, comment: "Bon" } })).status, 200);
  const row = (await call("/api/products")).body.find((x) => x.id === p.id);
  assert.equal(Number(row.avg_rating), 4);
});

test("retirer un produit de son garage", async () => {
  const m = (await call("/api/members", { method: "POST", body: { name: "Retrait" } })).body;
  const p = (await call("/api/products", { method: "POST", member: m.id, body: { name: "Cire X" } })).body;
  await call(`/api/stock/${p.id}`, { method: "PUT", member: m.id, body: { quantity: 100 } });
  assert.equal((await call(`/api/stock/${p.id}`, { method: "DELETE", member: m.id })).status, 200);
  assert.equal((await call(`/api/stock/${p.id}`, { method: "DELETE", member: m.id })).status, 404);
  const row = (await call("/api/products", { member: m.id })).body.find((x) => x.id === p.id);
  assert.equal(row.my_quantity, null);
});
