import * as pdfjs from "./vendor/pdf.min.mjs";
import * as store from "./backend.js";
pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;

const $ = s => document.querySelector(s);
const TYPES = { academic: "Academic", professional: "Professional" };
let S, sample, cvs = [];               // schema, sample CV, saved CVs
let id = null, cv = null;              // the open CV
let cur = "basics", open = -1;         // section shown in the form, expanded entry
let lastPdf = null, lastPages = 0;

/* ---------- helpers ---------- */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.startsWith("aria") && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
const look = () => cv.look[cv.type];
const fileName = ext => ((cv.basics.name || "CV").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, "") || "CV") + "_CV_" + TYPES[cv.type] + "." + ext;
function download(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function lookFor(t, photo, old = {}) {
  const d = S.templates[t];
  return { size: ["classic", "margin"].includes(t) ? 11 : 10, paper: "a4", spacing: "normal", ...old, template: t, photo, accent: d.accent, font: d.font };
}
function blank() {
  const c = structuredClone(sample);
  delete c.sample;
  return Object.assign(c, { title: "My CV", photo: { shape: "square" }, basics: { name: "", headline: {}, email: "", phone: "", address: "", pubname: "", links: [], extras: [] }, sections: {} });
}
/* Fills in anything an older or hand-edited file is missing. */
function repair(c) {
  if (!c || typeof c !== "object" || Array.isArray(c) || !(c.basics || c.sections)) throw new Error("This file is not a CV Builder file.");
  const b = blank();
  const out = { ...b, ...c };
  delete out.sample;
  if (!TYPES[out.type]) out.type = "academic";
  out.basics = { ...b.basics, ...c.basics, headline: { ...c.basics?.headline } };
  for (const k of ["links", "extras"]) if (!Array.isArray(out.basics[k])) out.basics[k] = [];
  for (const k of ["sections", "custom", "titles", "photo"]) out[k] = { ...c[k] };
  out.look = {}; out.layout = {};
  for (const t of Object.keys(TYPES)) {
    out.look[t] = { ...b.look[t], ...c.look?.[t] };
    if (!S.templates[out.look[t].template]) out.look[t] = b.look[t];
    const rows = (c.layout?.[t] || b.layout[t]).filter(r => S.sections[r.id] || out.custom[r.id]);
    for (const r of [...b.layout[t], ...Object.keys(out.custom).map(id => ({ id, on: true }))])
      if (!rows.some(x => x.id === r.id)) rows.push({ id: r.id, on: false });
    out.layout[t] = rows;
  }
  return out;
}
const info = sid => S.sections[sid] || { kind: cv.custom[sid].kind, one: "entry", title: "Untitled section", labels: { title: "Title", org: "Organisation", note: "Detail" } };
const titleOf = sid => cv.titles[sid] || info(sid).title;
const blankItem = kind => kind === "pub" ? { kind: "journal" } : {};
const filled = e => Object.entries(e).some(([k, v]) => !["kind", "hide"].includes(k) && typeof v === "string" && v.trim());

/* ---------- saving and compiling ---------- */
let saveT, compT, dirty = false, busy = false, again = false;

/* Undo: "base" is the last settled state. Edits less than 0.6 s apart count as one step. */
let past = [], future = [], base = null, settleT = 0;
const snap = () => { const { photo, ...rest } = cv; return { json: JSON.stringify(rest), photo: { ...photo }, cur }; };
function settle() { if (settleT) { clearTimeout(settleT); settleT = 0; base = snap(); } }
function resetUndo() { clearTimeout(settleT); settleT = 0; past = []; future = []; base = snap(); paintUndo(); }
function paintUndo() { $("#undobtn").disabled = !past.length && !settleT; $("#redobtn").disabled = !future.length; }
function step(from, to) {
  settle();
  if (!from.length) return;
  const left = base;
  to.push(base); base = from.pop();
  cv = repair({ ...JSON.parse(base.json), photo: { ...base.photo } });
  const go = from === past ? left.cur : base.cur; // show the section where the change was made
  cur = ["basics", "photo", "design"].includes(go) || S.sections[go] || cv.custom[go] ? go : "basics";
  open = -1; $("#undo")?.remove();
  paintAll(); changed({ track: false }); paintUndo();
}
$("#undobtn").onclick = () => step(past, future);
$("#redobtn").onclick = () => step(future, past);
addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || $("#dlg").open || e.target.matches("input:not([type=checkbox],[type=range]),textarea")) return;
  const k = e.key.toLowerCase();
  if (k === "z") { e.preventDefault(); e.shiftKey ? step(future, past) : step(past, future); }
  if (k === "y") { e.preventDefault(); step(future, past); }
});

function changed({ compile = true, track = true } = {}) {
  if (track) {
    if (!settleT) { past.push(base); if (past.length > 100) past.shift(); future = []; }
    clearTimeout(settleT);
    settleT = setTimeout(settle, 600);
    paintUndo();
  }
  dirty = true;
  setSaved("Saving");
  clearTimeout(saveT);
  saveT = setTimeout(save, 500);
  if (compile) { clearTimeout(compT); compT = setTimeout(compile_, 900); $("#pages").classList.add("old"); }
  paintNotes();
}
function setSaved(t, bad) { $("#saved").textContent = t; $("#saved").classList.toggle("bad", !!bad); }
async function save() {
  clearTimeout(saveT);
  if (!dirty || !id) return;
  dirty = false;
  try { await store.put(id, cv); if (!dirty) setSaved("Saved"); }
  catch (e) { dirty = true; setSaved("Not saved. " + e.message, true); saveT = setTimeout(save, 4000); }
}
addEventListener("visibilitychange", () => document.hidden && save());
addEventListener("beforeunload", e => { if (dirty) { save(); e.preventDefault(); } });

