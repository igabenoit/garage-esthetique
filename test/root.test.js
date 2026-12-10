import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";
import { createPgliteDatabase, migrate } from "../db.js";

test("la racine sert la page de l'appli", async () => {
  const db = await createPgliteDatabase(); await migrate(db);
  const server = createApp({ db }).listen(0);
  const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>Garage/);
  server.close(); await db.end();
});
