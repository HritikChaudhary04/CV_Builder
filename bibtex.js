/* A small BibTeX reader: enough for entries copied from Google Scholar, Zotero or a journal page. */
const ACCENT = { "'": "\u0301", "`": "\u0300", "^": "\u0302", '"': "\u0308", "~": "\u0303", "=": "\u0304", ".": "\u0307", c: "\u0327", v: "\u030c", u: "\u0306", H: "\u030b", k: "\u0328", r: "\u030a" };
const PLAIN = { "\\ss": "ß", "\\o": "ø", "\\O": "Ø", "\\l": "ł", "\\L": "Ł", "\\ae": "æ", "\\AE": "Æ", "\\aa": "å", "\\AA": "Å", "\\i": "ı", "\\&": "&", "\\%": "%", "\\_": "_", "\\#": "#" };
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function clean(s = "") {
  const maths = [];
  s = s.replace(/\$[^$]+\$/g, m => `\0${maths.push(m) - 1}\0`);
  s = s.replace(/\\([`'^"~=.])\s*\{?\\?([A-Za-z])\}?/g, (_, a, l) => (l + ACCENT[a]).normalize("NFC"));
  s = s.replace(/\\([cvuHkr])(?:\s*\{([A-Za-z])\}|\s+([A-Za-z]))/g, (_, a, x, y) => ((x || y) + ACCENT[a]).normalize("NFC"));
  for (const [k, v] of Object.entries(PLAIN))
    s = s.replace(new RegExp(k.replace(/\\/g, "\\\\") + (/[A-Za-z]$/.test(k) ? "(?![A-Za-z])\\s*" : ""), "g"), () => v);
  s = s.replace(/\\(?:emph|textit|textbf|url|text)\b/g, "").replace(/[{}]/g, "").replace(/---/g, "\u2014").replace(/--/g, "\u2013").replace(/~/g, " ");
  return s.replace(/\0(\d+)\0/g, (_, i) => maths[+i]).replace(/\s+/g, " ").trim();
}
function names(s = "") {
  const out = [];
  for (let n of s.replace(/\s+/g, " ").split(/\s+and\s+/)) {
    n = clean(n);
    if (n.toLowerCase() === "others") { out.push("et al."); continue; }
    const c = n.indexOf(","), sp = n.lastIndexOf(" ");
    const [first, last] = c >= 0 ? [n.slice(c + 1).trim(), n.slice(0, c).trim()] : sp >= 0 ? [n.slice(0, sp), n.slice(sp + 1)] : ["", n];
    const ini = first.split(/\s+/).filter(Boolean).map(w => w.split("-").filter(Boolean).map(p => [...p][0] + ".").join("-")).join(" ");
    out.push((ini + " " + last).trim());
  }
  if (out.length > 1 && out.at(-1) !== "et al.") return out.slice(0, -1).join(", ") + " and " + out.at(-1);
  return out.join(", ").replace(", et al.", " et al.");
}
function value(t, i) {
  const parts = [], at = (re, i) => { re.lastIndex = i; return re.exec(t); };
  while (i < t.length) {
    while (i < t.length && /\s/.test(t[i])) i++;
    if (t[i] === "{" || t[i] === '"') {
      const close = t[i] === "{" ? "}" : '"';
      let depth = 0, j = i + 1;
      while (j < t.length) {
        if (t[j] === "\\") { j += 2; continue; }
        if (t[j] === close && depth === 0) break;
        depth += (t[j] === "{") - (t[j] === "}");
        j++;
      }
      parts.push(t.slice(i + 1, j)); i = j + 1;
    } else {
      const m = at(/[^\s,#}]*/y, i);
      const mo = MONTHS.indexOf(m[0].toLowerCase());
      parts.push(mo >= 0 ? m[0][0].toUpperCase() + m[0].slice(1).toLowerCase() : m[0]);
      i += m[0].length;
    }
    const m = at(/\s*#/y, i);
    if (!m) break;
    i += m[0].length;
  }
  return [parts.join(""), i];
}
export function parse(text) {
  const out = [], head = /@(\w+)\s*[{(]\s*([^,\s]*)\s*,/g, field = /[\s,]*([A-Za-z][\w-]*)\s*=/y;
  let m;
  while ((m = head.exec(text))) {
    let i = head.lastIndex, k;
    const f = Object.create(null);
    while ((field.lastIndex = i, k = field.exec(text))) [f[k[1].toLowerCase()], i] = value(text, field.lastIndex);
    head.lastIndex = i;
    const kind = m[1].toLowerCase();
    if (["comment", "string", "preamble"].includes(kind) || !f.title) continue;
    let venue = clean(f.journal || f.journaltitle || f.booktitle || f.school || f.institution || f.publisher || f.howpublished);
    const arx = (venue + (f.archiveprefix || "") + (f.eprinttype || "")).toLowerCase().includes("arxiv");
    if (arx && !venue) venue = "arXiv:" + clean(f.eprint);
    let vol = clean(f.volume);
    if (f.number && vol) vol += `(${clean(f.number)})`;
    if (f.pages) vol += (vol ? ", " : "") + clean(f.pages).replaceAll("-", "\u2013");
    const doi = clean(f.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
    const cat = arx ? "preprint" : kind === "article" ? "journal" : ["inproceedings", "conference", "proceedings"].includes(kind) ? "conference" : kind.includes("thesis") ? "thesis" : "other";
    out.push({ kind: cat, authors: names(f.author), title: clean(f.title), venue, volume: vol, year: clean(f.year || (f.date || "").slice(0, 4)), status: "", link: doi ? "https://doi.org/" + doi : clean(f.url) });
  }
  return out;
}