let result = {};
async function compile_() {
  if (busy) { again = true; return; }
  busy = true; again = false; compT = 0;
  const forId = id;
  $("#status").textContent = "Compiling";
  const progress = p => { $("#status").textContent = `Getting LaTeX ready, ${p}%. This download happens once.`; if (p >= 99) $("#status").textContent = "Starting LaTeX"; };
  try {
    const r = await store.build(cv, progress);
    if (forId !== id) return;
    result = r;
    if (r.pdf) {
      const raw = r.pdf;
      delete r.pdf;
      lastPdf = new Blob([raw], { type: "application/pdf" });
      await paint(raw);
      $("#status").textContent = `${lastPages} ${lastPages === 1 ? "page" : "pages"}, compiled with LaTeX in ${(r.ms / 1000).toFixed(1)} s`;
    } else {
      lastPdf = null;
      $("#status").textContent = "Not compiled. " + ($("#pages").children.length ? "The pages above are from the last version that worked." : "");
    }
  } catch (e) {
    result = { error: e instanceof TypeError ? "LaTeX could not be loaded. Check your connection, then reload the page." : e.message };
    $("#status").textContent = "Not compiled.";
  } finally {
    busy = false;
    $("#pdf").disabled = !lastPdf;
    paintNotes();
    if (again || forId !== id) compile_();
    else $("#pages").classList.remove("old");
  }
}
async function paint(raw) {
  const doc = await pdfjs.getDocument({ data: raw, isEvalSupported: false }).promise;
  const box = $("#pages"), dpr = Math.min(devicePixelRatio || 1, 2.5);
  const width = Math.min(Math.max(box.clientWidth - 40, 300), 900), out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i), v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: width / v1.width * dpr });
    const c = h("canvas", { width: vp.width, height: vp.height, role: "img", "aria-label": "Page " + i });
    c.style.width = width + "px";
    await page.render({ canvas: c, canvasContext: c.getContext("2d"), viewport: vp }).promise;
    out.push(c);
  }
  const y = box.scrollTop;
  box.replaceChildren(...out);
  box.scrollTop = y;
  lastPages = doc.numPages;
  doc.loadingTask.destroy();
}
function checks() {
  const out = [], b = cv.basics;
  if (!b.name) out.push("Add your name in Personal details.");
  if (!b.email) out.push("Add an email address in Personal details.");
  if (look().photo && !cv.photo.image) out.push("This template uses a photo. Add one under Photo, or choose the version without a photo.");
  if (cv.type === "professional" && lastPages > 2) out.push(`This professional CV is ${lastPages} pages long. Two is the usual limit, so hide older entries or use tight spacing.`);
  for (const r of cv.layout[cv.type]) {
    if (!r.on || info(r.id).kind !== "entry") continue;
    const es = (cv.sections[r.id] || []).filter(e => filled(e) && !e.hide?.[cv.type]);
    const n = es.filter(e => !e.start && !e.end).length;
    if (n && r.id !== "projects" && !cv.custom[r.id]) out.push(`${titleOf(r.id)} has ${n === 1 ? "an entry" : n + " entries"} without dates.`);
    if (es.some(e => (e.bullets || "").split("\n").some(l => l.length > 230))) out.push(`${titleOf(r.id)} has a bullet point over 230 characters. Shorter ones are easier to scan.`);
  }
  return out;
}
function paintNotes() {
  const kids = [];
  if (result.error)
    kids.push(h("div", { className: "bad" }, result.error, result.log && h("details", {}, h("summary", {}, "Show the LaTeX log"), h("pre", {}, result.log))));
  for (const w of result.warnings || []) kids.push(h("div", { className: "bad" }, w));
  const cs = checks();
  if (cs.length) kids.push(h("details", { open: $("#notes details.ck")?.open, className: "ck" }, h("summary", {}, cs.length === 1 ? "1 suggestion" : cs.length + " suggestions"), h("ul", {}, cs.map(c => h("li", {}, c)))));
  $("#notes").replaceChildren(...kids);
}

