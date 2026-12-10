// Garage — produits d'esthétique auto. Interface sans framework.
const view = document.getElementById("view");
const dialog = document.getElementById("dialog");
const dialogForm = document.getElementById("dialog-form");
const toastEl = document.getElementById("toast");

const STORE_KEY = "garage.member";
const state = { me: readMe(), meta: { categories: [], units: [] }, filter: { scope: null, category: "", q: "" } };

/* ---------- Utilitaires ---------- */
function readMe() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || null; } catch { return null; } }
function saveMe(me) { state.me = me; try { localStorage.setItem(STORE_KEY, JSON.stringify(me)); } catch { /* stockage indisponible */ } updateWho(); }
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const initial = (name) => esc((name || "?").trim().charAt(0).toUpperCase());
const n = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const fmtNum = (v, d = 0) => Number(v).toLocaleString("fr-CA", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const money = (v) => (n(v) === null ? "" : Number(v).toLocaleString("fr-CA", { style: "currency", currency: "CAD" }));
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const fmtDate = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString("fr-CA", { day: "numeric", month: "short", year: "numeric" });
const timeAgo = (d) => {
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return fmtDate(d);
};
function fmtQty(q, unit) {
  const v = Number(q || 0);
  if (unit === "ml") return v >= 1000 ? `${fmtNum(v / 1000, 2)} L` : `${fmtNum(v)} ml`;
  if (unit === "g") return v >= 1000 ? `${fmtNum(v / 1000, 2)} kg` : `${fmtNum(v)} g`;
  return `${fmtNum(v, 1)} unité${v > 1 ? "s" : ""}`;
}
function containers(q, size) {
  if (!n(size) || n(q) === null) return "";
  const c = Number(q) / Number(size);
  return `≈ ${fmtNum(c, 1)} contenant${c >= 2 ? "s" : ""}`;
}
function stars(avg, count) {
  if (!count) return `<span class="stars"><span class="off">★★★★★</span><small>Pas encore coté</small></span>`;
  const full = Math.min(5, Math.floor(Number(avg) + 0.25));
  return `<span class="stars" aria-label="Cote ${fmtNum(avg, 1)} sur 5">${"★".repeat(full)}<span class="off">${"★".repeat(5 - full)}</span><small>${fmtNum(avg, 1)} · ${count} avis</small></span>`;
}
const RATIO_RE = /^\s*1\s*:\s*(\d+(?:[.,]\d+)?)\s*$/;
const ratioParts = (ratio) => { const m = RATIO_RE.exec(ratio || ""); return m ? Number(m[1].replace(",", ".")) : null; };
/** 1:10 → 1 part de produit pour 10 parts d'eau. */
const productFor = (total, parts) => (parts === null || !total ? null : total / (1 + parts));
const stockStatus = (p) => {
  const q = n(p.my_quantity), low = n(p.my_low_threshold);
  if (q === null) return { cls: "none", label: "Pas dans mon garage" };
  if (q <= 0) return { cls: "low", label: "Vide" };
  if (low !== null && q <= low) return { cls: "low", label: "À racheter" };
  return { cls: "ok", label: "En stock" };
};

async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (state.me) headers["X-Member-Id"] = state.me.id;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Erreur ${res.status}`);
    error.status = res.status;
    if (res.status === 401) { saveMe(null); pickMember(); }
    throw error;
  }
  return data;
}

let toastTimer;
function toast(message, action) {
  toastEl.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ""}`;
  toastEl.classList.remove("hidden");
  if (action) toastEl.querySelector("button").onclick = () => { toastEl.classList.add("hidden"); action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), action ? 7000 : 3200);
}

/* ---------- Dialogue générique ---------- */
function openDialog({ title, body, submit = "Enregistrer", danger = false, closable = true, onOpen, onSubmit }) {
  dialogForm.innerHTML = `
    <div class="dlg-head"><h2>${esc(title)}</h2></div>
    <div class="dlg-body">${body}<p class="form-error" id="form-error"></p></div>
    <div class="dlg-foot">
      ${closable ? `<button type="button" class="secondary" data-close>Annuler</button>` : ""}
      <button type="submit" class="${danger ? "danger" : "primary"}" id="dlg-submit">${esc(submit)}</button>
    </div>`;
  dialog.oncancel = (e) => { if (!closable) e.preventDefault(); };
  dialogForm.querySelector("[data-close]")?.addEventListener("click", () => dialog.close());
  dialogForm.onsubmit = async (e) => {
    e.preventDefault();
    const btn = dialogForm.querySelector("#dlg-submit");
    const err = dialogForm.querySelector("#form-error");
    err.textContent = "";
    btn.disabled = true;
    try {
      await onSubmit(new FormData(dialogForm), dialogForm);
      dialog.close();
    } catch (error) {
      err.textContent = error.message;
      if (error.status === 409) err.textContent += "\nFermer puis rouvrir la fiche pour voir la version à jour.";
    } finally { btn.disabled = false; }
  };
  dialog.showModal();
  onOpen?.(dialogForm);
  const first = dialogForm.querySelector(".dlg-body input:not([type=hidden]):not([type=checkbox]), .dlg-body select, .dlg-body .person");
  if (first && window.matchMedia("(min-width:761px)").matches) first.focus();
}
const confirmDialog = (title, message, submit) => new Promise((resolve) => {
  let ok = false;
  openDialog({ title, body: `<p>${esc(message)}</p>`, submit, danger: true, onSubmit: async () => { ok = true; } });
  dialog.addEventListener("close", () => resolve(ok), { once: true });
});

