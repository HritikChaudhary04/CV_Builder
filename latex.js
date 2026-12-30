/* Turns CV data into LaTeX source. The LaTeX for each template is in templates.json. */
const T = await (await fetch(new URL("./templates.json", import.meta.url))).json();
export const SCHEMA = T.schema;
const SUPPORTED = new Set([...T.supported, ...Object.keys(T.special)]);
let dropped = new Set();

const str = s => s == null || s === false ? "" : String(s);
export function esc(s) {
  let out = "";
  for (const c of str(s).normalize("NFC")) {
    if (c in T.special) out += T.special[c];
    else if (c < " ") out += " ";
    else if (c > "~" && !SUPPORTED.has(c)) dropped.add(c);
    else out += c;
  }
  return out;
}
const UNSAFE = /\\(input|include\w*|openin|openout|read\w*|write\w*|immediate|special|catcode|csname|def|edef|gdef|xdef|let|futurelet|newcommand|renewcommand|providecommand|newenvironment|usepackage|RequirePackage|directlua|latelua|lua\w*|loop|repeat|expandafter|every\w+|output|shipout|jobname|verbatiminput|lstinputlisting|end|begin|par|href|url|font|pdf\w*|XeTeX\w*|file\w*|IfFile\w*|scantokens|toks\w*|aftergroup|global|@\w*)(?![A-Za-z])|\^\^|%|\\$/;
const INLINE = /\\\$|\$(?=\S)(?<math>[^$\n]+?)(?<=\S)\$(?!\d)|\*\*(?=\S)(?<bold>.+?)(?<=\S)\*\*|(?<![\p{L}\p{N}_*])\*(?=\S)(?<ital>[^*\n]+?)(?<=\S)\*(?![\p{L}\p{N}_*])|\[(?<label>[^\]\n]+)\]\((?<url>[^)\s]+)\)/gu;

function mathOk(m) {
  let depth = 0;
  for (let i = 0; i < m.length; i++) {
    if ((m[i] === "{" || m[i] === "}") && m[i - 1] !== "\\") {
      depth += m[i] === "{" ? 1 : -1;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && !UNSAFE.test(m) && !/[^\x20-\x7e]/.test(m);
}
const hex = n => "\\%" + n.toString(16).toUpperCase().padStart(2, "0");
function urlArg(u) {
  u = str(u).trim();
  if (!u) return null;
  if (/^[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)+$/u.test(u)) u = "mailto:" + u;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u)) u = "https://" + u;
  if (!/^(https?|mailto|tel):/i.test(u)) return null;
  let out = "";
  for (const c of u) {
    const n = c.codePointAt(0);
    if ("\\{}^`<>\"| ".includes(c) || n < 32) out += hex(n);
    else if (c === "~") out += "\\%7E";
    else if ("%#&_".includes(c)) out += "\\" + c;
    else if (n > 126) out += [...new TextEncoder().encode(c)].map(hex).join("");
    else out += c;
  }
  return out;
}
const prettyUrl = u => str(u).trim().replace(/^(https?:\/\/)?(www\.)?/, "").replace(/\/+$/, "");
function link(url, label) {
  const a = urlArg(url), text = label ?? esc(prettyUrl(url));
  return a ? `\\href{${a}}{${text}}` : text;
}
export function rich(s) {
  s = str(s).trim();
  let out = "", pos = 0;
  for (const m of s.matchAll(INLINE)) {
    out += esc(s.slice(pos, m.index));
    pos = m.index + m[0].length;
    const g = m.groups;
    if (g.math !== undefined) out += mathOk(g.math) ? `$${g.math}$` : esc(m[0]);
    else if (g.bold !== undefined) out += `\\textbf{${rich(g.bold)}}`;
    else if (g.ital !== undefined) out += `\\emph{${rich(g.ital)}}`;
    else if (g.url !== undefined) out += link(g.url, esc(g.label));
    else out += "\\$";
  }
  return out + esc(s.slice(pos));
}