/* ---------- top bar ---------- */
function paintBar() {
  $("#cvtitle").textContent = cv.title;
  document.title = cv.title + ", CV Builder";
  for (const b of $("#typeseg").children) { b.setAttribute("aria-checked", b.dataset.type === cv.type); }
  $("#tplbtn").textContent = `${S.templates[look().template].name}, ${look().photo ? "with photo" : "no photo"}`;
  $("#tplbtn").title = "Change template";
}
$("#typeseg").addEventListener("click", e => {
  const t = e.target.dataset.type;
  if (!t || t === cv.type) return;
  cv.type = t; open = -1; paintAll(); changed();
});
$("#typeseg").addEventListener("keydown", e => {
  if (!e.key.startsWith("Arrow")) return;
  const o = [...$("#typeseg").children].find(b => b.dataset.type !== cv.type);
  o.click(); o.focus();
});
$("#paneseg").addEventListener("click", e => { if (e.target.dataset.pane) setPane(e.target.dataset.pane); });
function setPane(p) {
  $("#work").dataset.pane = p;
  for (const b of $("#paneseg").children) b.setAttribute("aria-pressed", b.dataset.pane === p);
  if (p === "view" && lastPdf) lastPdf.arrayBuffer().then(b => paint(new Uint8Array(b)));
}
$("#tplbtn").onclick = () => gallery();
$("#pdf").onclick = async () => {
  if (compT || busy) { clearTimeout(compT); compT = 0; await compile_(); while (busy) await new Promise(r => setTimeout(r, 80)); }
  if (lastPdf) download(lastPdf, fileName("pdf"));
};
function menu(anchor, items) {
  const m = $("#menu"), r = anchor.getBoundingClientRect();
  m.replaceChildren(...items.map(i => i === "-" ? h("hr") : h("button", { role: "menuitem", className: i.danger ? "danger" : "", onclick: () => { closeMenu(); i.run(); } }, i.label, i.sub && h("small", {}, i.sub))));
  m.hidden = false;
  m.style.top = r.bottom + 4 + "px";
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + "px";
  m._from = anchor;
  m.querySelector("button").focus();
}
function closeMenu() { $("#menu").hidden = true; }
addEventListener("pointerdown", e => { if (!$("#menu").hidden && !e.target.closest("#menu")) closeMenu(); });
$("#menu").addEventListener("keydown", e => {
  const bs = [...$("#menu").querySelectorAll("button")], i = bs.indexOf(document.activeElement);
  if (e.key === "Escape") { closeMenu(); $("#menu")._from.focus(); }
  if (e.key === "ArrowDown") { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
  if (e.key === "ArrowUp") { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
});
$("#cvmenu").onclick = async e => {
  const at = e.currentTarget;
  await save();
  cvs = (await store.state()).cvs;
  menu(at, [
    ...cvs.filter(c => c.id !== id).map(c => ({ label: c.title, sub: "Last changed " + new Date(c.changed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }), run: () => load(c.id) })),
    ...(cvs.length > 1 ? ["-"] : []),
    { label: "New CV", run: () => create(blank(), true) },
    { label: "Duplicate this CV", run: () => create({ ...structuredClone(cv), title: cv.title + " copy" }) },
    { label: "Rename", run: rename },
    "-",
    { label: "Export data", sub: "A .json file you can back up or import elsewhere", run: () => download(new Blob([JSON.stringify(cv, null, 1)], { type: "application/json" }), fileName("json")) },
    { label: "Import data", sub: "Opens a .json file as a new CV", run: importFile },
    "-",
    { label: "Older versions and deleted CVs", run: past_ },
    { label: "Delete this CV", danger: true, run: remove },
  ]);
};
$("#more").onclick = e => menu(e.currentTarget, [
  { label: "Download LaTeX files", sub: "A .zip with cv.tex and your photo", run: async () => { try { download(store.source(cv), fileName("zip")); } catch (x) { tell(x.message); } } },
  { label: "Open in Overleaf", sub: "Sends this CV to overleaf.com in a new tab", run: overleaf },
]);
async function overleaf() {
  try {
    const b = store.source(cv);
    const url = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    const f = h("form", { method: "post", action: "https://www.overleaf.com/docs", target: "_blank" },
      h("input", { type: "hidden", name: "snip_uri", value: "data:application/zip;base64," + url.split(",")[1] }),
      h("input", { type: "hidden", name: "main_document", value: "cv.tex" }),
      h("input", { type: "hidden", name: "engine", value: "pdflatex" }));
    document.body.append(f); f.submit(); f.remove();
  } catch (x) { tell(x.message); }
}
function tell(text) { dialog("small", h("div", { className: "in" }, h("p", {}, text)), h("div", { className: "foot" }, h("button", { className: "primary", onclick: () => $("#dlg").close() }, "Close"))); }
function dialog(cls, ...kids) {
  const d = $("#dlg");
  d.className = cls; d.replaceChildren(...kids);
  if (!d.open) d.showModal();
  return d;
}
function rename() {
  const i = h("input", { type: "text", value: cv.title, id: "rn" });
  const go = () => { cv.title = i.value.trim() || cv.title; $("#dlg").close(); paintBar(); changed({ compile: false }); };
  i.onkeydown = e => e.key === "Enter" && go();
  dialog("small", h("div", { className: "in" }, h("h2", {}, "Rename CV"), h("label", { className: "f" }, h("span", {}, "Name (only you see this)"), i)),
    h("div", { className: "foot" }, h("button", { onclick: () => $("#dlg").close() }, "Cancel"), h("button", { className: "primary", onclick: go }, "Rename")));
  i.select();
}
function remove() {
  dialog("small", h("div", { className: "in" }, h("h2", {}, "Delete this CV?"), h("p", {}, `“${cv.title}” can be restored later from “Older versions and deleted CVs”.`)),
    h("div", { className: "foot" }, h("button", { onclick: () => $("#dlg").close() }, "Keep it"), h("button", { className: "primary", onclick: async () => {
      clearTimeout(saveT); dirty = false;
      await store.remove(id); $("#dlg").close(); id = null; start();
    } }, "Delete")));
}
const isEmpty = () => !cv.basics.name && !Object.values(cv.sections).some(x => Array.isArray(x) ? x.some(filled) : x?.text);
async function past_() {
  await save();
  const { versions, deleted } = await store.history(id);
  const when = t => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const size = c => Object.values(c.sections || {}).reduce((n, x) => n + (Array.isArray(x) ? x.filter(filled).length : x?.text ? 1 : 0), 0);
  const line = (c, t, ...acts) => h("div", { className: "acts" }, h("span", { style: "flex:1;min-width:180px" }, `${c.title}, ${when(t)}`, h("br"), h("small", {}, `${size(c.cv)} filled entries`)), ...acts);
  dialog("small", h("div", { className: "in" }, h("h2", {}, "Older versions"),
    h("p", { className: "help" }, "Saved about every five minutes while you edit. A version opens as a new CV, so nothing is replaced."),
    versions.length ? versions.map(v => line(v, v.changed, h("button", { onclick: () => { $("#dlg").close(); create({ ...repair(v.cv), title: v.title + " (older)" }); } }, "Open a copy"))) : h("p", {}, "None yet for this CV."),
    h("h2", { style: "margin-top:26px" }, "Deleted CVs"),
    deleted.length ? deleted.map(d => line(d, d.deleted, h("button", { onclick: async () => { const old = id, empty = isEmpty(); await store.restore(d.id); $("#dlg").close(); await load(d.id); if (empty) await store.erase(old); } }, "Restore"), h("button", { className: "danger", onclick: async () => { await store.erase(d.id); past_(); } }, "Delete forever"))) : h("p", {}, "None.")),
    h("div", { className: "foot" }, h("button", { className: "primary", onclick: () => $("#dlg").close() }, "Close")));
}
function pickFile(accept, then) { const i = h("input", { type: "file", accept }); i.onchange = () => i.files[0] && then(i.files[0]); i.click(); }
function importFile() {
  pickFile(".json,application/json", async f => {
    try { const c = repair(JSON.parse(await f.text())), old = id, empty = isEmpty(); $("#dlg").close(); await create(c); if (empty) await store.erase(old); }
    catch (e) { tell(e instanceof SyntaxError ? "This file is not a CV Builder file." : e.message); }
  });
}
async function create(c, choose) {
  await save();
  await load(await store.create(c));
  if (choose) gallery(true);
}
async function load(cid) {
  await save();
  const c = repair(await store.get(cid));
  id = cid; cv = c; cur = "basics"; open = -1; lastPdf = null; lastPages = 0; result = {};
  try { localStorage.setItem("cv", cid); } catch {}
  $("#pages").replaceChildren();
  $("#pdf").disabled = true;
  setSaved("Saved");
  resetUndo(); paintAll(); compile_();
}

/* ---------- template gallery ---------- */
function gallery(fresh) {
  let type = cv.type, photo = look().photo, tpl = look().template;
  const draw = () => {
    const seg = (label, opts, val, set) => h("div", {}, h("span", { className: "lab" }, label), h("div", { className: "seg" }, opts.map(([v, t]) => h("button", { "aria-pressed": String(v === val), onclick: () => { set(v); draw(); } }, t))));
    const use = () => {
      const same = cv.look[type].template === tpl;
      cv.type = type;
      cv.look[type] = same ? { ...cv.look[type], photo } : lookFor(tpl, photo, { paper: cv.look[type].paper, spacing: cv.look[type].spacing });
      $("#dlg").close(); paintAll(); changed();
    };
    const d = $("#dlg"), y = d.scrollTop;
    dialog("", h("div", { className: "in" }, h("h2", {}, "Choose a template"),
      h("div", { className: "choices" },
        seg("Type of CV", Object.entries(TYPES), type, v => { type = v; photo = cv.look[v].photo; tpl = cv.look[v].template; }),
        seg("Photo", [[false, "Without photo"], [true, "With photo"]], photo, v => photo = v)),
      h("p", { className: "help" }, type === "academic" ? "Leads with education, research and publications. Can run to several pages." : "Leads with your profile and work experience. Best kept to one or two pages.", " ",
        photo ? "Employers in the UK, Ireland, US, Canada and Australia usually prefer CVs without a photo." : ""),
      fresh && h("p", { className: "help" }, "Your CV is saved only in this browser, on this device. Nobody else can see it. Use Export data to back it up or move it."),
      h("div", { className: "gal" }, Object.entries(S.templates).map(([k, t]) => h("button", { "aria-pressed": String(k === tpl), onclick: () => { tpl = k; draw(); }, ondblclick: use },
        h("img", { src: `thumbs/${type}-${k}-${photo ? "photo" : "plain"}.png`, alt: "", loading: "eager" }), h("b", {}, t.name), h("span", {}, t.about))))),
      h("div", { className: "foot" },
        fresh ? h("button", { className: "plain", onclick: importFile }, "Import a .json file") : null,
        fresh ? h("button", { className: "plain", style: "margin-right:auto", onclick: past_ }, "Restore a deleted CV") : null,
        fresh ? h("button", { onclick: () => { const c = structuredClone(sample); Object.assign(cv, { basics: c.basics, sections: c.sections, photo: c.photo }); use(); } }, "Start from the sample") : h("button", { onclick: () => d.close() }, "Cancel"),
        h("button", { className: "primary", onclick: use }, fresh ? "Start with an empty CV" : "Use this template")));
    d.scrollTop = y;
    d.querySelector(".gal [aria-pressed=true]").focus({ preventScroll: true });
  };
  draw();
}

/* ---------- section list ---------- */
let dragId = null;
function paintRail() {
  const rows = cv.layout[cv.type];
  const go = (k, t) => h("div", { className: "row" + (cur === k ? " cur" : "") }, h("button", { className: "go", "aria-current": cur === k ? "true" : null, onclick: () => show(k) }, t));
  const move = (sid, to) => { const i = rows.findIndex(r => r.id === sid); const [r] = rows.splice(i, 1); rows.splice(Math.max(0, Math.min(to, rows.length)), 0, r); paintRail(); changed(); };
  const y = $("#rail").scrollTop;
  $("#rail").replaceChildren(
    go("basics", "Personal details"), go("photo", "Photo"), go("design", "Fonts and colour"), h("hr"),
    h("p", {}, `Sections in the ${cv.type} CV. Tick to include, drag to reorder.`),
    ...rows.map((r, i) => {
      const data = cv.sections[r.id], n = Array.isArray(data) ? data.filter(filled).length : 0;
      const el = h("div", { className: "row" + (cur === r.id ? " cur" : "") + (r.on ? "" : " off"), draggable: true },
        h("button", { className: "grip", "aria-label": `Move ${titleOf(r.id)}. Use the up and down arrow keys.`, "data-id": r.id, onkeydown: e => {
          const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!d) return;
          e.preventDefault(); move(r.id, i + d); $(`#rail [data-id="${r.id}"]`).focus();
        } }, "⠿"),
        h("button", { className: "go", "aria-current": cur === r.id ? "true" : null, onclick: () => show(r.id) }, titleOf(r.id), n ? h("span", { className: "n" }, n) : null),
        h("input", { type: "checkbox", checked: r.on, "aria-label": "Include " + titleOf(r.id), onchange: e => { r.on = e.target.checked; paintRail(); changed(); } }));
      el.ondragstart = e => { dragId = r.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.id); };
      el.ondragover = e => { if (dragId && dragId !== r.id) { e.preventDefault(); el.classList.add("drop"); } };
      el.ondragleave = () => el.classList.remove("drop");
      el.ondrop = e => { e.preventDefault(); if (!dragId) return; const from = rows.findIndex(x => x.id === dragId); move(dragId, from < i ? i - 1 : i); };
      el.ondragend = () => { dragId = null; };
      return el;
    }),
    h("button", { className: "plain", onclick: addSection }, "Add a section"));
  $("#rail").scrollTop = y;
}
function addSection() {
  const t = h("input", { type: "text", placeholder: "Volunteering" });
  const k = h("select", {}, [["entry", "Roles with dates and bullet points"], ["line", "One-line items with a date"], ["pair", "Label and text"], ["text", "A paragraph"]].map(([v, l]) => h("option", { value: v }, l)));
  const go = () => {
    const sid = "x" + Date.now().toString(36);
    cv.custom[sid] = { kind: k.value }; cv.titles[sid] = t.value.trim() || "Untitled section";
    for (const ty of Object.keys(TYPES)) cv.layout[ty].push({ id: sid, on: ty === cv.type });
    $("#dlg").close(); show(sid); changed();
  };
  dialog("small", h("div", { className: "in" }, h("h2", {}, "Add a section"), h("div", { className: "grid" }, h("label", { className: "f wide" }, h("span", {}, "Heading"), t), h("label", { className: "f wide" }, h("span", {}, "What goes in it"), k))),
    h("div", { className: "foot" }, h("button", { onclick: () => $("#dlg").close() }, "Cancel"), h("button", { className: "primary", onclick: go }, "Add section")));
  t.focus();
}
function show(k) { cur = k; open = -1; paintRail(); paintForm(); $("#form").scrollTop = 0; if (innerWidth <= 680) $("#form").scrollIntoView(); }
function paintAll() { paintBar(); paintRail(); paintForm(); paintNotes(); setPane($("#work").dataset.pane); }