/* ---------- Personne ---------- */
function updateWho() {
  document.getElementById("who-name").textContent = state.me?.name || "Choisir";
  document.getElementById("who-avatar").innerHTML = state.me ? initial(state.me.name) : "?";
}
document.getElementById("who-button").addEventListener("click", () => pickMember());

async function pickMember() {
  const members = await api("/api/members").catch(() => []);
  const closable = Boolean(state.me);
  openDialog({
    title: closable ? "Changer de personne" : "Bienvenue au garage",
    closable,
    submit: "Ajouter et continuer",
    body: `
      <p class="intro" style="margin:8px 0 0">${members.length ? "Qui utilise l'appli sur cet appareil?" : "Écris ton prénom pour commencer."} Ton choix reste enregistré sur ce téléphone ou cet ordi.</p>
      ${members.length ? `<div class="people">${members.map((m) => `
        <button type="button" class="person ${state.me?.id === m.id ? "current" : ""}" data-id="${esc(m.id)}" data-name="${esc(m.name)}">
          <span class="avatar">${initial(m.name)}</span>${esc(m.name)}</button>`).join("")}</div>
        <label for="new-name">Pas dans la liste? Ajoute ton prénom</label>` : `<label for="new-name">Prénom</label>`}
      <input id="new-name" name="name" maxlength="40" autocomplete="given-name" placeholder="Ex. : Marc">`,
    onOpen: (form) => form.querySelectorAll(".person").forEach((b) => b.addEventListener("click", () => {
      saveMe({ id: b.dataset.id, name: b.dataset.name });
      dialog.close();
      route();
    })),
    onSubmit: async (fd) => {
      const name = String(fd.get("name") || "").trim();
      if (!name) throw new Error(members.length ? "Choisis ton nom dans la liste ou écris ton prénom." : "Écris ton prénom.");
      saveMe(await api("/api/members", { method: "POST", body: { name } }));
      setTimeout(route);
    },
  });
}
const requireMe = () => { if (!state.me) { pickMember(); return false; } return true; };

/* ---------- Liste des produits ---------- */
async function renderProducts() {
  const products = await api("/api/products");
  const mine = products.filter((p) => n(p.my_quantity) !== null);
  if (state.filter.scope === null) state.filter.scope = mine.length ? "mine" : "all";
  const toBuy = mine.filter((p) => stockStatus(p).cls === "low");
  const cats = [...new Set(products.map((p) => p.category))];

  view.innerHTML = `
    <div class="head-row">
      <div><div class="eyebrow">${state.me ? `Garage de ${esc(state.me.name)}` : "Garage"}</div><h1>Produits</h1></div>
      <button class="primary desktop-only" type="button" data-add>+ Ajouter un produit</button>
    </div>
    ${toBuy.length ? `<div class="banner"><b>${toBuy.length} à racheter :</b> ${toBuy.map((p) => esc(p.name)).join(", ")}</div>` : ""}
    <div class="toolbar">
      <div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input type="search" id="q" placeholder="Chercher un produit ou une marque" value="${esc(state.filter.q)}" aria-label="Chercher"></div>
      <div class="seg" role="group" aria-label="Afficher">
        <button type="button" data-scope="mine" class="${state.filter.scope === "mine" ? "active" : ""}">Mon garage (${mine.length})</button>
        <button type="button" data-scope="all" class="${state.filter.scope === "all" ? "active" : ""}">Tous (${products.length})</button>
      </div>
    </div>
    <div class="chips" role="group" aria-label="Catégories">
      <button type="button" class="chip ${state.filter.category ? "" : "active"}" data-cat="">Toutes</button>
      ${cats.map((c) => `<button type="button" class="chip ${state.filter.category === c ? "active" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
    </div>
    <div id="list"></div>
    <button class="fab" type="button" data-add aria-label="Ajouter un produit">+</button>`;

  const list = view.querySelector("#list");
  const draw = () => {
    const q = state.filter.q.toLocaleLowerCase("fr-CA").normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const shown = products.filter((p) =>
      (state.filter.scope === "all" || n(p.my_quantity) !== null) &&
      (!state.filter.category || p.category === state.filter.category) &&
      (!q || `${p.name} ${p.brand}`.toLocaleLowerCase("fr-CA").normalize("NFD").replace(/\p{Diacritic}/gu, "").includes(q)));
    if (!products.length) {
      list.innerHTML = `<div class="empty"><h3>Aucun produit pour l'instant</h3><p>Ajoute ton premier produit : savon, cire, nettoyant à jantes…</p><p><button class="primary" type="button" data-add>+ Ajouter un produit</button></p></div>`;
    } else if (!shown.length) {
      list.innerHTML = `<div class="empty"><h3>Rien à afficher</h3><p>${state.filter.scope === "mine" ? "Ton garage est vide pour ce filtre. Regarde dans « Tous » ou ajoute un produit." : "Aucun produit ne correspond à la recherche."}</p></div>`;
    } else {
      list.innerHTML = `<div class="grid">${shown.map(productCard).join("")}</div>`;
    }
    list.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => productForm()));
  };
  draw();
  view.querySelector("#q").addEventListener("input", (e) => { state.filter.q = e.target.value; draw(); });
  view.querySelectorAll("[data-scope]").forEach((b) => b.addEventListener("click", () => { state.filter.scope = b.dataset.scope; renderProducts(); }));
  view.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => { state.filter.category = b.dataset.cat; renderProducts(); }));
  view.querySelectorAll(":scope > .head-row [data-add], :scope > .fab").forEach((b) => b.addEventListener("click", () => productForm()));
}

