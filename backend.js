/* Storage (IndexedDB) and compiling. Everything stays in this browser. */
import { SCHEMA, render } from "./latex.js";
import { parse } from "./bibtex.js";
import { compile } from "./engine.js";

const KEEP = 20, EVERY = 5 * 60e3; // older versions kept per CV, and how far apart
let dbp;
const db = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open("cv-builder", 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore("cvs", { keyPath: "id" });
    r.result.createObjectStore("versions", { keyPath: ["id", "changed"] });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(new Error("This browser is blocking storage, so CVs can't be saved. Private windows often do this."));
});
async function tx(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(["cvs", "versions"], mode);
    let out;
    fn(t.objectStore("cvs"), t.objectStore("versions"), v => out = v);
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => no(new Error(t.error?.name === "QuotaExceededError" ? "The browser's storage is full. Delete an old CV or use a smaller photo." : "The browser could not save this CV."));
  });
}
const all = store => tx("readonly", (c, v, out) => { (store === "cvs" ? c : v).getAll().onsuccess = e => out(e.target.result); });
const one = id => tx("readonly", (c, v, out) => { c.get(id).onsuccess = e => out(e.target.result); });
const range = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

export async function state() {
  const [sample, cvs] = await Promise.all([fetch(new URL("./sample.json", import.meta.url)).then(r => r.json()), all("cvs")]);
  return { schema: SCHEMA, sample, cvs: cvs.filter(c => !c.deleted).map(({ id, title, changed }) => ({ id, title, changed })).sort((a, b) => b.changed - a.changed) };
}
export async function create(cv) {
  const id = crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), "");
  await tx("readwrite", c => c.put({ id, title: cv.title, changed: Date.now(), cv }));
  navigator.storage?.persist?.().catch(() => {});
  return id;
}
export async function get(id) {
  const r = await one(id);
  if (!r) throw new Error("That CV no longer exists in this browser.");
  return r.cv;
}
export const put = (id, cv) => tx("readwrite", (c, v) => {
  c.get(id).onsuccess = e => {
    const old = e.target.result;
    c.put({ id, title: cv.title, changed: Date.now(), cv });
    if (!old) return;
    v.getAllKeys(range(id)).onsuccess = e => {
      const keys = e.target.result, last = keys.at(-1)?.[1] || 0;
      if (Date.now() - last < EVERY) return;
      v.put({ id, changed: old.changed, title: old.title, cv: old.cv });
      for (const k of keys.slice(0, Math.max(0, keys.length + 1 - KEEP))) v.delete(k);
    };
  };
});
const flag = (id, deleted) => tx("readwrite", c => { c.get(id).onsuccess = e => { const r = e.target.result; if (r) c.put({ ...r, deleted }); }; });
export const remove = id => flag(id, Date.now());
export const restore = id => flag(id, 0);
export const erase = id => tx("readwrite", (c, v) => { c.delete(id); v.delete(range(id)); });
export async function history(id) {
  const [cvs, versions] = await Promise.all([all("cvs"), all("versions")]);
  return { deleted: cvs.filter(c => c.deleted).sort((a, b) => b.deleted - a.deleted), versions: versions.filter(v => v.id === id).sort((a, b) => b.changed - a.changed) };
}

function explain(log) {
  const out = [];
  for (const m of log.matchAll(/^! ?(.+)$/gm)) {
    let msg = m[1].trim(), f;
    if (msg.startsWith("==>") || msg.includes("Emergency stop")) continue;
    const near = log.slice(m.index + m[0].length).slice(0, 600).match(/^l\.\d+ (.*)$/m);
    if ((f = msg.match(/File [`'](.+?)' not found/))) msg = `The LaTeX bundle on this site doesn't include ${f[1]}.`;
    else if (msg.includes("Undefined control sequence") && near) msg = `LaTeX doesn't know the command ${near[1].match(/\\[A-Za-z]+/g)?.at(-1) || "used"}. Check the maths between $ signs.`;
    else msg = "LaTeX reported: " + msg;
    if (!out.includes(msg)) out.push(msg);
  }
  return out.slice(0, 6);
}
export async function build(cv, progress) {
  const { tex, photo, dropped } = render(cv);
  const r = await compile(tex, photo, progress), notes = explain(r.log);
  if (dropped.length) notes.push(`These characters aren't in the CV fonts and were left out: ${dropped.slice(0, 15).join(" ")}`);
  return r.pdf ? { pdf: r.pdf, warnings: notes, ms: r.ms } : { error: notes[0] || "LaTeX could not make a PDF.", log: r.log.slice(-6000) };
}
export const bibtex = parse;

/* A plain .zip (stored, not compressed) with cv.tex and the photo. */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
const crc = d => { let c = ~0; for (const b of d) c = CRC[(c ^ b) & 255] ^ c >>> 8; return ~c >>> 0; };
export function source(cv) {
  const { tex, photo } = render(cv), enc = new TextEncoder();
  const files = [["cv.tex", enc.encode(tex)], ...(photo ? [["photo.jpg", photo]] : [])], parts = [], dir = [];
  let off = 0;
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5, date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  const rec = (sig, len, fill) => { const v = new DataView(new ArrayBuffer(len)); v.setUint32(0, sig, true); fill((o, x) => v.setUint16(o, x, true), (o, x) => v.setUint32(o, x, true)); return new Uint8Array(v.buffer); };
  for (const [n, d] of files) {
    const nm = enc.encode(n), c = crc(d);
    const same = (w, l, o) => { w(o, 20); w(o + 6, time); w(o + 8, date); l(o + 10, c); l(o + 14, d.length); l(o + 18, d.length); w(o + 22, nm.length); };
    const head = rec(0x04034b50, 30, (w, l) => same(w, l, 4)), at = off;
    parts.push(head, nm, d); off += 30 + nm.length + d.length;
    dir.push(rec(0x02014b50, 46, (w, l) => { w(4, 20); same(w, l, 6); l(42, at); }), nm);
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  return new Blob([...parts, ...dir, rec(0x06054b50, 22, (w, l) => { w(8, files.length); w(10, files.length); l(12, size); l(16, off); })], { type: "application/zip" });
}