/* ---------- form ---------- */
function field(obj, key, label, o = {}) {
  const el = o.area ? h("textarea", { value: obj[key] || "", rows: o.rows || 4, placeholder: o.ph || "" }) : h("input", { type: o.type || "text", value: obj[key] || "", placeholder: o.ph || "", autocomplete: "off" });
  el.addEventListener("input", () => { obj[key] = el.value; o.after?.(); changed(); });
  if (!o.raw) el.addEventListener("keydown", e => {
    const m = (e.ctrlKey || e.metaKey) && { b: "**", i: "*" }[e.key.toLowerCase()];
    if (!m) return;
    e.preventDefault();
    const [a, b] = [el.selectionStart, el.selectionEnd];
    el.setRangeText(m + el.value.slice(a, b) + m, a, b, "end");
    if (a === b) el.selectionStart = el.selectionEnd = a + m.length;
    el.dispatchEvent(new Event("input"));
  });
  return h("label", { className: "f" + (o.wide || o.area ? " wide" : "") }, h("span", {}, label, o.hint ? h("small", {}, " " + o.hint) : null), el);
}
const FORMAT = () => h("p", { className: "help" }, "Formatting: ", h("code", {}, "**bold**"), " ", h("code", {}, "*italic*"), " ", h("code", {}, "[text](link)"), " ", h("code", {}, "$maths$"));