function photo(p) {
  return p.image_url
    ? `<img src="${esc(p.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'no-photo',textContent:'Photo indisponible'}))">`
    : `<span class="no-photo">${initial(p.brand || p.name)}</span>`;
}
function productCard(p) {
  const st = stockStatus(p);
  const dils = (p.dilutions || []).slice(0, 3);
  return `<a class="card" href="#/produit/${esc(p.id)}">
    <div class="card-photo">${photo(p)}</div>
    <div class="card-top">
      <div><div class="cat">${esc(p.category)}</div><h3>${esc(p.name)}</h3>${p.brand ? `<div class="brand-name">${esc(p.brand)}</div>` : ""}</div>
    </div>
    ${stars(p.avg_rating, p.rating_count)}
    ${dils.length ? `<div class="dil-tags">${dils.map((d) => `<span class="dil-tag">${esc(d.ratio || "—")} ${esc(d.usage)}</span>`).join("")}</div>` : ""}
    <div class="stock-line">
      ${n(p.my_quantity) !== null ? `<span class="qty">${fmtQty(p.my_quantity, p.unit)}<small>${esc(containers(p.my_quantity, p.container_size))}</small></span>` : `<span class="brand-name">${p.last_price ? `Dernier prix : ${money(p.last_price)}` : ""}</span>`}
      <span class="pill ${st.cls}">${st.label}</span>
    </div></a>`;
}

/* ---------- Formulaire produit ---------- */
function dilRow(d = {}) {
  return `<div class="dil-edit"><input name="dil_usage" placeholder="Usage (ex. : lavage au seau)" value="${esc(d.usage)}" maxlength="60" aria-label="Usage">
    <input name="dil_ratio" placeholder="1:10" value="${esc(d.ratio)}" maxlength="20" inputmode="decimal" aria-label="Ratio">
    <button type="button" class="icon-btn" data-remove aria-label="Retirer">✕</button></div>`;
}
function productForm(product) {
  if (!requireMe()) return;
  const p = product || { unit: "ml", category: "Lavage", dilutions: [] };
  openDialog({
    title: product ? "Modifier le produit" : "Nouveau produit",
    body: `<div class="fields">
      <div class="wide"><label for="f-photo">Lien de la photo</label><input id="f-photo" name="image_url" type="url" inputmode="url" maxlength="1000" value="${esc(p.image_url)}" placeholder="https://… (clic droit sur la photo du site → Copier l'adresse de l'image)"></div>
      <div class="wide"><label for="f-name">Nom du produit</label><input id="f-name" name="name" required maxlength="120" value="${esc(p.name)}" placeholder="Ex. : Bilt Hamber Auto-Foam"></div>
      <div><label for="f-brand">Marque</label><input id="f-brand" name="brand" maxlength="80" value="${esc(p.brand)}"></div>
      <div><label for="f-cat">Catégorie</label><select id="f-cat" name="category">${state.meta.categories.map((c) => `<option ${c === p.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
      <div><label for="f-size">Format du contenant</label><input id="f-size" name="container_size" inputmode="decimal" value="${esc(p.container_size ?? "")}" placeholder="Ex. : 946"></div>
      <div><label for="f-unit">Unité</label><select id="f-unit" name="unit">${state.meta.units.map((u) => `<option ${u === p.unit ? "selected" : ""}>${esc(u)}</option>`).join("")}</select></div>
      ${product ? "" : `<div class="wide"><label for="f-have">J'en ai déjà (quantité, facultatif)</label><input id="f-have" name="have" inputmode="decimal" placeholder="Ex. : 946"><div class="hint">Dans l'unité choisie. Laisser vide si tu ne l'as pas.</div></div>`}
    </div>
    <label>Dilutions</label>
    <div id="dils">${(p.dilutions?.length ? p.dilutions : [{}]).map(dilRow).join("")}</div>
    <button type="button" class="ghost small" id="add-dil">+ Ajouter une dilution</button>
    <div class="hint">Format 1:10 = 1 part de produit pour 10 parts d'eau.</div>
    <label for="f-notes">Notes d'utilisation</label>
    <textarea id="f-notes" name="usage_notes" maxlength="2000" placeholder="Temps de contact, application, précautions…">${esc(p.usage_notes)}</textarea>`,
    onOpen: (form) => {
      const dils = form.querySelector("#dils");
      form.querySelector("#add-dil").addEventListener("click", () => dils.insertAdjacentHTML("beforeend", dilRow()));
      dils.addEventListener("click", (e) => { if (e.target.closest("[data-remove]")) e.target.closest(".dil-edit").remove(); });
    },
    onSubmit: async (fd) => {
      const usages = fd.getAll("dil_usage"), ratios = fd.getAll("dil_ratio");
      const body = {
        name: fd.get("name"), brand: fd.get("brand"), category: fd.get("category"), unit: fd.get("unit"),
        container_size: fd.get("container_size"), usage_notes: fd.get("usage_notes"), image_url: fd.get("image_url"),
        dilutions: usages.map((u, i) => ({ usage: u, ratio: ratios[i] })), version: product?.version,
      };
      if (!String(body.name || "").trim()) throw new Error("Le nom du produit est requis.");
      if (product) {
        await api(`/api/products/${product.id}`, { method: "PUT", body });
        toast("Produit enregistré.");
        route();
      } else {
        const created = await api("/api/products", { method: "POST", body });
        const have = String(fd.get("have") || "").trim();
        if (have) await api(`/api/stock/${created.id}`, { method: "PUT", body: { quantity: have, location: "" } });
        toast("Produit ajouté.");
        location.hash = `#/produit/${created.id}`;
      }
    },
  });
}