function colours(accent) {
  const h = /^#[0-9a-fA-F]{6}$/.test(str(accent)) ? accent : "#1f3a5f";
  const fill = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const lum = rgb => { const v = rgb.map(c => c / 255 <= .03928 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  let ink = [...fill];
  while (1.05 / (lum(ink) + .05) < 5.2) ink = ink.map(c => Math.floor(c * .92));
  const hx = c => c.map(x => x.toString(16).toUpperCase().padStart(2, "0")).join("");
  return [hx(fill), hx(ink), 1.05 / (lum(fill) + .05) >= 4 ? "FFFFFF" : "1A1A1A"];
}

const nameOf = cv => str(cv.basics?.name).trim() || "Your Name";
function contacts(b) {
  const out = [];
  if (b.address) out.push(esc(b.address));
  if (b.phone) out.push(link("tel:" + b.phone.replace(/[^\d+]/g, ""), esc(b.phone)));
  if (b.email) out.push(link(b.email, esc(b.email)));
  for (const l of b.links || []) if (l.url) out.push(link(l.url, l.label ? esc(l.label) : undefined));
  for (const x of b.extras || []) if (x.value) out.push((x.label ? esc(x.label) + ": " : "") + esc(x.value));
  return out;
}
const R = String.raw;
function header(cv, tpl, photo) {
  const b = cv.basics || {}, name = esc(nameOf(cv)), head = rich(b.headline?.[cv.type]);
  const row = contacts(b).map(i => [...i].length < 140 ? `\\mbox{${i}}` : i).join("\\cvsep\n  ");
  const hl = (a, z) => head ? a + head + z : "";
  if (tpl === "classic") {
    if (photo) return R`\begin{minipage}[c]{\dimexpr\linewidth-3.5cm\relax}\raggedright` + "\n  {\\Huge\\bfseries\\color{accentink}" + name + "\\par}\n" + hl("  \\vspace{4pt}{\\large\\itshape ", "\\par}\n") + "  \\vspace{6pt}{\\small " + row + "\\par}\n\\end{minipage}\\hfill\n\\begin{minipage}[c]{3cm}\\raggedleft\\cvphoto{3cm}\\end{minipage}\\par\\vspace{4pt}\n";
    return "\\begin{center}\n  {\\Huge\\bfseries\\color{accentink}" + name + "\\par}\n" + hl("  \\vspace{4pt}{\\large\\itshape ", "\\par}\n") + "  \\vspace{6pt}{\\small " + row + "\\par}\n\\end{center}\n";
  }
  if (tpl === "margin") {
    const pic = photo ? "\\leavevmode\\llap{\\smash{\\raisebox{\\dimexpr\\ht\\strutbox-\\height\\relax}{\\cvphoto{3cm}}}\\hspace{1cm}}%\n" : "";
    const body = "{\\raggedright " + pic + "{\\Huge\\bfseries " + name + "\\par}\n" + hl("\\vspace{4pt}{\\large\\color{accentink}", "\\par}\n") + "\\vspace{7pt}{\\small " + row + "\\par}}\n";
    return photo ? "\\begin{minipage}[t][3.1cm][t]{\\linewidth}\n" + body + "\\end{minipage}\\par\n" : body;
  }
  if (tpl === "compact") {
    const txt = "{\\LARGE\\bfseries " + name + "\\par}\n" + hl("\\vspace{2pt}{\\large\\color{accentink}", "\\par}\n") + "\\vspace{5pt}{\\small " + row + "\\par}\n";
    return photo ? "\\begin{minipage}[c]{\\dimexpr\\linewidth-2.9cm\\relax}\\raggedright\n" + txt + "\\end{minipage}\\hfill\n\\begin{minipage}[c]{2.5cm}\\raggedleft\\cvphoto{2.5cm}\\end{minipage}\\par\n" : "{\\raggedright\n" + txt + "}\n";
  }
  if (tpl === "banner") {
    const txt = "{\\Huge\\bfseries " + name + "\\par}\n" + hl("\\vspace{4pt}{\\large ", "\\par}\n") + "\\vspace{8pt}{\\small\\renewcommand{\\cvsep}{\\discretionary{}{}{\\hbox{\\kern.55em\\textbar\\kern.55em}}}" + row + "\\par}";
    const w = photo ? "\\dimexpr\\linewidth-3.6cm\\relax" : "\\linewidth";
    const pic = photo ? "\\hfill\\begin{minipage}[c]{3cm}\\raggedleft\\cvphoto{3cm}\\end{minipage}" : "";
    return "\\hypersetup{urlcolor=onaccent}\n\\sbox{\\cvbanner}{\\begin{minipage}{\\linewidth}\\color{onaccent}\\begin{minipage}[c]{" + w + "}\\raggedright\n" + txt + "\\end{minipage}" + pic + "\\end{minipage}}\n"
      + "\\setlength{\\cvbannerht}{\\dimexpr\\ht\\cvbanner+\\dp\\cvbanner+1.7cm\\relax}\n"
      + "\\AddToHookNext{shipout/background}{\\put(0,-\\cvbannerht){\\color{accent}\\rule{\\paperwidth}{\\cvbannerht}}}\n"
      + "\\vspace*{\\dimexpr .85cm-1in-\\voffset-\\topmargin-\\headheight-\\headsep-\\topskip\\relax}\n"
      + "\\usebox{\\cvbanner}\\par\\vspace{.85cm}\n\\hypersetup{urlcolor=accentink}\n";
  }
  return "";
}
function sidebarHead(cv, photo) {
  const items = contacts(cv.basics || {});
  let out = photo ? "{\\centering\\cvphoto{.8\\linewidth}\\par}\\vspace{6pt}\n" : "";
  if (items.length) out += "\\cvsection{Contact}\n" + items.map(i => `{\\raggedright ${i}\\par}\\vspace{4pt}\n`).join("");
  return out;
}

function dates(e) {
  const a = esc(e.start).trim(), b = esc(e.end).trim();
  return a && b ? a + " -- " + b : a || b;
}
const guard = s => s.startsWith("[") ? "{}" + s : s;
function bullets(text) {
  const ls = str(text).split("\n").map(l => l.replace(/^\s*[-*\u2022]\s+/, "").trim()).filter(Boolean);
  return ls.length ? "\\begin{cvbullets}\n" + ls.map(l => `  \\item ${guard(rich(l))}\n`).join("") + "\\end{cvbullets}\n" : "";
}
function authors(text, me) {
  const s = esc(text);
  const names = str(me).split(";").map(x => x.trim()).filter(Boolean).sort((a, b) => [...b].length - [...a].length);
  for (const n of names) {
    const re = new RegExp("(?<![\\p{L}\\p{N}_])" + esc(n).replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&") + "(?![\\p{L}\\p{N}_])", "u");
    if (re.test(s)) return s.replace(re, m => `\\textbf{${m}}`);
  }
  return s;
}
const rstrip = s => s.replace(/\.+$/, "");
function publication(p, me) {
  const parts = [];
  if (p.authors) parts.push(rstrip(authors(p.authors, me)) + ".");
  if (p.title) { const t = rich(p.title); parts.push(/[.?!]$/.test(t) ? t : t + "."); }
  const v = [p.venue ? `\\emph{${rich(p.venue)}}` : "", esc(p.volume), esc(p.year)].filter(Boolean).join(", ");
  if (v) parts.push(v + ".");
  if (p.status) parts.push(rstrip(rich(p.status)) + ".");
  if (p.link) {
    const u = p.link.trim(), doi = u.match(/(10\.\d{4,9}\/\S+)$/);
    parts.push(doi ? link("https://doi.org/" + doi[1], "doi:" + esc(doi[1])) : link(u));
  }
  return parts.join(" ");
}
function sectionBody(kind, data, cv, group) {
  if (kind === "text")
    return str(data?.text).split(/\n\s*\n/).filter(p => p.trim()).map(p => `\\cvtext{${rich(p.replace(/\s*\n\s*/g, " "))}}\n`).join("\\vspace{3pt}\n");
  const items = (Array.isArray(data) ? data : []).filter(e => e && typeof e === "object" && !e.hide?.[cv.type]
    && Object.entries(e).some(([k, v]) => !["hide", "id", "kind"].includes(k) && typeof v === "string" && v.trim()));
  if (!items.length) return "";
  if (kind === "entry") return items.map(e => {
    let title = rich(e.title);
    if (e.link) title = link(e.link, title || undefined);
    const note = rich(e.note), bl = bullets(e.bullets);
    return `\\cventry{${title}}{${rich(e.org)}}{${rich(e.place)}}{${dates(e)}}{${note}}\n${bl}`;
  }).join("\\vspace{\\cvgap}\n");
  if (kind === "line") return items.map(e => {
    let t = rich(e.title);
    t = t && `\\textbf{${t}}`;
    if (e.link && t) t = link(e.link, t);
    return `\\cvline{${esc(e.date)}}{${[t, rich(e.org), rich(e.note)].filter(Boolean).join(", ")}}\n`;
  }).join("");
  if (kind === "pair") return items.map(e => `\\cvpair{${rich(e.title)}}{${rich(e.note)}}\n`).join("");
  if (kind === "pub") {
    const me = cv.basics?.pubname || nameOf(cv), kinds = SCHEMA.pubKinds;
    const lst = (ps, extra = "") => `\\begin{cvpubs}${extra}\n${ps.map(p => `  \\item ${guard(publication(p, me))}\n`).join("")}\\end{cvpubs}\n`;
    const groups = Object.keys(kinds).map(k => [k, items.filter(p => (p.kind in kinds ? p.kind : "other") === k)]).filter(g => g[1].length);
    if (group && groups.length > 1) return groups.map(([k, ps], i) => `\\cvsub{${esc(kinds[k])}}\n${lst(ps, i ? "[resume]" : "")}`).join("");
    return lst(items);
  }
  if (kind === "ref") {
    const cells = items.map(e => {
      const ls = e.title ? [`\\textbf{${rich(e.title)}}`] : [];
      for (const k of ["position", "org"]) if (e[k]) ls.push(rich(e[k]));
      if (e.email) ls.push(link(e.email, esc(e.email)));
      if (e.phone) ls.push(esc(e.phone));
      if (e.note) ls.push(`\\textcolor{quiet}{${rich(e.note)}}`);
      return `\\begin{minipage}[t]{.48\\linewidth}\\raggedright\\strut ${ls.join("\\\\\n  ")}\\strut\\end{minipage}`;
    });
    const rows = [];
    for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2).join("\\hfill\n") + "\\par");
    return rows.join("\\par\\vspace{\\cvgap}\n") + "\n";
  }
  return "";
}
function sectionList(cv) {
  const out = [], { sections = {}, titles = {}, custom = {} } = cv;
  for (const { id, on } of cv.layout?.[cv.type] || []) {
    if (!on) continue;
    const s = SCHEMA.sections[id] || (custom[id] && { kind: custom[id].kind || "entry", title: "Untitled section" });
    if (!s) continue;
    const body = sectionBody(s.kind, sections[id], cv, cv.groupPubs);
    if (body.trim()) out.push([id, `\\cvsection{${esc(titles[id] || s.title)}}\n${body}`]);
  }
  return out;
}
export function photoBytes(cv) {
  const m = str(cv.photo?.image).match(/^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const raw = Uint8Array.from(atob(m[1]), c => c.charCodeAt(0));
  return raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff ? raw : null;
}
export function render(cv0) {
  dropped = new Set();
  const cv = { ...cv0, type: cv0.type === "professional" ? "professional" : "academic" };
  const look = cv.look?.[cv.type] || {};
  const tpl = look.template in SCHEMA.templates ? look.template : "classic";
  const space = look.spacing in T.space ? look.spacing : "normal";
  const size = [10, 11, 12].includes(look.size) ? look.size : 11;
  const shape = cv.photo?.shape in T.photo ? cv.photo.shape : "square";
  const pic = look.photo ? photoBytes(cv) : null;
  const [FILL, INK, ON] = colours(look.accent), [GAP, SECGAP, ITEM] = T.space[space], name = esc(nameOf(cv));
  let common = T.common;
  for (const [k, v] of Object.entries({ FILL, INK, ON, GAP, SECGAP, ITEM, NAME: name, PHOTO: pic ? T.photo[shape] : "" }))
    common = common.split(`@${k}@`).join(v);
  const secs = sectionList(cv);
  let body;
  if (tpl === "sidebar") {
    const inSide = s => SCHEMA.sidebar.includes(s[0]);
    const side = secs.filter(inSide).map(s => s[1]).join("\n"), main = secs.filter(s => !inSide(s)).map(s => s[1]).join("\n");
    const head = rich(cv.basics?.headline?.[cv.type]);
    body = "\\setcolumnwidth{\\dimexpr\\cvside-1.6cm\\relax,\\fill}\n\\begin{paracol}{2}\n{\\cvsidestyle\n" + sidebarHead(cv, !!pic) + side + "}\n\\switchcolumn\n{\\raggedright{\\Huge\\bfseries\\color{accentink}" + name + "\\par}\n"
      + (head ? "\\vspace{4pt}{\\large " + head + "\\par}\n" : "") + "}\n" + main + "\\end{paracol}\n";
  } else body = header(cv, tpl, !!pic) + "\n" + secs.map(s => s[1]).join("\n");
  const kind = cv.type[0].toUpperCase() + cv.type.slice(1);
  const tex = `% ${kind} CV, ${SCHEMA.templates[tpl].name} template. Made with CV Builder.\n% Compile with pdflatex, xelatex, lualatex or tectonic (run twice for page numbers).\n`
    + `\\documentclass[${size}pt,${look.paper === "letter" ? "letterpaper" : "a4paper"}]{article}\n\\usepackage[${T.geom[tpl][space]}]{geometry}\n${T.fonts[look.font] || T.fonts.latin}\n`
    + common + (pic && shape === "circle" ? "\\usepackage{tikz}\n" : "") + T.style[tpl]
    + `\\usepackage[hidelinks,colorlinks=true,urlcolor=accentink]{hyperref}\n\\urlstyle{same}\n\\hypersetup{pdftitle={${name}, CV},pdfauthor={${name}}}\n\n\\begin{document}\n${body}\n\\end{document}\n`;
  return { tex, photo: pic, dropped: [...dropped] };
}