function paintForm() {
  const f = $("#form");
  if (cur === "basics") return f.replaceChildren(...basics());
  if (cur === "photo") return f.replaceChildren(...photoForm());
  if (cur === "design") return f.replaceChildren(...design());
  const s = info(cur), row = cv.layout[cv.type].find(r => r.id === cur);
  const head = [h("h2", {}, titleOf(cur)), s.help && h("p", { className: "help" }, s.help),
    !row.on && h("p", { className: "help" }, `Not included in the ${cv.type} CV. `, h("button", { className: "plain", onclick: () => { row.on = true; paintRail(); paintForm(); changed(); } }, "Include it"))];
  const tail = h("details", { style: "margin-top:26px" }, h("summary", {}, "Section settings"), h("div", { className: "grid", style: "margin-top:12px" },
    field(cv.titles, cur, "Heading on the CV", { ph: s.title, raw: true, after: () => { paintRail(); $("#form h2").textContent = titleOf(cur); } }),
    cv.custom[cur] && h("div", { className: "f", style: "justify-content:end;align-items:start" }, h("button", { className: "danger", onclick: () => {
      const k = cur; delete cv.custom[k]; delete cv.titles[k]; delete cv.sections[k];
      for (const t in TYPES) cv.layout[t] = cv.layout[t].filter(r => r.id !== k);
      show("basics"); changed();
    } }, "Delete this section and its content"))));
  if (s.kind === "text") {
    if (!cv.sections[cur]) cv.sections[cur] = { text: "" };
    return f.replaceChildren(...[...head, h("div", { className: "grid" }, field(cv.sections[cur], "text", "Text", { area: true, rows: 9 })), FORMAT(), tail].filter(Boolean));
  }
  const items = cv.sections[cur] ||= [];
  const add = (...es) => { items.push(...es); open = items.length - 1; paintForm(); paintRail(); $("#form .entry:nth-of-type(1)") && $("#form .body input, #form .body select")?.focus(); };
  f.replaceChildren(...[...head,
    h("div", {}, items.map((e, i) => entry(s, items, e, i))),
    h("div", { className: "acts" }, h("button", { onclick: () => add(blankItem(s.kind)) }, "Add " + (/^[aeiou]/.test(s.one) ? "an " : "a ") + s.one),
      s.kind === "pub" && h("button", { onclick: () => bib(add) }, "Paste BibTeX")),
    s.kind === "pub" && h("div", { className: "acts" }, h("label", { className: "check" }, h("input", { type: "checkbox", checked: cv.groupPubs, onchange: e => { cv.groupPubs = e.target.checked; changed(); } }), "Group by type (journal, conference, preprint)")),
    s.kind !== "ref" && items.length > 0 && h("div", { style: "margin-top:16px" }, FORMAT()), tail].filter(Boolean));
}
function entry(s, items, e, i) {
  const nm = h("b", {}), sub = h("span", {});
  const name = () => {
    nm.textContent = e.title || "New " + s.one;
    sub.textContent = [s.kind === "pub" ? e.venue : s.kind === "pair" ? e.note : e.org, s.kind === "pub" ? e.year : e.date || [e.start, e.end].filter(Boolean).join(" to ")].filter(Boolean).join(", ");
    el.classList.toggle("hid", !!e.hide?.[cv.type]);
  };
  const act = fn => () => { fn(); paintForm(); paintRail(); changed(); };
  const swap = d => act(() => { [items[i], items[i + d]] = [items[i + d], items[i]]; if (open === i) open = i + d; else if (open === i + d) open = i; });
  const el = h("div", { className: "entry" }, h("div", { className: "top" },
    h("button", { className: "name", "aria-expanded": String(open === i), onclick: () => { open = open === i ? -1 : i; paintForm(); } }, nm, sub),
    h("button", { className: "icon", disabled: i === 0, "aria-label": "Move up", title: "Move up", onclick: swap(-1) }, "↑"),
    h("button", { className: "icon", disabled: i === items.length - 1, "aria-label": "Move down", title: "Move down", onclick: swap(1) }, "↓")));
  name();
  if (open !== i) return el;
  const L = s.labels || {}, F = (k, l, o = {}) => field(e, k, l, { after: () => { name(); paintRail(); }, ...o });
  let fs;
  if (s.kind === "entry") fs = [F("title", L.title), F("org", L.org), F("start", "Start", { ph: "Sep 2022", raw: true }), F("end", "End", { ph: "Present", raw: true }), F("place", "Place"), F("link", "Link", { hint: "(optional)", ph: "https://", raw: true }), F("note", L.note, { wide: true, hint: "(optional)" }), F("bullets", "Bullet points", { area: true, hint: "(one per line)", rows: 5 })];
  if (s.kind === "line") fs = [F("title", L.title), F("org", L.org), F("date", "Date", { raw: true }), F("link", "Link", { hint: "(optional)", ph: "https://", raw: true }), F("note", L.note, { wide: true, hint: "(optional)" })];
  if (s.kind === "pair") fs = [F("title", L.title || "Label"), F("note", L.note || "Text", { wide: true })];
  if (s.kind === "ref") fs = [F("title", "Name"), F("position", "Position"), F("org", "Institution or company"), F("email", "Email", { type: "email", raw: true }), F("phone", "Phone", { raw: true }), F("note", "How they know you", { hint: "(optional)" })];
  if (s.kind === "pub") {
    const k = h("select", { onchange: () => { e.kind = k.value; changed(); } }, Object.entries(S.pubKinds).map(([v, l]) => h("option", { value: v, selected: v === e.kind }, l)));
    fs = [F("title", "Title", { wide: true }), F("authors", "Authors", { wide: true, ph: "A. First, B. Second", raw: true }), h("label", { className: "f" }, h("span", {}, "Type"), k), F("venue", "Journal, conference or repository"), F("volume", "Volume, issue, pages", { ph: "12(3), 201–219", raw: true }), F("year", "Year", { raw: true }), F("status", "Status", { ph: "Under review, accepted" }), F("link", "DOI or link", { raw: true })];
  }
  el.append(h("div", { className: "body" }, h("div", { className: "grid" }, fs),
    h("div", { className: "acts" }, h("div", { className: "showin" }, h("span", { className: "lab" }, "Show in"), Object.entries(TYPES).map(([t, l]) => h("label", {}, h("input", { type: "checkbox", checked: !e.hide?.[t], onchange: x => { (e.hide ||= {})[t] = !x.target.checked; name(); changed(); } }), l))),
      h("button", { className: "plain", style: "margin-left:auto", onclick: act(() => { items.splice(i + 1, 0, structuredClone(e)); open = i + 1; }) }, "Duplicate"),
      h("button", { className: "plain danger", onclick: act(() => { items.splice(i, 1); open = -1; undo(items, i, e); }) }, "Delete"))));
  return el;
}
let undoT;
function undo(items, i, e) {
  $("#undo")?.remove(); clearTimeout(undoT);
  const b = h("button", { id: "undo", style: "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:9;box-shadow:0 4px 16px #14232e55", onclick: () => { items.splice(i, 0, e); b.remove(); paintForm(); paintRail(); changed(); } }, "Entry deleted. Undo");
  document.body.append(b); undoT = setTimeout(() => b.remove(), 8000);
}
function bib(add) {
  const t = h("textarea", { rows: 11, placeholder: "@article{key,\n  author = {…},\n  title = {…},\n  …\n}" }), msg = h("p", { className: "help", role: "status" });
  dialog("small", h("div", { className: "in" }, h("h2", {}, "Paste BibTeX"), h("label", { className: "f" }, h("span", {}, "One or more entries, for example from Google Scholar"), t), msg),
    h("div", { className: "foot" }, h("button", { onclick: () => $("#dlg").close() }, "Cancel"), h("button", { className: "primary", onclick: async () => {
      try {
        const items = store.bibtex(t.value);
        if (!items.length) { msg.textContent = "No entries found. Each one should start with @article{ or similar and have a title."; return; }
        $("#dlg").close(); add(...items); open = -1; paintForm(); changed();
      } catch (e) { msg.textContent = e.message; }
    } }, "Add publications")));
  t.focus();
}
function rowsOf(list, keys, addLabel) {
  const wrap = h("div");
  const draw = () => wrap.replaceChildren(...list.map((l, i) => h("div", { className: "linkrow" },
    ...keys.map(([k, ph]) => h("input", { type: "text", value: l[k] || "", placeholder: ph, "aria-label": ph, oninput: e => { l[k] = e.target.value; changed(); } })),
    h("button", { className: "icon", "aria-label": "Remove", title: "Remove", onclick: () => { list.splice(i, 1); draw(); changed(); } }, "✕"))),
    h("button", { onclick: () => { list.push({}); draw(); wrap.querySelector(".linkrow:last-of-type input").focus(); } }, addLabel));
  draw();
  return wrap;
}
function basics() {
  const b = cv.basics;
  return [h("h2", {}, "Personal details"), h("p", { className: "help" }, "Shared by both CV types, except the line under your name."),
    h("div", { className: "grid" }, field(b, "name", "Full name", { raw: true, wide: true }),
      field(b.headline, cv.type, `Line under your name, ${cv.type} CV`, { wide: true, ph: cv.type === "academic" ? "PhD applicant in applied probability" : "Data analyst", hint: "(optional)" }),
      field(b, "email", "Email", { type: "email", raw: true }), field(b, "phone", "Phone", { type: "tel", raw: true }),
      field(b, "address", "Address or city", { wide: true, raw: true }),
      field(b, "pubname", "Your name as printed in publications", { wide: true, raw: true, ph: "M. Lindqvist; Maya Lindqvist", hint: "(shown in bold; separate variants with ;)" })),
    h("h3", { style: "margin:24px 0 8px" }, "Links"), rowsOf(b.links, [["label", "Label (optional)"], ["url", "Address, e.g. orcid.org/0000-…"]], "Add a link"),
    h("h3", { style: "margin:24px 0 4px" }, "Other details"), h("p", { className: "help" }, "Only if the application asks, such as nationality or date of birth."), rowsOf(b.extras, [["label", "Label, e.g. Nationality"], ["value", "Detail"]], "Add a detail")];
}
function design() {
  const l = look();
  const pick = (key, label, opts) => { const s = h("select", { onchange: () => { l[key] = key === "size" ? +s.value : s.value; changed(); } }, opts.map(([v, t]) => h("option", { value: v, selected: v === l[key] }, t))); return h("label", { className: "f" }, h("span", {}, label), s); };
  const set = c => { l.accent = c; paintForm(); changed(); };
  return [h("h2", {}, "Fonts and colour"), h("p", { className: "help" }, `These apply to the ${cv.type} CV only.`),
    h("div", { className: "lab", style: "margin-bottom:7px" }, "Accent colour"),
    h("div", { className: "sw", style: "margin-bottom:20px" }, S.accents.map(c => h("button", { style: "background:" + c, "aria-label": "Colour " + c, "aria-pressed": String(c === l.accent), onclick: () => set(c) })),
      h("input", { type: "color", value: l.accent, "aria-label": "Custom colour", onchange: e => set(e.target.value) })),
    h("div", { className: "grid" }, pick("font", "Font", Object.entries(S.fonts)), pick("size", "Text size", [[10, "10 pt"], [11, "11 pt"], [12, "12 pt"]]),
      pick("spacing", "Spacing and margins", [["tight", "Tight"], ["normal", "Normal"], ["roomy", "Roomy"]]), pick("paper", "Paper", [["a4", "A4"], ["letter", "US Letter"]])),
    h("div", { className: "acts" }, h("button", { onclick: () => gallery() }, "Change template"))];
}