/* ---------- Fiche produit ---------- */
let detailTab = "avis";
async function renderProduct(id) {
  const { product: p, purchases, usages, stocks } = await api(`/api/products/${encodeURIComponent(id)}`);
  const mine = stocks.find((s) => s.member_id === state.me?.id);
  const rated = purchases.filter((x) => x.rating);
  const avg = rated.length ? rated.reduce((a, x) => a + x.rating, 0) / rated.length : null;
  const low = mine && n(mine.low_threshold) !== null && Number(mine.quantity) <= Number(mine.low_threshold);

  view.innerHTML = `
    <a class="back" href="#/">← Produits</a>
    ${p.archived ? `<div class="banner">Ce produit est archivé. Il n'apparaît plus dans la liste. <button class="ghost small" type="button" id="restore">Le remettre</button></div>` : ""}
    <div class="product-head">
      <div class="head-photo">${photo(p)}</div>
      <div style="flex:1;min-width:220px"><div class="eyebrow">${esc(p.category)}${p.brand ? ` · ${esc(p.brand)}` : ""}</div><h1>${esc(p.name)}</h1>${stars(avg, rated.length)}</div>
      <div class="actions" style="margin:0"><button class="secondary small" type="button" id="edit">Modifier</button></div>
    </div>
    <div class="layout">
      <div>
        <section class="panel my-stock">
          <div class="sub">Dans mon garage${mine?.location ? ` · ${esc(mine.location)}` : ""}</div>
          <div class="big">${mine ? fmtQty(mine.quantity, p.unit) : "—"}</div>
          <div class="sub">${mine ? esc(containers(mine.quantity, p.container_size)) : "Pas encore dans ton inventaire"}${p.container_size ? ` · format ${fmtQty(p.container_size, p.unit)}` : ""}${low ? " · <b style='color:#ff8a96'>À racheter</b>" : ""}</div>
          <div class="actions">
            <button class="primary" type="button" id="buy">J'ai acheté</button>
            <button class="secondary" type="button" id="use">J'ai utilisé</button>
            <button class="secondary" type="button" id="stock">Ajuster</button>
            <button class="secondary" type="button" id="rate">★ Coter</button>
            ${mine ? `<button class="secondary" type="button" id="remove-stock">Retirer de mon garage</button>` : ""}
          </div>
        </section>
        <section class="panel">
          <div class="tabs" role="tablist">
            <button type="button" data-tab="avis" class="${detailTab === "avis" ? "active" : ""}">Achats et avis (${purchases.length})</button>
            <button type="button" data-tab="usages" class="${detailTab === "usages" ? "active" : ""}">Utilisations (${usages.length})</button>
            <button type="button" data-tab="stocks" class="${detailTab === "stocks" ? "active" : ""}">Qui en a (${stocks.filter((s) => Number(s.quantity) > 0).length})</button>
          </div>
          <div id="tab-body"></div>
        </section>
      </div>
      <div>
        <section class="panel">
          <div class="panel-head"><h2>Dilutions</h2><a class="ghost small" href="#/calcul?p=${esc(p.id)}">Calculer</a></div>
          ${p.dilutions.length ? `<div class="dil-list">${p.dilutions.map((d) => `<div class="dil-row"><span>${esc(d.usage || "Usage général")}</span><strong>${esc(d.ratio || "—")}</strong></div>`).join("")}</div>` : `<p class="brand-name">Aucune dilution enregistrée. Utiliser « Modifier » pour en ajouter.</p>`}
        </section>
        ${p.usage_notes ? `<section class="panel"><h2>Notes d'utilisation</h2><p class="notes">${esc(p.usage_notes)}</p></section>` : ""}
        <div class="actions" style="justify-content:flex-start">${p.archived ? "" : `<button class="ghost small" type="button" id="archive">Archiver ce produit</button>`}</div>
      </div>
    </div>`;

  const tabBody = view.querySelector("#tab-body");
  const drawTab = () => {
    view.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === detailTab));
    if (detailTab === "avis") {
      tabBody.innerHTML = purchases.length ? `<ul class="list">${purchases.map((x) => `<li>
        <span class="avatar">${initial(x.member_name)}</span>
        <div class="body"><div class="line1"><b>${esc(x.member_name)}</b>${x.member_id === state.me?.id
          ? `<button type="button" class="stars-btn" data-rate-purchase="${esc(x.id)}" aria-label="Coter cet achat"><span class="stars">${"★".repeat(x.rating || 0)}<span class="off">${"★".repeat(5 - (x.rating || 0))}</span></span>${x.rating ? "" : "<small> Coter</small>"}</button>`
          : x.rating ? `<span class="stars">${"★".repeat(x.rating)}<span class="off">${"★".repeat(5 - x.rating)}</span></span>` : ""}</div>
          <div class="meta">${fmtDate(x.purchased_on)}${x.store ? ` · ${esc(x.store)}` : ""} · ${fmtNum(x.containers, 2)} × ${p.container_size ? fmtQty(p.container_size, p.unit) : "contenant"}${x.price !== null ? ` · ${money(x.price)}` : ""}</div>
          ${x.comment ? `<p class="comment">${esc(x.comment)}</p>` : ""}</div>
        ${x.member_id === state.me?.id ? `<button class="icon-btn" type="button" data-del-purchase="${esc(x.id)}" aria-label="Retirer cet achat">✕</button>` : ""}</li>`).join("")}</ul>`
        : `<p class="brand-name">Aucun achat. « J'ai acheté » ajoute la quantité à ton inventaire et ta cote au produit.</p>`;
    } else if (detailTab === "usages") {
      tabBody.innerHTML = usages.length ? `<ul class="list">${usages.map((u) => `<li>
        <span class="avatar">${initial(u.member_name)}</span>
        <div class="body"><div class="line1"><b>${esc(u.member_name)}</b><span>${fmtQty(u.quantity, p.unit)}${u.dilution ? ` · ${esc(u.dilution)}` : ""}</span></div>
          <div class="meta">${fmtDate(u.used_on)}${u.vehicle ? ` · ${esc(u.vehicle)}` : ""}</div>
          ${u.notes ? `<p class="comment">${esc(u.notes)}</p>` : ""}</div>
        ${u.member_id === state.me?.id ? `<button class="icon-btn" type="button" data-del-usage="${esc(u.id)}" aria-label="Retirer cette utilisation">✕</button>` : ""}</li>`).join("")}</ul>`
        : `<p class="brand-name">Aucune utilisation. « J'ai utilisé » retire la quantité de ton inventaire.</p>`;
    } else {
      tabBody.innerHTML = stocks.length ? `<ul class="list">${stocks.map((s) => `<li>
        <span class="avatar">${initial(s.member_name)}</span>
        <div class="body"><div class="line1"><b>${esc(s.member_name)}</b><span class="qty" style="font-size:15px">${fmtQty(s.quantity, p.unit)}</span></div>
          <div class="meta">${esc(containers(s.quantity, p.container_size))}${s.location ? ` · ${esc(s.location)}` : ""}</div></div></li>`).join("")}</ul>`
        : `<p class="brand-name">Personne n'a encore ce produit dans son inventaire.</p>`;
    }
  };
  drawTab();
  view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { detailTab = b.dataset.tab; drawTab(); }));
  tabBody.addEventListener("click", async (e) => {
    const rid = e.target.closest("[data-rate-purchase]")?.dataset.ratePurchase;
    if (rid) return rateForm(p, purchases.find((x) => x.id === rid));
    const pid = e.target.closest("[data-del-purchase]")?.dataset.delPurchase;
    const uid = e.target.closest("[data-del-usage]")?.dataset.delUsage;
    if (pid && await confirmDialog("Retirer cet achat?", "La quantité sera retirée de ton inventaire et la cote ne comptera plus.", "Retirer")) {
      await api(`/api/purchases/${pid}`, { method: "DELETE" }).then(() => { toast("Achat retiré."); route(); }, (err) => toast(err.message));
    }
    if (uid && await confirmDialog("Retirer cette utilisation?", "La quantité sera remise dans ton inventaire.", "Retirer")) {
      await api(`/api/usages/${uid}`, { method: "DELETE" }).then(() => { toast("Utilisation retirée."); route(); }, (err) => toast(err.message));
    }
  });
  view.querySelector("#edit").addEventListener("click", () => productForm(p));
  view.querySelector("#buy").addEventListener("click", () => purchaseForm(p));
  view.querySelector("#use").addEventListener("click", () => usageForm(p));
  view.querySelector("#stock").addEventListener("click", () => stockForm(p, mine));
  view.querySelector("#remove-stock")?.addEventListener("click", async () => {
    if (!await confirmDialog("Retirer de mon garage?", "Le produit n'apparaîtra plus dans « Mon garage ». Il reste dans le catalogue avec tes achats et tes cotes. Tu pourras le remettre avec « Ajuster ».", "Retirer")) return;
    const before = mine;
    await api(`/api/stock/${p.id}`, { method: "DELETE" }).then(() => {
      toast("Retiré de ton garage.", { label: "Annuler", run: async () => { await api(`/api/stock/${p.id}`, { method: "PUT", body: { quantity: before.quantity, low_threshold: before.low_threshold, location: before.location } }); route(); } });
      route();
    }, (err) => toast(err.message));
  });
  view.querySelector("#rate").addEventListener("click", () => {
    const last = purchases.find((x) => x.member_id === state.me?.id);
    if (last) rateForm(p, last);
    else toast("Enregistre d'abord un achat avec « J'ai acheté » : la cote y est attachée.");
  });
  view.querySelector("#archive")?.addEventListener("click", async () => {
    if (!requireMe() || !await confirmDialog("Archiver ce produit?", "Il disparaît de la liste pour tout le monde. Les achats, avis et utilisations sont conservés et il peut être remis.", "Archiver")) return;
    await api(`/api/products/${p.id}/archive`, { method: "POST", body: { archived: true } });
    toast("Produit archivé.", { label: "Annuler", run: async () => { await api(`/api/products/${p.id}/archive`, { method: "POST", body: { archived: false } }); route(); } });
    location.hash = "#/";
  });
  view.querySelector("#restore")?.addEventListener("click", async () => {
    if (!requireMe()) return;
    await api(`/api/products/${p.id}/archive`, { method: "POST", body: { archived: false } });
    toast("Produit remis dans la liste."); route();
  });
}

/* ---------- Coter un achat existant ---------- */
function starInput(initialValue = 0) {
  return `<div class="star-input" id="stars">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-star="${i}" class="${i <= initialValue ? "on" : ""}" aria-label="${i} sur 5">★</button>`).join("")}</div>
    <input type="hidden" name="rating" id="rating" value="${initialValue || ""}">`;
}
function bindStars(form) {
  const set = (v) => { form.querySelector("#rating").value = v || ""; form.querySelectorAll("[data-star]").forEach((b) => b.classList.toggle("on", Number(b.dataset.star) <= v)); };
  form.querySelectorAll("[data-star]").forEach((b) => b.addEventListener("click", () => set(Number(form.querySelector("#rating").value) === Number(b.dataset.star) ? 0 : Number(b.dataset.star))));
}
function rateForm(p, purchase) {
  if (!requireMe() || !purchase) return;
  openDialog({
    title: `Ta cote — ${p.name}`,
    body: `<p class="intro" style="margin:8px 0 0">Achat du ${fmtDate(purchase.purchased_on)}${purchase.store ? ` · ${esc(purchase.store)}` : ""}</p>
      <label>Ta cote</label>${starInput(purchase.rating || 0)}
      <label for="r-comment">Ton avis</label>
      <textarea id="r-comment" name="comment" maxlength="1000" placeholder="Rendement, odeur, durabilité…">${esc(purchase.comment)}</textarea>`,
    onOpen: bindStars,
    onSubmit: async (fd) => {
      await api(`/api/purchases/${purchase.id}`, { method: "PATCH", body: { rating: Number(fd.get("rating")) || null, comment: fd.get("comment") } });
      toast("Cote enregistrée."); detailTab = "avis"; route();
    },
  });
}

/* ---------- Achat avec cote ---------- */
function purchaseForm(p) {
  if (!requireMe()) return;
  openDialog({
    title: `Achat — ${p.name}`,
    body: `<div class="fields">
      <div><label for="b-date">Date</label><input id="b-date" type="date" name="purchased_on" value="${today()}" max="${today()}"></div>
      <div><label for="b-store">Magasin</label><input id="b-store" name="store" maxlength="80" placeholder="Ex. : Amazon, Canadian Tire"></div>
      <div><label for="b-count">Nombre de contenants</label><input id="b-count" name="containers" inputmode="decimal" value="1"></div>
      <div><label for="b-price">Prix payé (total)</label><input id="b-price" name="price" inputmode="decimal" placeholder="0,00 $"></div>
      ${p.container_size ? "" : `<div class="wide"><label for="b-qty">Quantité achetée (${esc(p.unit)})</label><input id="b-qty" name="quantity" inputmode="decimal"><div class="hint">Le format du contenant n'est pas indiqué sur la fiche.</div></div>`}
    </div>
    <label>Ta cote</label>
    <div class="star-input" id="stars">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-star="${i}" aria-label="${i} sur 5">★</button>`).join("")}</div>
    <input type="hidden" name="rating" id="rating">
    <label for="b-comment">Ton avis</label>
    <textarea id="b-comment" name="comment" maxlength="1000" placeholder="Ce que tu en penses : rendement, odeur, durabilité…"></textarea>
    <label class="check" style="display:flex;gap:10px;align-items:center;font-weight:500"><input type="checkbox" name="add_to_stock" checked style="width:22px;min-height:22px"> Ajouter à mon inventaire</label>`,
    onOpen: (form) => {
      const set = (v) => { form.querySelector("#rating").value = v; form.querySelectorAll("[data-star]").forEach((b) => b.classList.toggle("on", Number(b.dataset.star) <= v)); };
      form.querySelectorAll("[data-star]").forEach((b) => b.addEventListener("click", () => set(Number(form.querySelector("#rating").value) === Number(b.dataset.star) ? 0 : Number(b.dataset.star))));
    },
    onSubmit: async (fd) => {
      await api("/api/purchases", { method: "POST", body: {
        product_id: p.id, purchased_on: fd.get("purchased_on"), store: fd.get("store"), containers: fd.get("containers"),
        price: fd.get("price"), quantity: fd.get("quantity") || undefined, rating: Number(fd.get("rating")) || null,
        comment: fd.get("comment"), add_to_stock: fd.get("add_to_stock") === "on",
      } });
      toast("Achat enregistré."); detailTab = "avis"; route();
    },
  });
}