/* ---------- photo ---------- */
const RATIO = { square: 1, circle: 1, portrait: 45 / 35 };
function photoForm() {
  const p = cv.photo;
  const take = async file => {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }), k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
      const c = h("canvas", { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) }), g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      Object.assign(p, { src: c.toDataURL("image/jpeg", .9), zoom: 1, x: .5, y: .42 });
      await cropPhoto(); paintForm(); changed();
    } catch { tell("This image could not be opened. Use a JPG, PNG or WebP file."); }
  };
  const on = look().photo;
  const out = [h("h2", {}, "Photo"), h("p", { className: "help" }, on ? `Used in the ${cv.type} CV.` : `The ${cv.type} CV uses a template without a photo, so nothing here is printed on it. `, !on && h("button", { className: "plain", onclick: () => { look().photo = true; paintAll(); changed(); } }, "Use the version with a photo"))];
  const choose = () => pickFile("image/*", take);
  const zone = h("div", { className: "dropzone", ondragover: e => { e.preventDefault(); zone.classList.add("over"); }, ondragleave: () => zone.classList.remove("over"), ondrop: e => { e.preventDefault(); zone.classList.remove("over"); e.dataTransfer.files[0] && take(e.dataTransfer.files[0]); } },
    h("button", { className: p.image ? "" : "primary", onclick: choose }, p.image ? "Choose a different photo" : "Choose a photo"), h("p", { className: "help", style: "margin:8px auto 0" }, "or drop one here. It stays on this device."));
  if (!p.image) return [...out, zone];
  if (!p.src) p.src = p.image, p.zoom = 1, p.x = p.y = .5;
  const W = 250, H = Math.round(W * RATIO[p.shape] || W), dpr = devicePixelRatio || 1;
  const cvs = h("canvas", { width: W * dpr, height: H * dpr, tabIndex: 0, role: "img", "aria-label": "Photo crop. Drag, or use the arrow keys, to move it." });
  Object.assign(cvs.style, { width: W + "px", height: H + "px", borderRadius: p.shape === "circle" ? "50%" : "0" });
  const img = new Image(), draw = () => drawCrop(cvs, img, p);
  img.onload = draw; img.src = p.src;
  const nudge = (dx, dy) => { const v = view(img, p, W / H); p.x = v.cx - dx * v.w / W / img.width; p.y = v.cy - dy * v.h / H / img.height; draw(); };
  let at = null, t;
  const done = () => { clearTimeout(t); t = setTimeout(async () => { await cropPhoto(); changed(); }, 200); };
  cvs.onpointerdown = e => { at = [e.clientX, e.clientY]; cvs.setPointerCapture(e.pointerId); };
  cvs.onpointermove = e => { if (at) { nudge(e.clientX - at[0], e.clientY - at[1]); at = [e.clientX, e.clientY]; } };
  cvs.onpointerup = cvs.onpointercancel = () => { at = null; done(); };
  cvs.onkeydown = e => { const d = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }[e.key]; if (d) { e.preventDefault(); nudge(...d); done(); } };
  const shape = h("select", { onchange: async () => { p.shape = shape.value; await cropPhoto(); paintForm(); changed(); } }, [["square", "Square"], ["circle", "Circle"], ["portrait", "Passport (35 × 45)"]].map(([v, l]) => h("option", { value: v, selected: v === p.shape }, l)));
  return [...out, zone, h("div", { className: "crop" }, cvs, h("div", {},
    h("label", { className: "f" }, h("span", {}, "Shape"), shape),
    h("label", { className: "f" }, h("span", {}, "Zoom"), h("input", { type: "range", min: 1, max: 4, step: .01, value: p.zoom || 1, oninput: e => { p.zoom = +e.target.value; draw(); done(); } })),
    h("p", { className: "help" }, "Drag the photo to centre your face."),
    h("button", { className: "danger", style: "justify-self:start", onclick: () => { cv.photo = { shape: p.shape }; paintForm(); changed(); } }, "Remove photo")))];
}
function view(img, p, ratio) {
  let w = img.width, hh = w / ratio;
  if (hh > img.height) { hh = img.height; w = hh * ratio; }
  w /= p.zoom || 1; hh /= p.zoom || 1;
  const lim = (c, half) => Math.min(1 - half, Math.max(half, c ?? .5));
  return { w, h: hh, cx: lim(p.x, w / 2 / img.width), cy: lim(p.y, hh / 2 / img.height) };
}
function drawCrop(c, img, p) {
  const v = view(img, p, c.width / c.height), g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(img, v.cx * img.width - v.w / 2, v.cy * img.height - v.h / 2, v.w, v.h, 0, 0, c.width, c.height);
}
async function cropPhoto() {
  const p = cv.photo, img = new Image();
  img.src = p.src; await img.decode();
  const c = h("canvas", { width: 700, height: Math.round(700 * (RATIO[p.shape] || 1)) });
  drawCrop(c, img, p);
  p.image = c.toDataURL("image/jpeg", .9);
}

/* ---------- start ---------- */
let rz, lastW = 0;
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(async () => {
  const w = $("#pages").clientWidth;
  if (w && Math.abs(w - lastW) > 30 && lastPdf && !busy) paint(new Uint8Array(await lastPdf.arrayBuffer()));
  lastW = w || lastW;
}, 250); }).observe($("#view"));

async function start() {
  const st = await store.state();
  S = st.schema; sample = st.sample; cvs = st.cvs;
  let want; try { want = localStorage.getItem("cv"); } catch {}
  const pick = cvs.find(c => c.id === want) || cvs[0];
  if (pick) return load(pick.id);
  await create(blank(), true);
}
start().catch(e => { $("#status").textContent = e.message; $("#form").textContent = "CV Builder could not start: " + e.message; });