/* ---------- Utilisation avec calcul de dilution ---------- */
function usageForm(p) {
  if (!requireMe()) return;
  const liquid = p.unit === "ml";
  const options = p.dilutions.filter((d) => d.ratio);
  openDialog({
    title: `Utilisation — ${p.name}`,
    body: `<div class="fields">
      <div><label for="u-date">Date</label><input id="u-date" type="date" name="used_on" value="${today()}" max="${today()}"></div>
      <div><label for="u-vehicle">Véhicule</label><input id="u-vehicle" name="vehicle" maxlength="80" placeholder="Ex. : CX-70"></div>
    </div>
    ${liquid ? `<div class="calc-mini">
      <div class="fields">
        <div><label for="u-ratio">Dilution</label>
          <input id="u-ratio" name="dilution" list="u-ratios" placeholder="1:10 ou vide si pur" value="${esc(options[0]?.ratio || "")}">
          <datalist id="u-ratios">${options.map((d) => `<option value="${esc(d.ratio)}">${esc(d.usage)}</option>`).join("")}</datalist></div>
        <div><label for="u-total">Mélange préparé (ml)</label><input id="u-total" inputmode="decimal" placeholder="Ex. : 1000"></div>
      </div>
      <div class="quick-vol">${[500, 750, 1000, 3785].map((v) => `<button type="button" class="chip" data-vol="${v}">${fmtQty(v, "ml")}</button>`).join("")}</div>
    </div>` : ""}
    <label for="u-qty">Quantité de produit utilisée (${esc(p.unit)})</label>
    <input id="u-qty" name="quantity" inputmode="decimal" required>
    <div class="hint" id="u-hint">${liquid ? "Calculée automatiquement à partir du mélange. Modifiable." : ""}</div>
    <label for="u-notes">Notes</label>
    <textarea id="u-notes" name="notes" maxlength="1000" placeholder="Résultat, conditions, temps de contact…"></textarea>`,
    onOpen: (form) => {
      if (!liquid) return;
      const ratio = form.querySelector("#u-ratio"), total = form.querySelector("#u-total"), qty = form.querySelector("#u-qty"), hint = form.querySelector("#u-hint");
      const calc = () => {
        const t = Number(String(total.value).replace(",", "."));
        if (!t) return;
        const parts = ratio.value.trim() ? ratioParts(ratio.value) : 0;
        if (parts === null) { hint.textContent = "Dilution : utiliser le format 1:10."; return; }
        const prod = productFor(t, parts);
        qty.value = Math.round(prod * 10) / 10;
        hint.textContent = `${fmtQty(prod, "ml")} de produit + ${fmtQty(t - prod, "ml")} d'eau = ${fmtQty(t, "ml")}`;
      };
      ratio.addEventListener("input", calc); total.addEventListener("input", calc);
      form.querySelectorAll("[data-vol]").forEach((b) => b.addEventListener("click", () => { total.value = b.dataset.vol; calc(); }));
    },
    onSubmit: async (fd) => {
      if (!String(fd.get("quantity") || "").trim()) throw new Error("Indiquer la quantité de produit utilisée.");
      await api("/api/usages", { method: "POST", body: {
        product_id: p.id, used_on: fd.get("used_on"), vehicle: fd.get("vehicle"), dilution: fd.get("dilution") || "",
        quantity: fd.get("quantity"), notes: fd.get("notes"),
      } });
      toast("Utilisation enregistrée."); detailTab = "usages"; route();
    },
  });
}

/* ---------- Ajustement d'inventaire ---------- */
function stockForm(p, mine) {
  if (!requireMe()) return;
  openDialog({
    title: "Mon inventaire",
    body: `<p class="intro" style="margin:8px 0 0">${esc(p.name)}</p><div class="fields">
      <div><label for="s-qty">Quantité restante (${esc(p.unit)})</label><input id="s-qty" name="quantity" inputmode="decimal" value="${esc(mine?.quantity ?? "")}" required></div>
      <div><label for="s-low">M'avertir sous (${esc(p.unit)})</label><input id="s-low" name="low_threshold" inputmode="decimal" value="${esc(mine?.low_threshold ?? "")}" placeholder="Facultatif"></div>
      <div class="wide"><label for="s-loc">Emplacement</label><input id="s-loc" name="location" maxlength="80" value="${esc(mine?.location ?? "")}" placeholder="Ex. : étagère du haut, garage"></div>
    </div>
    ${p.container_size ? `<div class="quick-vol"><span class="hint" style="margin-right:6px">Raccourcis :</span>${[0, 0.25, 0.5, 1, 2].map((c) => `<button type="button" class="chip" data-c="${c}">${c === 0 ? "Vide" : `${fmtNum(c, 2)} contenant${c > 1 ? "s" : ""}`}</button>`).join("")}</div>` : ""}`,
    onOpen: (form) => form.querySelectorAll("[data-c]").forEach((b) => b.addEventListener("click", () => { form.querySelector("#s-qty").value = Math.round(Number(b.dataset.c) * Number(p.container_size) * 100) / 100; })),
    onSubmit: async (fd) => {
      if (!String(fd.get("quantity") || "").trim()) throw new Error("Indiquer la quantité restante (0 si vide).");
      await api(`/api/stock/${p.id}`, { method: "PUT", body: { quantity: fd.get("quantity"), low_threshold: fd.get("low_threshold"), location: fd.get("location"), version: mine?.version ?? null } });
      toast("Inventaire mis à jour."); route();
    },
  });
}

/* ---------- Calculateur ---------- */
async function renderCalc(params) {
  const products = await api("/api/products").catch(() => []);
  const withDil = products.filter((p) => p.dilutions?.some((d) => d.ratio));
  const preset = withDil.find((p) => p.id === params.get("p"));
  view.innerHTML = `<div class="calc">
    <div class="eyebrow">Outil</div><h1>Calcul de dilution</h1>
    <p class="intro">1:10 = 1 part de produit pour 10 parts d'eau.</p>
    ${withDil.length ? `<label for="c-prod">Produit (facultatif)</label>
      <select id="c-prod"><option value="">— Ratio libre —</option>${withDil.map((p) => `<option value="${esc(p.id)}" ${preset?.id === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
      <div class="chips" id="c-dils" style="margin-top:10px"></div>` : ""}
    <div class="fields">
      <div><label for="c-ratio">Ratio</label><div class="ratio-input">1 : <input id="c-ratio" inputmode="decimal" value="10" aria-label="Parts d'eau"></div></div>
      <div><label for="c-total">Contenant à remplir</label><input id="c-total" inputmode="decimal" value="1000"><div class="hint">En ml</div></div>
    </div>
    <div class="quick-vol">${[[500, "500 ml"], [750, "750 ml"], [1000, "1 L"], [3785, "1 gallon"], [18927, "Seau 5 gal."]].map(([v, l]) => `<button type="button" class="chip" data-vol="${v}">${l}</button>`).join("")}</div>
    <div class="result" id="c-result"></div></div>`;
  const ratio = view.querySelector("#c-ratio"), total = view.querySelector("#c-total"), out = view.querySelector("#c-result");
  const calc = () => {
    const parts = Number(String(ratio.value).replace(",", ".")), t = Number(String(total.value).replace(",", "."));
    if (!(parts >= 0) || !(t > 0)) { out.innerHTML = `<div style="grid-column:1/-1">Entrer un ratio et une quantité.</div>`; return; }
    const prod = productFor(t, parts);
    out.innerHTML = `<div class="prod"><span>Produit</span><strong>${fmtQty(prod, "ml")}</strong><small>${fmtNum(prod / 29.574, 1)} oz liq.</small></div>
      <div><span>Eau</span><strong>${fmtQty(t - prod, "ml")}</strong><small>Total ${fmtQty(t, "ml")}</small></div>`;
  };
  const showDils = (id) => {
    const box = view.querySelector("#c-dils"); if (!box) return;
    const p = withDil.find((x) => x.id === id);
    box.innerHTML = p ? p.dilutions.filter((d) => d.ratio).map((d) => `<button type="button" class="chip" data-r="${esc(ratioParts(d.ratio))}">${esc(d.ratio)} · ${esc(d.usage || "général")}</button>`).join("") : "";
    box.querySelectorAll("[data-r]").forEach((b) => b.addEventListener("click", () => {
      box.querySelectorAll(".chip").forEach((x) => x.classList.remove("active")); b.classList.add("active"); ratio.value = b.dataset.r; calc();
    }));
    box.querySelector("[data-r]")?.click();
  };
  view.querySelector("#c-prod")?.addEventListener("change", (e) => showDils(e.target.value));
  ratio.addEventListener("input", calc); total.addEventListener("input", calc);
  view.querySelectorAll("[data-vol]").forEach((b) => b.addEventListener("click", () => { total.value = b.dataset.vol; calc(); }));
  if (preset) showDils(preset.id);
  calc();
}

/* ---------- Activité ---------- */
function describe(e) {
  const prod = e.product_name ? `<b>${esc(e.product_name)}</b>` : "un produit";
  const d = e.detail || {};
  switch (`${e.entity}:${e.action}`) {
    case "product:create": return `a ajouté ${prod}`;
    case "product:update": return `a modifié ${prod}`;
    case "product:archive": return `a archivé ${prod}`;
    case "product:restore": return `a remis ${prod}`;
    case "purchase:create": return `a acheté ${prod}${d.rating ? ` · ${"★".repeat(d.rating)}` : ""}`;
    case "purchase:rate": return `a coté ${prod}${d.rating ? ` · ${"★".repeat(d.rating)}` : ""}`;
    case "purchase:delete": return `a retiré un achat de ${prod}`;
    case "usage:create": return `a utilisé ${prod}${d.dilution ? ` (${esc(d.dilution)})` : ""}${d.vehicle ? ` sur ${esc(d.vehicle)}` : ""}`;
    case "usage:delete": return `a retiré une utilisation de ${prod}`;
    case "stock:remove": return `a retiré ${prod} de son garage`;
    case "stock:set": return `a ajusté son inventaire de ${prod}`;
    default: return `${esc(e.action)} ${prod}`;
  }
}
async function renderActivity() {
  const rows = await api("/api/activity");
  view.innerHTML = `<div class="eyebrow">Famille et amis</div><h1>Activité</h1><p class="intro">Les dernières actions de tout le monde.</p>
    <section class="panel feed">${rows.length ? `<ul class="list">${rows.map((e) => `<li><span class="avatar">${initial(e.member_name)}</span>
      <div class="body"><div class="what"><b>${esc(e.member_name || "Quelqu'un")}</b> ${describe(e)}</div><div class="meta">${timeAgo(e.created_at)}</div></div></li>`).join("")}</ul>`
      : `<p class="brand-name">Rien pour l'instant.</p>`}</section>`;
}

/* ---------- Routeur ---------- */
async function route() {
  const [path, query = ""] = (location.hash.slice(1) || "/").split("?");
  const params = new URLSearchParams(query);
  const section = path.startsWith("/calcul") ? "calcul" : path.startsWith("/activite") ? "activite" : "produits";
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === section));
  try {
    if (path.startsWith("/produit/")) await renderProduct(path.split("/")[2]);
    else if (section === "calcul") await renderCalc(params);
    else if (section === "activite") await renderActivity();
    else await renderProducts();
  } catch (error) {
    view.innerHTML = `<div class="empty"><h3>Impossible d'afficher la page</h3><p>${esc(error.message)}</p><p><button class="primary" type="button" onclick="location.reload()">Réessayer</button></p></div>`;
  }
}
window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

(async function start() {
  updateWho();
  state.meta = await api("/api/meta").catch(() => state.meta);
  await route();
  if (!state.me) pickMember();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
})();
