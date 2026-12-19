/* SmartLib — library catalog, book header, add/edit window, graph notes (MOC). */
import { TFile, TFolder, normalizePath, requestUrl } from "obsidian";
import { searchBooks, matchCategories, shortTitle } from "./search";

export const ST = { QUEUE: "queue", READING: "reading", READ: "read" };
const ST_LIST = [ST.QUEUE, ST.READING, ST.READ];
const ST_ORDER = { reading: 0, queue: 1, read: 2 };
export const MOC_MARKER = "library-moc";

/* ───────── helpers that do not need the plugin ───────── */

export function hexToHue(hex) {
  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return 0;
  let hh;
  if (max === r) hh = ((g - b) / d) % 6;
  else if (max === g) hh = (b - r) / d + 2;
  else hh = (r - g) / d + 4;
  return Math.round((hh * 60 + 360) % 360);
}
export function hueToHex(hue, s = 70, l = 55) {
  s /= 100; l /= 100;
  const k = (n) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return "#" + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
}
export function hashHue(g) {
  let x = 7;
  for (const c of String(g)) x = (x * 31 + c.codePointAt(0)) >>> 0;
  return x % 360;
}

const toArr = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const str = (v) => (v == null ? "" : Array.isArray(v) ? v.join(", ") : String(v)).trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const uniq = (a) => [...new Set(a.filter(Boolean))];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, "0");
function today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function curMonth() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }

export function normStatus(s) {
  const v = str(s).toLowerCase();
  if (/^(read|finished|done|completed)$|прочит|прочт|готов/.test(v)) return ST.READ;
  if (/reading|progress|current|процесс|чита|сейчас/.test(v)) return ST.READING;
  return ST.QUEUE;
}
function parseRead(v) {
  const s = str(toArr(v)[0]);
  if (!s) return null;
  let m = s.match(/^(\d{4})(?:[-./](\d{1,2}))?/);
  if (m) return { y: +m[1], m: m[2] ? Math.min(12, Math.max(1, +m[2])) : null };
  m = s.match(/^(\d{1,2})[-./](\d{4})/);
  if (m) return { y: +m[2], m: Math.min(12, Math.max(1, +m[1])) };
  return null;
}
const readKey = (r) => (r ? r.y * 100 + (r.m || 0) : 0);
const readValue = (r) => (r ? `${r.y}-${pad(r.m || 1)}` : "");

/* ───────── UI bound to the plugin ───────── */

export function createUI(plugin) {
  const app = plugin.app;
  const cfg = () => plugin.settings;
  const L = () => plugin.t;
  const G = plugin.state;

  const booksFolder = () => normalizePath(cfg().booksFolder || "Library/Books");
  const coversFolder = () => normalizePath(cfg().coversFolder || "Library/Covers");
  const libraryPath = () => normalizePath(cfg().libraryNote || "Library/Library.md");
  const mocFolder = () => normalizePath(cfg().mocFolder || "Library/MOC");
  const inBooks = (p) => !!p && p.startsWith(booksFolder() + "/") && p.endsWith(".md");

  /* DOM */
  function h(tag, cls, parent, text) {
    const o = {};
    if (cls) o.cls = cls;
    if (text != null) o.text = String(text);
    return parent ? parent.createEl(tag, o) : createEl(tag, o);
  }
  function rich(parent, parts) {
    for (const p of parts) {
      if (typeof p === "string") parent.appendText(p);
      else if (p.kbd) h("span", "sl-kbd", parent, p.kbd);
      else if (p.br) parent.createEl("br");
    }
    return parent;
  }
  const css = (el, props) => el.setCssProps(props);
  const doc = () => activeDocument;

  const months = () => L().months;
  const fmtRead = (r) => (r ? (r.m ? `${months()[r.m - 1]} ${r.y}` : String(r.y)) : "");
  function fmtNum(n, dec = 0) {
    return dec ? n.toFixed(dec).replace(/\.0$/, "").replace(".", L().decimal) : String(Math.round(n));
  }
  function fmtDate(ts) {
    try { return new Date(ts).toLocaleDateString(L().locale, { day: "numeric", month: "long", year: "numeric" }).replace(" г.", ""); }
    catch (e) { return ""; }
  }
  const stLabel = (code) => L().status[code];
  function hue(g) {
    const key = String(g || "").toLowerCase();
    const c = (cfg().categories || []).find((x) => x.name.toLowerCase() === key);
    return c ? hexToHue(c.color) : hashHue(g || "");
  }
  const safeName = (s) =>
    String(s).replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || L().untitled;

  function resolveFile(path) {
    const f = app.vault.getAbstractFileByPath(path) || G.files[path];
    if (f instanceof TFile) { G.files[path] = f; return f; }
    return null;
  }
  async function uniquePath(base, ext) {
    let p = normalizePath(`${base}.${ext}`), i = 2;
    while (app.vault.getAbstractFileByPath(p)) p = normalizePath(`${base} (${i++}).${ext}`);
    return p;
  }
  async function ensureFolder(path) {
    let cur = "";
    for (const part of normalizePath(path).split("/")) {
      cur = cur ? `${cur}/${part}` : part;
      if (!app.vault.getAbstractFileByPath(cur)) {
        try { await app.vault.createFolder(cur); } catch (e) { /* already exists */ }
      }
    }
  }
  function waitMeta(path, ms = 1200) {
    return new Promise((res) => {
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        app.metadataCache.offref(ref);
        clearTimeout(t);
        setTimeout(res, 40);
      };
      const ref = app.metadataCache.on("changed", (f) => { if (f.path === path) fin(); });
      const t = setTimeout(fin, ms);
    });
  }
  function loadLS(key, def) {
    try { const v = app.loadLocalStorage(key); return v == null ? def : v; } catch (e) { return def; }
  }
  function saveLS(key, val) { try { app.saveLocalStorage(key, val); } catch (e) { /* ignore */ } }
  function openIn(file, fromEl, newTab) {
    if (!file) return;
    let leaf = null;
    if (!newTab) {
      app.workspace.iterateAllLeaves((l) => { if (!leaf && l.view && l.view.containerEl && l.view.containerEl.contains(fromEl)) leaf = l; });
    }
    (leaf || app.workspace.getLeaf(newTab ? "tab" : false)).openFile(file);
  }
  /* Keep Obsidian's editor from grabbing clicks and typing inside our blocks */
  function isolate(el) {
    for (const t of ["mousedown", "mouseup", "click", "dblclick"]) el.addEventListener(t, (e) => e.stopPropagation());
    for (const t of ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "cut", "copy"])
      el.addEventListener(t, (e) => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) e.stopPropagation(); });
  }
  function toast(msg, icon = "✓", bad = false) {
    const t = h("div", "sl-toast" + (bad ? " bad" : ""), doc().body);
    h("span", "ico", t, icon);
    h("span", "", t, msg);
    setTimeout(() => t.addClass("out"), 2600);
    setTimeout(() => t.remove(), 3100);
  }
  function spinnerInto(btn, text) {
    btn.empty();
    h("span", "sl-spin", btn);
    btn.appendText(" " + text);
  }

  /* Small confirmation dialog. Resolves to true/false. */
  function confirmDialog({ icon = "🗑️", title, text, ok, danger = true }) {
    return new Promise((resolve) => {
      const overlay = h("div", "sl-overlay sl-confirm", doc().body);
      const m = h("div", "sl-modal sl-modal-sm", overlay);
      h("div", "sl-confirm-ico", m, icon);
      h("div", "sl-m-title", m, title);
      if (text) h("div", "sl-confirm-text", m, text);
      const btns = h("div", "sl-m-btns", m);
      const no = h("button", "sl-btn", btns, L().cancel);
      const yes = h("button", "sl-btn " + (danger ? "sl-btn-danger" : "sl-btn-primary"), btns, ok || L().del);
      no.type = yes.type = "button";
      let done = false;
      const fin = (v) => {
        if (done) return;
        done = true;
        overlay.addClass("out");
        setTimeout(() => overlay.remove(), 220);
        resolve(v);
      };
      no.onclick = () => fin(false);
      yes.onclick = () => fin(true);
      overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) fin(false); });
      overlay.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); fin(false); }
        if (e.key === "Enter") { e.preventDefault(); fin(true); }
      });
      setTimeout(() => yes.focus(), 50);
    });
  }

  const trash = (f) => app.fileManager.trashFile(f);

  /* Moves the book note to trash. The cover too, if it lives in the covers folder and no other book uses it. */
  async function deleteBook(book) {
    const ok = await confirmDialog({ title: L().deleteTitle(book.title), text: L().deleteText });
    if (!ok) return false;
    try {
      let coverFile = null;
      const link = str(toArr(book.cover)[0]).replace(/^!/, "").replace(/^\[\[|\]\]$/g, "").split("|")[0];
      if (link) {
        const f = app.metadataCache.getFirstLinkpathDest(link, book.path) || app.vault.getAbstractFileByPath(link);
        if (f instanceof TFile && f.path.startsWith(coversFolder() + "/")) {
          const usedElsewhere = getBooks().some((b) => b.path !== book.path && str(toArr(b.cover)[0]).includes(f.basename));
          if (!usedElsewhere) coverFile = f;
        }
      }
      await trash(book.file);
      if (coverFile) await trash(coverFile);
      toast(L().deleted(book.title), "🗑️");
      return true;
    } catch (e) {
      console.error("SmartLib:", e);
      toast(L().deleteFailed + e.message, "!", true);
      return false;
    }
  }

  /* ───────── book data ───────── */

  function bookFromFile(file) {
    const fm = (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const genres = toArr(fm.genre != null ? fm.genre : fm.category != null ? fm.category : fm["тематика"]).map(str).filter(Boolean);
    let rating = parseFloat(fm.rating);
    rating = isNaN(rating) ? 0 : Math.max(0, Math.min(5, Math.round(rating)));
    const added = Date.parse(str(fm.added));
    return {
      file,
      path: file.path,
      title: str(fm.title) || file.basename,
      author: str(fm.author),
      genres,
      genre: genres[0] || "",
      status: normStatus(fm.status),
      rating,
      read: parseRead(fm.read),
      added: isNaN(added) ? file.stat.ctime : added,
      cover: fm.cover,
    };
  }
  /* A note counts as a book only if it carries book fields, so notes a person already kept in a folder
     with the same name stay out of the catalog. */
  const BOOK_KEYS = ["status", "cover", "rating", "genre", "category", "тематика"];
  function isBookNote(file) {
    const fm = (app.metadataCache.getFileCache(file) || {}).frontmatter;
    if (!fm) return false;
    if (BOOK_KEYS.some((k) => fm[k] != null)) return true;
    return toArr(fm.cssclasses != null ? fm.cssclasses : fm.cssclass).map(str).includes("smartlib-book");
  }
  function getBooks() {
    const pre = booksFolder() + "/";
    return app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(pre) && isBookNote(f)).map(bookFromFile);
  }
  function coverSrc(cover, sourcePath) {
    let s = str(toArr(cover)[0]);
    if (!s) return null;
    s = s.replace(/^!/, "");
    let m;
    if ((m = s.match(/^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/))) s = m[1];
    else if ((m = s.match(/^\[[^\]]*\]\(([^)]+)\)$/))) s = m[1];
    s = s.trim().replace(/^<|>$/g, "");
    if (/^(https?:|data:|app:|file:)/i.test(s)) return s;
    try { s = decodeURIComponent(s); } catch (e) { /* keep as is */ }
    const f = app.metadataCache.getFirstLinkpathDest(s, sourcePath || "") || app.vault.getAbstractFileByPath(s);
    return f instanceof TFile ? app.vault.getResourcePath(f) : null;
  }

  /* ───────── covers: paste, drop, file, link, online ───────── */

  async function fileToCover(file) {
    if (!file || !/^image\//.test(file.type)) return null;
    const buffer = await file.arrayBuffer();
    const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg").replace("svg+xml", "svg").replace(/[^a-z0-9]/g, "");
    return { kind: "file", buffer, ext: ext || "png", preview: URL.createObjectURL(file) };
  }
  const urlToCover = (url) => ({ kind: "url", url, preview: url });
  async function downloadImage(url) {
    try {
      const r = await requestUrl({ url, throw: false });
      const type = String(r.headers["content-type"] || r.headers["Content-Type"] || "").split(";")[0];
      if (r.status !== 200 || !/^image\//.test(type) || r.arrayBuffer.byteLength < 800) return null;
      const ext = (type.split("/")[1] || "jpg").replace("jpeg", "jpg").replace("svg+xml", "svg").replace(/[^a-z0-9]/g, "");
      return { buffer: r.arrayBuffer, ext: ext || "jpg" };
    } catch (e) { return null; }
  }
  const imageFromClipboard = (e) => {
    for (const it of (e.clipboardData && e.clipboardData.items) || [])
      if (it.kind === "file" && /^image\//.test(it.type)) return it.getAsFile();
    return null;
  };
  const urlFromText = (t) => { t = (t || "").trim(); return /^https?:\/\/\S+$/i.test(t) ? t : null; };
  async function coverFromDrop(e) {
    const f = [...((e.dataTransfer && e.dataTransfer.files) || [])].find((x) => /^image\//.test(x.type));
    if (f) return fileToCover(f);
    const url = urlFromText((e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").split("\n")[0]);
    return url ? urlToCover(url) : null;
  }
  async function writeCoverFile(buffer, ext, title) {
    await ensureFolder(coversFolder());
    const p = await uniquePath(`${coversFolder()}/${safeName(title)}`, ext);
    await app.vault.createBinary(p, buffer);
    return `[[${p}]]`;
  }
  async function saveCover(cover, title) {
    if (!cover) return "";
    if (cover.kind === "file") return writeCoverFile(cover.buffer, cover.ext, title);
    if (cover.kind === "url") {
      if (cfg().saveCovers) {
        const img = await downloadImage(cover.url);
        if (img) return writeCoverFile(img.buffer, img.ext, title);
      }
      return cover.url;
    }
    if (cover.kind === "keep") return str(toArr(cover.value)[0]);
    return "";
  }

  /* ───────── creating and editing notes ───────── */

  const BOOK_BLOCK = "```smartlib\nbook\n```";
  const LINKS_BLOCK = "```smartlib\nlinks\n```";

  function builtinTemplate() {
    const t = L(), s = t.sections;
    return [
      "---", "title:", "author:", "cover:", "genre:", `status: ${t.status.queue}`, "rating: 0", "read:", "added:",
      "tags:", `  - ${t.bookTag}`, "cssclasses:", "  - smartlib-book", "---",
      BOOK_BLOCK, "",
      `## ${s.summary}`, "", "{{summary}}", "",
      `## ${s.ideas}`, "", "- ", "",
      `## ${s.quotes}`, "", "> ", "",
      `## ${s.apply}`, "", "- [ ] ", "",
      `## ${s.thoughts}`, "", "", "",
      `## ${s.related}`, "", "- ", "",
      LINKS_BLOCK, "",
    ].join("\n");
  }
  function yamlVal(v) {
    if (Array.isArray(v)) return v.length ? "\n" + v.map((x) => `  - ${JSON.stringify(String(x))}`).join("\n") : "[]";
    if (typeof v === "number") return String(v);
    if (v == null || v === "") return "";
    return JSON.stringify(String(v));
  }
  function fmtVal(v) {
    const y = yamlVal(v);
    return !y || y.startsWith("\n") ? y : " " + y;
  }
  function buildContent(tpl, vals, summary) {
    let fmText = "", body = tpl;
    const m = tpl.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/);
    if (m) { fmText = m[1]; body = tpl.slice(m[0].length); }
    const seen = new Set();
    const out = (fmText ? fmText.split(/\r?\n/) : []).map((line) => {
      const k = line.match(/^([^\s:#][^:]*?)\s*:/);
      if (k && Object.prototype.hasOwnProperty.call(vals, k[1])) {
        seen.add(k[1]);
        return `${k[1]}:${fmtVal(vals[k[1]])}`;
      }
      return line;
    });
    for (const k of Object.keys(vals)) if (!seen.has(k)) out.push(`${k}:${fmtVal(vals[k])}`);
    if (!/^cssclasses\s*:/m.test(out.join("\n"))) out.push("cssclasses:", "  - smartlib-book");
    body = body.replace(/^\r?\n/, "");
    // the header and mentions blocks are what make a note a SmartLib book
    if (!/```smartlib\s*\n\s*book/.test(body)) body = BOOK_BLOCK + "\n\n" + body;
    if (!/```smartlib\s*\n\s*links/.test(body)) body = body.replace(/\s*$/, "\n\n") + LINKS_BLOCK + "\n";
    body = insertSummary(body, summary);
    const text = `---\n${out.join("\n")}\n---\n${body}`;
    return text.replace(/^added: "(\d{4}-\d\d-\d\d)"$/m, "added: $1");
  }
  function insertSummary(body, summary) {
    const text = (summary || "").trim();
    if (/\{\{summary\}\}/.test(body)) return body.replace(/\{\{summary\}\}/, text);
    if (!text) return body;
    const lines = body.split("\n");
    let i = lines.findIndex((l) => /^#{1,6}\s+.*(описан|аннотац|summary|description|about)/i.test(l));
    if (i < 0) i = lines.findIndex((l) => /^#{1,6}\s/.test(l));
    if (i < 0) return text + "\n\n" + body;
    lines.splice(i + 1, 0, "", text);
    return lines.join("\n");
  }
  async function templateText() {
    const p = (cfg().templatePath || "").trim();
    if (p) {
      const f = app.vault.getAbstractFileByPath(normalizePath(p.endsWith(".md") ? p : p + ".md"));
      if (f instanceof TFile) return app.vault.read(f);
    }
    return builtinTemplate();
  }
  function genreValue(text) {
    const parts = uniq(String(text || "").split(",").map((s) => s.trim()));
    return parts.length > 1 ? parts : parts[0] || "";
  }
  async function createBook(d) {
    await ensureFolder(booksFolder());
    const path = await uniquePath(`${booksFolder()}/${safeName(d.title)}`, "md");
    const cover = await saveCover(d.cover, d.title);
    const content = buildContent(await templateText(), {
      title: d.title, author: d.author, cover, genre: genreValue(d.genre),
      status: stLabel(d.status), rating: d.rating || 0, read: d.read || "", added: today(),
    }, d.summary);
    const w = waitMeta(path);
    const file = await app.vault.create(path, content);
    await w;
    await plugin.rememberCategories(toArr(genreValue(d.genre)));
    return file;
  }
  async function updateBook(book, d) {
    const file = book.file;
    const cover = await saveCover(d.cover, d.title);
    const w = waitMeta(file.path, 900);
    await app.fileManager.processFrontMatter(file, (fm) => {
      fm.title = d.title;
      fm.author = d.author;
      fm.cover = cover;
      fm.genre = genreValue(d.genre);
      fm.status = stLabel(d.status);
      fm.rating = d.rating || 0;
      fm.read = d.read || "";
    });
    await w;
    await plugin.rememberCategories(toArr(genreValue(d.genre)));
    const base = safeName(d.title);
    if (file.basename !== base && !new RegExp(`^${escRe(base)} \\(\\d+\\)$`).test(file.basename)) {
      const dir = file.parent && file.parent.path && file.parent.path !== "/" ? file.parent.path + "/" : "";
      await app.fileManager.renameFile(file, await uniquePath(dir + base, "md"));
      await sleep(200);
    }
    return file;
  }
  /* An empty note created in the books folder becomes a book note. */
  async function applyTemplateToEmpty(file) {
    if (!(file instanceof TFile) || !inBooks(file.path)) return;
    const content = buildContent(await templateText(), { title: file.basename, status: stLabel(ST.QUEUE), added: today() }, "");
    if ((await app.vault.read(file)).trim()) return false;
    let applied = false;
    await app.vault.process(file, (data) => {
      if (data.trim()) return data;
      applied = true;
      return content;
    });
    return applied;
  }

  /* ───────── small components ───────── */

  function genreTag(parent, g) {
    const t = h("span", "sl-tag", parent, g);
    css(t, { "--h": String(hue(g)) });
    return t;
  }
  function miniStars(parent, rating) {
    const s = h("span", "sl-mini-stars", parent);
    s.title = rating ? L().ratingTitle(rating) : L().notRatedTitle;
    for (let i = 1; i <= 5; i++) h("span", i <= rating ? "on" : "off", s, "★");
    return s;
  }
  function starInput(parent, value, onChange) {
    const box = h("div", "sl-stars", parent);
    const stars = [];
    const paint = (v, hov) => stars.forEach((s, i) => { s.toggleClass("on", i < v); s.toggleClass("hov", !!hov && i < v); });
    for (let i = 1; i <= 5; i++) {
      const s = h("button", "sl-star", box, "★");
      s.type = "button";
      s.title = L().starTitle(i);
      s.onmouseenter = () => { box.addClass("hovering"); paint(i, true); };
      s.onclick = (e) => {
        e.preventDefault();
        value = value === i ? 0 : i;
        paint(value);
        s.removeClass("pop"); void s.offsetWidth; s.addClass("pop");
        onChange(value);
      };
      stars.push(s);
    }
    box.onmouseleave = () => { box.removeClass("hovering"); paint(value); };
    paint(value);
    return box;
  }
  function countUp(el, to, dec, animate) {
    if (!animate || !to) { el.textContent = fmtNum(to, dec); return; }
    const t0 = performance.now(), dur = 1000;
    let finished = false;
    const step = (t) => {
      if (finished) return;
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = fmtNum(to * (1 - Math.pow(1 - p, 3)), dec);
      if (p < 1) requestAnimationFrame(step);
      else finished = true;
    };
    el.textContent = fmtNum(0, dec);
    requestAnimationFrame(step);
    setTimeout(() => { finished = true; el.textContent = fmtNum(to, dec); }, dur + 150);
  }
  function placeholderCover(parent, b) {
    const ph = h("div", "sl-ph", parent);
    css(ph, { "--h": String(hue(b.genre || b.title)) });
    h("div", "sl-ph-title", ph, b.title);
    h("div", "sl-ph-mark", ph, "❦");
    h("div", "sl-ph-author", ph, b.author || "");
    return ph;
  }
  function addButton(parent, cls, text) {
    const b = h("button", cls, parent);
    b.type = "button";
    h("span", "sl-plus", b);
    b.appendText(" " + text);
    return b;
  }

  /* ───────── add / edit window ───────── */

  function openForm(book, opts = {}) {
    const isEdit = !!book;
    const s = {
      status: (book && book.status) || ST.QUEUE,
      rating: (book && book.rating) || 0,
      read: book && book.read ? readValue(book.read) : "",
      cover: book && str(toArr(book.cover)[0])
        ? { kind: "keep", value: book.cover, preview: coverSrc(book.cover, book.path) }
        : { kind: "none" },
      summary: "",
    };
    const urls = [];

    const overlay = h("div", "sl-overlay", doc().body);
    const m = h("div", "sl-modal", overlay);

    const head = h("div", "sl-m-head", m);
    const ht = h("div", "", head);
    h("div", "sl-m-eyebrow", ht, isEdit ? L().eyebrowEdit : L().eyebrowNew);
    h("div", "sl-m-title", ht, isEdit ? book.title : L().addBook);
    const x = h("button", "sl-x", head, "✕");
    x.type = "button";

    /* online search */
    let runSearch = null;
    const searchBox = cfg().searchEnabled ? h("div", "sl-m-search", m) : null;

    const body = h("div", "sl-m-body", m);

    /* cover */
    const drop = h("div", "sl-m-drop", body);
    drop.tabIndex = 0;
    const fi = h("input", "sl-hidden", body);
    fi.type = "file"; fi.accept = "image/*";
    const setCover = (c) => {
      if (!c) return;
      if (c.kind === "file" && c.preview) urls.push(c.preview);
      s.cover = c;
      paintCover();
    };
    const paintCover = () => {
      drop.empty();
      const has = !!s.cover.preview;
      drop.toggleClass("has", has);
      if (has) {
        const img = h("img", "", drop);
        img.src = s.cover.preview;
        img.onerror = () => { s.cover = { kind: "none" }; paintCover(); };
        h("div", "sl-m-change", drop, L().replace);
        const rm = h("button", "sl-m-remove", drop, "✕");
        rm.type = "button"; rm.title = L().removeCover;
        rm.onclick = (e) => { e.stopPropagation(); s.cover = { kind: "none" }; paintCover(); };
      } else {
        h("div", "sl-drop-ico", drop, "🖼️");
        h("div", "sl-drop-t", drop, L().cover);
        rich(h("div", "sl-drop-h", drop), L().coverHint);
      }
    };
    paintCover();
    drop.onclick = () => fi.click();
    drop.onkeydown = (e) => { if (e.key === " ") { e.preventDefault(); fi.click(); } };
    fi.onchange = async () => setCover(await fileToCover(fi.files[0]));
    drop.ondragover = (e) => { e.preventDefault(); drop.addClass("drag"); };
    drop.ondragleave = () => drop.removeClass("drag");
    drop.ondrop = async (e) => { e.preventDefault(); e.stopPropagation(); drop.removeClass("drag"); setCover(await coverFromDrop(e)); };

    /* fields */
    const fields = h("div", "sl-fields", body);
    const field = (parent, label) => { const f = h("div", "sl-field", parent); h("div", "sl-lbl", f, label); return f; };
    const textInput = (parent, val, ph, cls) => {
      const i = h("input", "sl-input" + (cls ? " " + cls : ""), parent);
      i.type = "text"; i.value = val || ""; i.placeholder = ph; i.spellcheck = false;
      return i;
    };
    const iTitle = textInput(field(fields, L().fTitle), book ? book.title : "", L().fTitlePh, "big");
    const iAuthor = textInput(field(fields, L().fAuthor), book ? book.author : "", L().fAuthorPh);
    const fGenre = field(fields, L().fCategory);
    const iGenre = textInput(fGenre, book ? book.genres.join(", ") : "", L().fCategoryPh);
    const chips = h("div", "sl-chips-sm", fGenre);
    const allGenres = uniq([...(cfg().categories || []).map((c) => c.name), ...getBooks().flatMap((b) => b.genres)]);
    const paintChips = () => {
      chips.empty();
      const cur = iGenre.value.split(",").map((t) => t.trim());
      for (const g of allGenres) {
        const c = h("button", "sl-chip" + (cur.includes(g) ? " on" : ""), chips);
        c.type = "button";
        css(c, { "--h": String(hue(g)) });
        h("i", "", c);
        h("span", "", c, g);
        c.onclick = () => { iGenre.value = cur.includes(g) && cur.length === 1 ? "" : g; paintChips(); };
      }
    };
    iGenre.oninput = paintChips;
    paintChips();

    const fStatus = field(fields, L().fStatus);
    const seg = h("div", "sl-seg", fStatus);
    const row = h("div", "sl-row2", fields);
    starInput(field(row, L().fRating), s.rating, (v) => (s.rating = v));
    const fRead = field(row, L().fRead);
    const iRead = h("input", "sl-input", fRead);
    iRead.type = "month";
    iRead.value = s.read;
    const summaryNote = h("div", "sl-m-summary sl-hidden", fields, L().withSummary);
    const paintStatus = () => {
      seg.empty();
      for (const st of ST_LIST) {
        const b = h("button", `sl-seg-btn sl-st-${st}` + (st === s.status ? " on" : ""), seg);
        b.type = "button";
        h("span", "sl-dot", b);
        h("span", "", b, stLabel(st));
        b.onclick = () => {
          s.status = st;
          if (st === ST.READ && !iRead.value) iRead.value = curMonth();
          paintStatus();
        };
      }
      fRead.toggleClass("sl-hidden", s.status !== ST.READ);
    };
    paintStatus();

    if (searchBox) {
      const sRow = h("label", "sl-m-search-row", searchBox);
      const sIn = h("input", "", sRow);
      sIn.type = "search";
      sIn.placeholder = isEdit ? L().searchPhEdit : L().searchPh;
      sIn.spellcheck = false;
      if (isEdit) sIn.value = [book.title, book.author].filter(Boolean).join(" ");
      const sBtn = h("button", "sl-btn", sRow, L().searchBtn);
      sBtn.type = "button";
      const sRes = h("div", "sl-m-results sl-hidden", searchBox);
      let seq = 0;
      const pick = async (r, el) => {
        sRes.querySelectorAll(".sl-m-res").forEach((x) => x.toggleClass("on", x === el));
        if (!isEdit) {
          iTitle.value = shortTitle(r.title);
          if (r.author) iAuthor.value = r.author;
        }
        if (r.cover) setCover(urlToCover(r.cover));
        setTimeout(() => sRes.addClass("sl-hidden"), 180);
        if (isEdit) return;
        try {
          const d = await r.details();
          s.summary = d.description || "";
          summaryNote.toggleClass("sl-hidden", !s.summary);
          if (!iGenre.value.trim()) {
            const found = matchCategories(d.subjects || r.subjects, cfg().categories || []);
            if (found.length) { iGenre.value = found.join(", "); paintChips(); }
          }
        } catch (e) { /* summary is optional */ }
      };
      runSearch = async () => {
        const q = sIn.value.trim();
        if (!q) { sIn.focus(); return; }
        const my = ++seq;
        sRes.empty();
        sRes.removeClass("sl-hidden");
        const msg = h("div", "sl-m-res-msg", sRes);
        spinnerInto(msg, L().searching);
        let list;
        try { list = await searchBooks(q, cfg(), plugin.lang); }
        catch (e) {
          if (my !== seq) return;
          console.error("SmartLib search:", e);
          sRes.empty();
          h("div", "sl-m-res-msg bad", sRes, L().searchFailed);
          return;
        }
        if (my !== seq) return;
        sRes.empty();
        if (!list.length) { h("div", "sl-m-res-msg", sRes, L().searchNothing); return; }
        for (const r of list) {
          const it = h("button", "sl-m-res", sRes);
          it.type = "button";
          const th = h("div", "sl-m-res-cover", it);
          if (r.thumb) {
            const im = h("img", "", th);
            im.loading = "lazy";
            im.src = r.thumb;
            im.onerror = () => im.remove();
          }
          const tx = h("div", "sl-m-res-text", it);
          h("div", "sl-m-res-title", tx, r.title);
          if (r.author || r.year) h("div", "sl-m-res-sub", tx, [r.author, r.year].filter(Boolean).join(" · "));
          h("div", "sl-m-res-src", tx, r.source + (r.cover ? "" : " · " + L().noCoverShort));
          it.onclick = () => pick(r, it);
        }
      };
      sBtn.onclick = runSearch;
      sIn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); runSearch(); }
      });
    }

    /* footer */
    const foot = h("div", "sl-m-foot", m);
    if (isEdit) {
      const del = h("button", "sl-btn sl-btn-del", foot, L().deleteBook);
      del.type = "button";
      del.onclick = async () => {
        if (await deleteBook(book)) { close(); if (opts.onDelete) opts.onDelete(); }
      };
    } else {
      rich(h("div", "sl-m-hint", foot), L().hint);
    }
    const btns = h("div", "sl-m-btns", foot);
    const cancel = h("button", "sl-btn", btns, L().cancel);
    cancel.type = "button";
    const ok = h("button", "sl-btn sl-btn-primary", btns, isEdit ? L().save : L().addBook);
    ok.type = "button";

    let closed = false, busy = false, downOnBackdrop = false;
    const close = () => {
      if (closed) return;
      closed = true;
      overlay.addClass("out");
      setTimeout(() => { overlay.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); }, 220);
    };
    const submit = async () => {
      if (busy) return;
      const d = {
        title: iTitle.value.trim(), author: iAuthor.value.trim(), genre: iGenre.value.trim(),
        status: s.status, rating: s.rating, read: iRead.value || "", cover: s.cover, summary: s.summary,
      };
      if (!d.title) {
        iTitle.removeClass("err"); void iTitle.offsetWidth; iTitle.addClass("err");
        iTitle.focus();
        return;
      }
      busy = true; ok.disabled = true;
      spinnerInto(ok, L().saving);
      try {
        const file = isEdit ? await updateBook(book, d) : await createBook(d);
        close();
        toast(isEdit ? L().saved : L().added(d.title), isEdit ? "✓" : "📚");
        if (opts.onDone) opts.onDone(file);
      } catch (e) {
        console.error("SmartLib:", e);
        busy = false; ok.disabled = false; ok.textContent = L().retry;
        toast(L().saveFailed + e.message, "!", true);
      }
    };

    x.onclick = close;
    cancel.onclick = close;
    ok.onclick = submit;
    overlay.addEventListener("mousedown", (e) => (downOnBackdrop = e.target === overlay));
    overlay.addEventListener("click", (e) => { if (downOnBackdrop && e.target === overlay) close(); });
    overlay.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey || (e.target.tagName === "INPUT" && e.target.type === "text"))) {
        e.preventDefault(); submit();
      }
    });
    overlay.addEventListener("paste", async (e) => {
      const img = imageFromClipboard(e);
      if (img) { e.preventDefault(); e.stopPropagation(); setCover(await fileToCover(img)); return; }
      const url = urlFromText(e.clipboardData && e.clipboardData.getData("text"));
      if (url && (e.target === drop || e.target.tagName !== "INPUT")) { e.preventDefault(); setCover(urlToCover(url)); }
    });
    if (opts.autoSearch && runSearch) setTimeout(runSearch, 80);
    setTimeout(() => {
      const si = searchBox && !isEdit ? searchBox.querySelector("input") : null;
      (si || iTitle).focus();
    }, 60);
  }

  /* ───────── CATALOG ───────── */

  const STATE_KEY = "smartlib-library-state";
  function loadState() {
    return Object.assign({ status: "all", genre: "all", sort: "status", q: "", year: null, view: cfg().defaultView || "grid" }, loadLS(STATE_KEY, {}) || {});
  }
  const animOn = () => cfg().animations !== false;

  const TITLE_MAX = 24;
  const libraryTitle = () => str(cfg().libraryTitle).trim() || L().heroTitle;
  /* The big library name: click it to type your own (an empty name brings back the default). */
  function heroTitle(parent) {
    const el = h("div", "sl-hero-title sl-hero-title-edit", parent, libraryTitle());
    el.title = L().titleEdit;
    el.onclick = (e) => {
      e.stopPropagation();
      const inp = h("input", "sl-hero-title-input");
      inp.type = "text"; inp.maxLength = TITLE_MAX; inp.spellcheck = false;
      inp.value = libraryTitle(); inp.placeholder = L().heroTitle;
      el.replaceWith(inp);
      inp.focus(); inp.select();
      let done = false;
      const commit = async (cancel) => {
        if (done) return;
        done = true;
        const before = str(cfg().libraryTitle).trim();
        let v = cancel ? before : inp.value.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
        if (v === L().heroTitle) v = "";
        el.setText(v || L().heroTitle);
        if (inp.isConnected) inp.replaceWith(el);
        if (v !== before) await plugin.updateSettings({ libraryTitle: v });
      };
      inp.onkeydown = (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") { ev.preventDefault(); commit(false); }
        if (ev.key === "Escape") { ev.preventDefault(); commit(true); }
      };
      inp.onblur = () => commit(false);
    };
    return el;
  }

  function renderLibrary(container, prevRoot, sourcePath) {
    if (prevRoot && !prevRoot.isConnected) return prevRoot;
    const books = getBooks();
    const goal = Math.max(1, parseInt(cfg().goal) || 12);
    const key = JSON.stringify([plugin.renderVersion, goal, books.map((b) => [b.path, b.title, b.author, b.genres, b.status, b.rating, b.read, str(toArr(b.cover)[0]), b.added])]);
    const ck = "lib:" + sourcePath;
    const cached = G.cache[ck];
    if (!prevRoot && cached && cached.key === key && !cached.el.isConnected) {
      container.appendChild(cached.el);
      return cached.el;
    }
    if (prevRoot && cached && cached.el === prevRoot && cached.key === key) return prevRoot;

    const first = !G.animated.has(ck) && animOn();
    G.animated.add(ck);
    const root = h("div", "sl-lib" + (first ? "" : " sl-calm"));
    if (prevRoot) prevRoot.replaceWith(root); else container.appendChild(root);
    G.cache[ck] = { key, el: root };
    isolate(root);

    const S = loadState();
    const save = () => saveLS(STATE_KEY, S);
    const rerender = () => renderLibrary(container, root, sourcePath);
    const removeBook = async (b, el) => {
      if (!(await deleteBook(b))) return;
      if (el) { el.addClass("sl-out"); await sleep(380); }
      rerender();
    };
    const afterAdd = (file) => {
      G.highlight = { path: file.path, t: Date.now() };
      Object.assign(S, { status: "all", genre: "all", q: "", year: null });
      save();
      rerender();
    };
    const lc = L().code;

    const curY = new Date().getFullYear();
    const read = books.filter((b) => b.status === ST.READ);
    const reading = books.filter((b) => b.status === ST.READING);
    const queue = books.filter((b) => b.status === ST.QUEUE);

    /* ── hero ── */
    const hero = h("div", "sl-hero", root);
    const deco = h("div", "sl-hero-deco", hero);
    for (let i = 0; i < 3; i++) h("span", `sl-blob b${i}`, deco);
    const ht = h("div", "sl-hero-text", hero);
    h("div", "sl-eyebrow", ht, L().eyebrow);
    heroTitle(ht);
    const subParts = [L().onShelf(books.length)];
    if (reading.length) subParts.push(L().readingNow(reading.length));
    if (read.length) subParts.push(L().readCount(read.length));
    else if (queue.length) subParts.push(L().waiting(queue.length));
    h("div", "sl-hero-sub", ht, books.length ? subParts.join(" · ") : L().heroEmpty);
    const add = addButton(ht, "sl-btn sl-btn-primary sl-add", L().addBook);
    add.onclick = () => openForm(null, { onDone: afterAdd });

    const shelf = h("div", "sl-shelf", hero);
    const heights = [78, 100, 68, 112, 86, 96, 74, 90];
    const shelfBooks = books.slice().sort((a, b) => b.added - a.added).slice(0, 8);
    heights.forEach((hh, i) => {
      const sp = h("span", "sl-spine" + (i === heights.length - 1 ? " lean" : ""), shelf);
      css(sp, { "--i": String(i), "--hh": hh + "px" });
      const b = shelfBooks[i];
      if (b) {
        sp.title = `${b.title}${b.author ? " — " + b.author : ""}`;
        css(sp, { "--sh": String(hue(b.genre || b.title)) });
        sp.addClass("real");
        sp.onclick = (e) => openIn(b.file, root, e.ctrlKey || e.metaKey);
      }
    });

    /* ── stats ── */
    const stats = h("div", "sl-stats", root);
    const tile = (cls, tc, i) => {
      const t = h("div", "sl-tile " + cls + (first ? " sl-in" : ""), stats);
      css(t, { "--tc": tc, "--d": i * 80 + "ms" });
      h("div", "sl-tile-glow", t);
      return t;
    };
    const tileText = (t, label) => { const w = h("div", "sl-tile-text", t); h("div", "sl-tile-label", w, label); return w; };

    // 1. finished
    {
      const t = tile("t-read", "var(--sl-read)", 0);
      const w = tileText(t, L().tRead);
      countUp(h("div", "sl-tile-value", w), read.length, 0, first);
      h("div", "sl-tile-sub", w, books.length ? L().ofBooks(books.length) : L().noneYet);
      const pb = h("div", "sl-progress", w);
      const fill = h("span", "", pb);
      const p = books.length ? read.length / books.length : 0;
      if (first) requestAnimationFrame(() => requestAnimationFrame(() => css(fill, { "--p": String(p) })));
      else css(fill, { "--p": String(p) });
    }
    // 2. this year + goal
    {
      const yearCount = read.filter((b) => b.read && b.read.y === curY).length;
      const t = tile("t-year", "var(--sl-accent)", 1);
      const ring = h("div", "sl-ring", t);
      const NS = "http://www.w3.org/2000/svg";
      const svg = doc().createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 64 64");
      const mk = (cls) => {
        const c = doc().createElementNS(NS, "circle");
        c.setAttribute("class", cls); c.setAttribute("cx", "32"); c.setAttribute("cy", "32"); c.setAttribute("r", "27");
        svg.appendChild(c);
        return c;
      };
      mk("bg");
      const fg = mk("fg");
      ring.appendChild(svg);
      const pct = Math.min(1, yearCount / goal);
      h("span", "", ring, Math.round(pct * 100) + "%");
      if (first) setTimeout(() => fg.style.setProperty("--p", String(pct)), 120);
      else fg.style.setProperty("--p", String(pct));
      const w = tileText(t, L().inYear(curY));
      countUp(h("div", "sl-tile-value", w), yearCount, 0, first);
      const sub = h("div", "sl-tile-sub", w);
      const goalEl = h("span", "sl-goal", sub, L().goal(goal));
      goalEl.title = L().goalTitle;
      goalEl.onclick = (e) => {
        e.stopPropagation();
        const inp = h("input", "sl-goal-input");
        inp.type = "number"; inp.min = "1"; inp.max = "999"; inp.value = String(goal);
        goalEl.replaceWith(inp);
        inp.focus(); inp.select();
        let saved = false;
        const commit = async () => {
          if (saved) return;
          saved = true;
          const v = parseInt(inp.value);
          const next = v > 0 ? Math.min(v, 999) : goal;
          // put the label back right away: a re-render may be skipped when nothing changed
          goalEl.setText(L().goal(next));
          if (inp.isConnected) inp.replaceWith(goalEl);
          if (next !== goal) await plugin.updateSettings({ goal: next });
        };
        inp.onkeydown = (ev) => {
          if (ev.key === "Enter") commit();
          if (ev.key === "Escape") { inp.value = String(goal); commit(); }
        };
        inp.onblur = commit;
      };
    }
    // 3. average per year + chart by year
    {
      const t = tile("t-avg", "var(--sl-reading)", 2);
      const w = tileText(t, L().avgYear);
      const dated = read.filter((b) => b.read);
      const years = dated.map((b) => b.read.y);
      const vEl = h("div", "sl-tile-value", w);
      if (years.length) {
        const minY = Math.min(...years), maxY = Math.max(curY, ...years);
        const span = maxY - minY + 1;
        const avg = dated.length / span;
        countUp(vEl, avg, avg % 1 ? 1 : 0, first);
        h("div", "sl-tile-sub", w, L().avgSub(avg, minY));
        const bars = h("div", "sl-bars", t);
        const from = Math.max(minY, maxY - 7);
        const counts = [];
        for (let y = from; y <= maxY; y++) counts.push([y, years.filter((v) => v === y).length]);
        const max = Math.max(1, ...counts.map((c) => c[1]));
        counts.forEach(([y, n], i) => {
          const bar = h("div", "sl-bar" + (S.year === y ? " on" : ""), bars);
          css(bar, { "--v": Math.max(6, (n / max) * 100) + "%", "--i": String(i) });
          bar.dataset.tip = L().barTip(y, n);
          bar.dataset.y = String(y);
          h("span", "sl-bar-y", bar, String(y).slice(2));
          bar.onclick = () => {
            S.year = S.year === y ? null : y;
            save();
            bars.querySelectorAll(".sl-bar").forEach((el) => el.toggleClass("on", +el.dataset.y === S.year));
            paintControls();
            renderGrid(true);
          };
        });
      } else {
        vEl.textContent = "—";
        h("div", "sl-tile-sub", w, L().afterFirst);
      }
    }
    // 4. average rating
    {
      const t = tile("t-rate", "var(--sl-star)", 3);
      const w = tileText(t, L().avgRating);
      const rated = books.filter((b) => b.rating > 0);
      const vEl = h("div", "sl-tile-value", w);
      if (rated.length) {
        const avg = rated.reduce((a, b) => a + b.rating, 0) / rated.length;
        countUp(vEl, avg, 1, first);
        const sb = h("div", "sl-starbar", w);
        h("span", "base", sb, "★★★★★");
        const fill = h("span", "fill", sb, "★★★★★");
        fill.setCssStyles({ width: (avg / 5) * 100 + "%" });
        h("div", "sl-tile-sub", w, L().byRatings(rated.length));
      } else {
        vEl.textContent = "—";
        h("div", "sl-tile-sub", w, L().rateFinished);
      }
    }

    /* ── filters ── */
    const search = h("label", "sl-search", root);
    const q = h("input", "", search);
    q.type = "search";
    q.placeholder = L().libSearchPh;
    q.value = S.q || "";
    q.oninput = () => { S.q = q.value; save(); renderGrid(false); };
    const bar = h("div", "sl-toolbar", root);
    const tabs = h("div", "sl-tabs", bar);
    const tools = h("div", "sl-tools", bar);
    const sortBox = h("label", "sl-sortbox", tools);
    sortBox.title = L().sortTitle;
    h("span", "sl-sortbox-l", sortBox, "⇅");
    const sort = h("select", "dropdown sl-select", sortBox);
    for (const v of ["status", "recent", "added", "rating", "title", "author"]) {
      const o = h("option", "", sort, L().sorts[v]);
      o.value = v;
    }
    sort.value = S.sort;
    sort.onchange = () => { S.sort = sort.value; save(); renderGrid(true); };

    const viewSeg = h("div", "sl-viewseg", tools);
    const viewBtns = [["grid", "▦", L().grid, L().grid], ["shelves", "▤", L().shelves, L().shelvesTitle]].map(([v, icon, label, title]) => {
      const b = h("button", "sl-viewbtn" + (S.view === v ? " on" : ""), viewSeg);
      b.type = "button";
      b.title = title;
      h("span", "ico", b, icon);
      h("span", "lbl", b, label);
      b.onclick = () => {
        if (S.view === v) return;
        S.view = v; save();
        viewBtns.forEach((x) => x.toggleClass("on", x === b));
        renderGrid(true);
      };
      return b;
    });

    const genresRow = h("div", "sl-genres", root);
    const grid = h("div", "sl-grid", root);

    function cardActions(parent, b, el) {
      const box = h("div", "sl-card-actions", parent);
      const edit = h("button", "sl-act", box, "✎");
      edit.type = "button";
      edit.title = L().editBookTitle;
      edit.onclick = (e) => { e.stopPropagation(); openForm(b, { onDone: rerender, onDelete: rerender }); };
      const del = h("button", "sl-act del", box, "🗑");
      del.type = "button";
      del.title = L().deleteBookTitle;
      del.onclick = (e) => { e.stopPropagation(); removeBook(b, el); };
      return box;
    }
    function coverInto(parent, b) {
      const src = coverSrc(b.cover, b.path);
      if (src) {
        const img = h("img", "", parent);
        img.loading = "lazy";
        img.alt = b.title;
        img.src = src;
        img.onerror = () => { img.remove(); placeholderCover(parent, b); };
      } else placeholderCover(parent, b);
    }
    const isNew = (b) => G.highlight && G.highlight.path === b.path && Date.now() - G.highlight.t < 8000;
    function shelfBook(b, i, anim) {
      const el = h("div", `sl-sbook sl-st-${b.status}` + (anim ? " sl-in" : ""));
      css(el, { "--d": Math.min(i, 14) * 35 + "ms" });
      el.title = `${b.title}${b.author ? " — " + b.author : ""}\n${stLabel(b.status)}${b.rating ? " · " + "★".repeat(b.rating) : ""}`;
      const cv = h("div", "sl-sbook-cover", el);
      coverInto(cv, b);
      const st = h("span", "sl-sbook-st", cv);
      h("span", "sl-dot", st);
      const cap = h("div", "sl-sbook-cap", cv);
      h("b", "", cap, b.title);
      if (b.author) h("span", "", cap, b.author);
      if (b.rating) miniStars(cap, b.rating);
      cardActions(cv, b, el);
      el.onclick = (e) => openIn(b.file, root, e.ctrlKey || e.metaKey);
      if (isNew(b)) {
        el.addClass("sl-new");
        setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" }), 300);
      }
      return el;
    }
    function renderShelves(list, anim) {
      const NO = L().noCategory;
      const groups = new Map();
      for (const b of list) {
        for (const g of b.genres.length ? b.genres : [NO]) {
          if (S.genre !== "all" && g !== S.genre) continue;
          if (!groups.has(g)) groups.set(g, []);
          groups.get(g).push(b);
        }
      }
      const order = [...groups.keys()].sort((a, b) =>
        (a === NO) - (b === NO) || groups.get(b).length - groups.get(a).length || a.localeCompare(b, lc));
      order.forEach((g, gi) => {
        const items = groups.get(g);
        const sec = h("div", "sl-shelf-sec" + (anim ? " sl-in" : ""), grid);
        css(sec, { "--d": gi * 90 + "ms", "--h": String(g === NO ? 0 : hue(g)) });
        const head = h("div", "sl-shelf-head", sec);
        const name = h("div", "sl-shelf-name", head);
        h("i", "", name);
        h("span", "", name, g);
        h("small", "", name, L().books(items.length));
        const readN = items.filter((b) => b.status === ST.READ).length;
        const prog = h("div", "sl-shelf-prog", head);
        h("span", "", prog, L().readOf(readN, items.length));
        const pb = h("div", "sl-progress", prog);
        const fill = h("span", "", pb);
        requestAnimationFrame(() => requestAnimationFrame(() => css(fill, { "--p": String(readN / items.length) })));
        const nav = h("div", "sl-shelf-nav", head);
        const l = h("button", "", nav, "‹");
        const r = h("button", "", nav, "›");
        l.type = r.type = "button";
        const wrap = h("div", "sl-shelf-wrap", sec);
        const row = h("div", "sl-shelf-books", wrap);
        items.forEach((b, i) => row.appendChild(shelfBook(b, i, anim)));
        h("div", "sl-board", wrap);
        const upd = () => {
          const atL = row.scrollLeft < 4, atR = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4;
          l.disabled = atL; r.disabled = atR;
          wrap.toggleClass("fade-l", !atL);
          wrap.toggleClass("fade-r", !atR);
          nav.toggleClass("sl-hidden", atL && atR);
        };
        l.onclick = () => row.scrollBy({ left: -row.clientWidth * 0.8, behavior: "smooth" });
        r.onclick = () => row.scrollBy({ left: row.clientWidth * 0.8, behavior: "smooth" });
        row.addEventListener("scroll", upd, { passive: true });
        const ro = new ResizeObserver(() => { if (!row.isConnected) return ro.disconnect(); upd(); });
        ro.observe(row);
        setTimeout(upd, 60);
      });
    }

    function paintControls() {
      tabs.empty();
      const tabDefs = [
        ["all", L().tab.all, books.length, ""],
        [ST.READING, L().tab.reading, reading.length, ST.READING],
        [ST.QUEUE, L().tab.queue, queue.length, ST.QUEUE],
        [ST.READ, L().tab.read, read.length, ST.READ],
      ];
      for (const [v, label, n, cls] of tabDefs) {
        const b = h("button", "sl-tab" + (cls ? " sl-st-" + cls : "") + (S.status === v ? " on" : ""), tabs);
        b.type = "button";
        if (cls) h("span", "sl-dot", b);
        h("span", "", b, label);
        h("span", "n", b, String(n));
        b.onclick = () => { S.status = v; save(); paintControls(); renderGrid(true); };
      }

      genresRow.empty();
      const gCount = {};
      books.forEach((b) => b.genres.forEach((g) => (gCount[g] = (gCount[g] || 0) + 1)));
      const gList = Object.keys(gCount).sort((a, b) => gCount[b] - gCount[a] || a.localeCompare(b, lc));
      if (S.genre !== "all" && !gCount[S.genre]) S.genre = "all";
      if (S.year) {
        const yc = h("button", "sl-chip sl-chip-year on", genresRow);
        yc.type = "button";
        h("span", "", yc, L().yearChip(S.year));
        h("b", "", yc, "✕");
        yc.onclick = () => {
          S.year = null; save();
          root.querySelectorAll(".sl-bar").forEach((el) => el.removeClass("on"));
          paintControls(); renderGrid(true);
        };
      }
      if (!gList.length) return;
      const all = h("button", "sl-chip all" + (S.genre === "all" ? " on" : ""), genresRow);
      all.type = "button";
      h("i", "", all);
      h("span", "", all, L().allCategories);
      all.onclick = () => { S.genre = "all"; save(); paintControls(); renderGrid(true); };
      for (const g of gList) {
        const c = h("button", "sl-chip" + (S.genre === g ? " on" : ""), genresRow);
        c.type = "button";
        css(c, { "--h": String(hue(g)) });
        h("i", "", c);
        h("span", "", c, g);
        h("small", "", c, String(gCount[g]));
        c.onclick = () => { S.genre = S.genre === g ? "all" : g; save(); paintControls(); renderGrid(true); };
      }
    }

    function sorted(list) {
      const byTitle = (a, b) => a.title.localeCompare(b.title, lc);
      const fns = {
        status: (a, b) => ST_ORDER[a.status] - ST_ORDER[b.status] ||
          (a.status === ST.READ ? readKey(b.read) - readKey(a.read) : b.added - a.added) || byTitle(a, b),
        recent: (a, b) => readKey(b.read) * (b.status === ST.READ) - readKey(a.read) * (a.status === ST.READ) || b.added - a.added,
        added: (a, b) => b.added - a.added,
        rating: (a, b) => b.rating - a.rating || byTitle(a, b),
        title: byTitle,
        author: (a, b) => (a.author || "\uffff").localeCompare(b.author || "\uffff", lc) || byTitle(a, b),
      };
      return list.slice().sort(fns[S.sort] || fns.status);
    }

    function card(b, i, anim) {
      const c = h("div", `sl-card sl-st-${b.status}` + (anim ? " sl-in" : ""));
      css(c, { "--d": Math.min(i, 18) * 40 + "ms" });
      const cw = h("div", "sl-cover", c);
      coverInto(cw, b);
      h("div", "sl-shine", cw);
      const badge = h("span", "sl-badge", cw);
      h("span", "sl-dot", badge);
      h("span", "", badge, stLabel(b.status));
      cardActions(cw, b, c);

      const bd = h("div", "sl-card-body", c);
      h("div", "sl-card-title", bd, b.title);
      h("div", "sl-card-author", bd, b.author || L().noAuthor).toggleClass("muted", !b.author);
      if (b.genre) genreTag(h("div", "sl-card-meta", bd), b.genre);
      const foot = h("div", "sl-card-foot", bd);
      miniStars(foot, b.rating);
      if (b.status === ST.READ && b.read) h("span", "sl-card-date", foot, fmtRead(b.read));
      else if (b.status === ST.READING) h("span", "sl-card-date now", foot, L().readingShort);

      c.onclick = (e) => openIn(b.file, root, e.ctrlKey || e.metaKey);
      if (animOn()) {
        c.onmousemove = (e) => {
          const r = cw.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
          css(c, { "--ry": (px - 0.5) * 14 + "deg", "--rx": (0.5 - py) * 10 + "deg", "--mx": px * 100 + "%", "--my": py * 100 + "%" });
        };
        c.onmouseleave = () => css(c, { "--rx": "0deg", "--ry": "0deg" });
      }
      if (isNew(b)) {
        c.addClass("sl-new");
        setTimeout(() => c.scrollIntoView({ behavior: "smooth", block: "nearest" }), 300);
      }
      return c;
    }

    function renderGrid(anim) {
      anim = anim && animOn();
      grid.empty();
      grid.className = S.view === "shelves" && books.length ? "sl-shelves" : "sl-grid";
      if (!books.length) {
        const e = h("div", "sl-empty", grid);
        h("div", "sl-empty-ico", e, "📖");
        h("div", "sl-empty-t", e, L().emptyShelf);
        h("div", "sl-empty-s", e, L().emptyShelfSub);
        const b = addButton(e, "sl-btn sl-btn-primary", L().addFirst);
        b.onclick = () => openForm(null, { onDone: afterAdd });
        return;
      }
      const needle = (S.q || "").trim().toLowerCase();
      const list = sorted(books.filter((b) =>
        (S.status === "all" || b.status === S.status) &&
        (S.genre === "all" || b.genres.includes(S.genre)) &&
        (!S.year || (b.status === ST.READ && b.read && b.read.y === S.year)) &&
        (!needle || [b.title, b.author, ...b.genres].join(" ").toLowerCase().includes(needle))));
      if (!list.length) {
        const e = h("div", "sl-empty small", grid);
        h("div", "sl-empty-ico", e, "🔍");
        h("div", "sl-empty-t", e, L().nothingFound);
        const b = h("button", "sl-btn", e, L().resetFilters);
        b.type = "button";
        b.onclick = () => {
          Object.assign(S, { status: "all", genre: "all", q: "", year: null });
          save(); q.value = "";
          root.querySelectorAll(".sl-bar").forEach((el) => el.removeClass("on"));
          paintControls(); renderGrid(true);
        };
        return;
      }
      if (S.view === "shelves") renderShelves(list, anim);
      else list.forEach((b, i) => grid.appendChild(card(b, i, anim)));
    }

    paintControls();
    renderGrid(first || !!(G.highlight && Date.now() - G.highlight.t < 8000));
    return root;
  }

  /* ───────── BOOK NOTE HEADER ───────── */

  function countSections(text) {
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, "");
    const sec = { ideas: [], quotes: [], apply: [] };
    let cur = null, inCode = false;
    for (const line of body.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) { inCode = !inCode; continue; }
      if (inCode) continue;
      const hm = line.match(/^#{1,6}\s+(.*)$/);
      if (hm) {
        const t = hm[1].toLowerCase();
        cur = /мысл|инсайт|idea|insight|takeaway/.test(t) ? "ideas" : /цитат|quote/.test(t) ? "quotes" : /примен|apply|action/.test(t) ? "apply" : null;
        continue;
      }
      if (cur) sec[cur].push(line);
    }
    const content = (l) => l.replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])?\s*(?:\[.\]\s*)?/, "").replace(/%%.*?%%/g, "").trim();
    const ideas = sec.ideas.filter((l) => (/^\S|^\s*([-*+]|\d+[.)])\s/.test(l)) && content(l)).length;
    let quotes = 0, inQ = false;
    for (const l of sec.quotes) {
      const isQ = /^\s*>/.test(l) && content(l);
      if (isQ && !inQ) quotes++;
      inQ = /^\s*>/.test(l) && (inQ || !!isQ);
      if (!/^\s*>/.test(l) && /^\s*[-*+]\s+\S/.test(l) && content(l)) quotes++;
    }
    let total = 0, done = 0;
    for (const l of sec.apply) {
      const t = l.match(/^\s*[-*+]\s+\[(.)\]\s*(.*)$/);
      if (t) { if (t[2].trim()) { total++; if (t[1] !== " ") done++; } }
      else if (/^\s*[-*+]\s+\S/.test(l)) total++;
    }
    return { ideas, quotes, total, done };
  }

  async function renderBook(container, prevRoot, sourcePath) {
    if (prevRoot && !prevRoot.isConnected) return prevRoot;
    const file = resolveFile(sourcePath);
    if (!file) return null;
    const b = bookFromFile(file);
    const cnt = countSections(await app.vault.cachedRead(file));
    const src = coverSrc(b.cover, file.path);
    const ck = "book:" + sourcePath;
    const key = JSON.stringify([plugin.renderVersion, b.title, b.author, b.genres, b.status, b.rating, b.read, src, b.added, cnt]);
    const cached = G.cache[ck];
    if (!prevRoot && cached && cached.key === key && !cached.el.isConnected) {
      container.appendChild(cached.el);
      return cached.el;
    }
    if (prevRoot && (!prevRoot.isConnected || (cached && cached.el === prevRoot && cached.key === key))) return prevRoot;
    const first = !G.animated.has(ck) && animOn();
    G.animated.add(ck);

    const root = h("div", "sl-book" + (first ? "" : " sl-calm"));
    if (prevRoot) prevRoot.replaceWith(root); else container.appendChild(root);
    G.cache[ck] = { key, el: root };
    isolate(root);

    const rerender = () => renderBook(container, root, sourcePath);
    const setFm = async (fn) => {
      const w = waitMeta(file.path, 900);
      await app.fileManager.processFrontMatter(file, fn);
      await w;
      rerender();
    };
    const openLibrary = () => plugin.openLibrary(root);

    /* navigation */
    const nav = h("div", "sl-nav", root);
    const back = h("a", "sl-back", nav);
    h("span", "arr", back, "←");
    back.appendText(" " + L().back);
    back.title = L().backTitle;
    back.onclick = (e) => { e.preventDefault(); plugin.openLibrary(root, e.ctrlKey || e.metaKey); };
    const editBtn = h("button", "sl-btn sl-btn-ghost", nav, L().edit);
    editBtn.type = "button";
    const edit = (extra) => openForm(bookFromFile(file), Object.assign({ onDone: rerender, onDelete: openLibrary }, extra));
    editBtn.onclick = () => edit();

    /* header */
    const head = h("div", `sl-head sl-st-${b.status}` + (first ? " sl-in" : ""), root);
    if (src) css(head, { "--cover": `url(${JSON.stringify(src)})` });
    h("div", "sl-head-bg", head);
    const coverBox = h("div", "sl-head-cover" + (src ? "" : " sl-drop"), head);
    coverBox.tabIndex = 0;
    const info = h("div", "sl-head-info", head);

    const fi = h("input", "sl-hidden", root);
    fi.type = "file"; fi.accept = "image/*";
    const applyCover = async (c) => {
      if (!c) return;
      const link = await saveCover(c, b.title);
      if (c.preview && c.kind === "file") URL.revokeObjectURL(c.preview);
      await setFm((fm) => { fm.cover = link; });
      toast(L().coverUpdated, "🖼️");
    };
    const findBtn = (parent) => {
      if (!cfg().searchEnabled) return;
      const fb = h("button", "sl-find-cover", parent, L().findCoverOnline);
      fb.type = "button";
      fb.onclick = (e) => { e.stopPropagation(); edit({ autoSearch: true }); };
    };
    if (src) {
      const img = h("img", "", coverBox);
      img.alt = b.title;
      img.onload = () => {
        if (img.naturalWidth && img.naturalHeight) {
          G.ratio[src] = Math.max(0.5, Math.min(0.85, img.naturalWidth / img.naturalHeight));
          fit();
        }
      };
      img.src = src;
      const over = h("div", "sl-cover-over", coverBox);
      h("div", "", over, "🖼️");
      h("div", "", over, L().replaceCover);
      h("small", "", over, L().replaceHint);
      findBtn(over);
    } else {
      h("div", "sl-drop-ico", coverBox, "🖼️");
      h("div", "sl-drop-t", coverBox, L().addCover);
      rich(h("div", "sl-drop-h", coverBox), L().addCoverHint);
      findBtn(coverBox);
    }
    coverBox.onclick = () => fi.click();
    fi.onchange = async () => applyCover(await fileToCover(fi.files[0]));
    coverBox.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); coverBox.addClass("drag"); };
    coverBox.ondragleave = () => coverBox.removeClass("drag");
    coverBox.ondrop = async (e) => {
      e.preventDefault(); e.stopPropagation();
      coverBox.removeClass("drag");
      applyCover(await coverFromDrop(e));
    };
    const win = () => coverBox.ownerDocument.defaultView || activeWindow;
    const onPaste = async (e) => {
      if (!coverBox.isConnected) { win().removeEventListener("paste", onPaste, true); return; }
      const imgFile = imageFromClipboard(e);
      const url = !imgFile && urlFromText(e.clipboardData && e.clipboardData.getData("text"));
      if (!imgFile && !url) return;
      e.preventDefault(); e.stopPropagation();
      applyCover(imgFile ? await fileToCover(imgFile) : urlToCover(url));
    };
    coverBox.onmouseenter = () => win().addEventListener("paste", onPaste, true);
    coverBox.onmouseleave = () => win().removeEventListener("paste", onPaste, true);

    /* info */
    const tags = h("div", "sl-head-tags", info);
    if (b.genres.length) b.genres.forEach((g) => genreTag(tags, g));
    else {
      const t = h("span", "sl-tag sl-tag-empty", tags, L().addCategory);
      t.onclick = () => edit();
    }
    h("div", "sl-title", info, b.title);
    const au = h("div", "sl-author" + (b.author ? "" : " muted"), info, b.author || L().noAuthorEdit);
    if (!b.author) au.onclick = () => edit();

    const seg = h("div", "sl-seg", info);
    for (const st of ST_LIST) {
      const btn = h("button", `sl-seg-btn sl-st-${st}` + (st === b.status ? " on" : ""), seg);
      btn.type = "button";
      h("span", "sl-dot", btn);
      h("span", "", btn, stLabel(st));
      btn.onclick = () => {
        if (st === b.status) return;
        seg.querySelectorAll(".sl-seg-btn").forEach((x) => x.toggleClass("on", x === btn));
        setFm((fm) => {
          fm.status = stLabel(st);
          if (st === ST.READ && !parseRead(fm.read)) fm.read = curMonth();
        });
        if (st === ST.READ) toast(L().finishedToast, "🎉");
      };
    }

    const rateRow = h("div", "sl-rate", info);
    h("span", "sl-rate-l", rateRow, L().fRating);
    starInput(rateRow, b.rating, (v) => setFm((fm) => { fm.rating = v; }));
    h("span", "sl-rate-v", rateRow, b.rating ? L().ratingOf(b.rating) : L().notRated);

    const facts = h("div", "sl-facts", info);
    if (b.status === ST.READ) {
      const f = h("span", "sl-fact editable", facts);
      f.title = L().changeMonth;
      f.appendText(L().finishedLabel);
      h("b", "", f, b.read ? fmtRead(b.read) : L().setMonth);
      f.onclick = () => {
        const inp = h("input", "sl-input sl-month");
        inp.type = "month";
        inp.value = readValue(b.read) || curMonth();
        f.replaceWith(inp);
        inp.focus();
        try { if (inp.showPicker) inp.showPicker(); } catch (e) { /* not supported */ }
        let done = false;
        const commit = () => {
          if (done) return;
          done = true;
          if (inp.value && inp.value !== readValue(b.read)) setFm((fm) => { fm.read = inp.value; });
          else rerender();
        };
        inp.onchange = commit;
        inp.onblur = commit;
        inp.onkeydown = (e) => { if (e.key === "Enter" || e.key === "Escape") commit(); };
      };
    } else if (b.status === ST.READING) {
      h("span", "sl-fact", facts, L().readingNowFact);
    }
    const af = h("span", "sl-fact", facts, L().addedLabel);
    h("b", "", af, fmtDate(b.added));

    const ctr = h("div", "sl-counters", info);
    const counter = (icon, n, text) => {
      const c = h("span", "sl-counter" + (n ? "" : " zero"), ctr);
      c.appendText(icon + " ");
      h("b", "", c, String(n));
      c.appendText(" " + text);
    };
    counter("💡", cnt.ideas, L().ideas(cnt.ideas));
    counter("💬", cnt.quotes, L().quotes(cnt.quotes));
    if (cnt.total) {
      const c = h("span", "sl-counter apply", ctr);
      c.appendText("🎯 ");
      h("b", "", c, `${cnt.done}/${cnt.total}`);
      c.appendText(" " + L().applied);
      const pb = h("span", "sl-mini-progress", c);
      h("span", "", pb).setCssStyles({ width: (cnt.done / cnt.total) * 100 + "%" });
    } else counter("🎯", 0, L().actions);

    /* the cover is as tall as the info block */
    const fit = () => {
      if (!root.isConnected) return;
      const narrow = head.clientWidth < 560;
      head.toggleClass("sl-narrow", narrow);
      if (narrow) { coverBox.setCssStyles({ height: "", width: "" }); return; }
      const ih = info.offsetHeight;
      if (!ih) return;
      const hh = Math.max(230, ih);
      const w = Math.round(Math.min(hh * (G.ratio[src] || 2 / 3), head.clientWidth * 0.42));
      if (Math.abs(coverBox.offsetWidth - w) > 1 || Math.abs(coverBox.offsetHeight - hh) > 1) {
        coverBox.setCssStyles({ height: hh + "px", width: w + "px" });
        G.size[ck] = [w, hh];
      }
    };
    if (G.size[ck]) coverBox.setCssStyles({ width: G.size[ck][0] + "px", height: G.size[ck][1] + "px" });
    const ro = new ResizeObserver(() => { if (!root.isConnected) { ro.disconnect(); return; } requestAnimationFrame(fit); });
    ro.observe(info);
    ro.observe(head);
    requestAnimationFrame(fit);
    return root;
  }

  /* ───────── MENTIONS ───────── */

  function renderLinks(container, prevRoot, sourcePath) {
    const file = resolveFile(sourcePath);
    if (!file) return null;
    const res = app.metadataCache.resolvedLinks || {};
    const srcs = Object.keys(res)
      .filter((p) => p !== file.path && p !== libraryPath() && !isMocPath(p) && res[p] && res[p][file.path])
      .sort();
    const ck = "links:" + sourcePath;
    const key = JSON.stringify([plugin.renderVersion, srcs]);
    const cached = G.cache[ck];
    if (prevRoot && cached && cached.el === prevRoot && cached.key === key) return prevRoot;
    const box = h("div", "sl-links");
    if (prevRoot && prevRoot.isConnected) prevRoot.replaceWith(box); else container.appendChild(box);
    G.cache[ck] = { key, el: box };
    isolate(box);
    h("div", "sl-links-title", box, L().mentioned);
    if (!srcs.length) {
      h("div", "sl-links-empty", box, L().noMentions);
      return box;
    }
    const wrap = h("div", "sl-links-list", box);
    for (const p of srcs) {
      const f = app.vault.getAbstractFileByPath(p);
      if (!(f instanceof TFile)) continue;
      const a = h("a", "sl-link-chip", wrap, f.basename);
      a.title = p;
      a.onclick = (e) => { e.preventDefault(); openIn(f, box, e.ctrlKey || e.metaKey); };
    }
    return box;
  }

  /* ───────── GRAPH NOTES (MOC) ─────────
     Plain notes with real [[links]]: library → categories → books. */

  function isMocPath(p) {
    if (!p.startsWith(mocFolder() + "/")) return false;
    const f = app.vault.getAbstractFileByPath(p);
    const fm = f instanceof TFile ? (app.metadataCache.getFileCache(f) || {}).frontmatter : null;
    return !!fm && fm.generated === MOC_MARKER;
  }
  function mocLink(path, alias) {
    const p = path.replace(/\.md$/, "");
    const a = alias ? String(alias).replace(/[|[\]]/g, "") : "";
    return a ? `[[${p}|${a}]]` : `[[${p}]]`;
  }
  const mocWritten = new Set(); // paths we created this session (the metadata cache may lag behind)
  const isOwnMoc = (f) => f instanceof TFile && (mocWritten.has(f.path) || ((app.metadataCache.getFileCache(f) || {}).frontmatter || {}).generated === MOC_MARKER);
  const ownMocText = (text) => /^generated:\s*["']?library-moc["']?\s*$/m.test((String(text).match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || "");
  /* Where a MOC note may go: a free path or one of our own notes. A person's note with the same name is
     never overwritten: ours gets a "(SmartLib)" suffix instead. */
  function mocTarget(p) {
    const free = (q) => { const f = app.vault.getAbstractFileByPath(q); return !f || isOwnMoc(f); };
    if (free(p)) return p;
    const base = p.replace(/\.md$/, "");
    for (let i = 1; ; i++) {
      const q = `${base} (SmartLib${i > 1 ? " " + i : ""}).md`;
      if (free(q)) return q;
    }
  }
  function buildMoc(books) {
    const t = L(), lc = t.code;
    const groups = new Map();
    for (const b of books)
      for (const g of b.genres.length ? b.genres : [t.noCategory]) {
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(b);
      }
    const names = [...groups.keys()].sort((a, b) =>
      (a === t.noCategory) - (b === t.noCategory) || groups.get(b).length - groups.get(a).length || a.localeCompare(b, lc));
    const head = `---\ngenerated: ${MOC_MARKER}\ntags:\n  - moc\n---\n${t.mocNote}\n\n`;
    const hubPath = mocTarget(`${mocFolder()}/${safeName(t.mocHub)}.md`);
    const themePath = (g) => mocTarget(`${mocFolder()}/${safeName(t.mocPrefix + g)}.md`);
    const files = new Map();
    files.set(hubPath, head + `${t.mocCatalog}: ${mocLink(libraryPath(), "📚 " + libraryTitle())}\n\n## ${t.mocCategories}\n\n` +
      names.map((g) => {
        const l = groups.get(g);
        const r = l.filter((b) => b.status === ST.READ).length;
        return `- ${mocLink(themePath(g), g)} — ${t.mocLine(l.length, r)}`;
      }).join("\n") + "\n");
    for (const g of names) {
      const list = groups.get(g).slice().sort((a, b) => a.title.localeCompare(b.title, lc));
      files.set(themePath(g), head + `${t.mocFrom} ${mocLink(hubPath, t.mocHub)}\n\n` +
        list.map((b) => `- ${mocLink(b.path, b.title)}${b.author ? " — " + b.author : ""}${b.status === ST.READ ? " ✓" : ""}`).join("\n") + "\n");
    }
    return files;
  }
  async function syncMoc() {
    const files = buildMoc(getBooks());
    await ensureFolder(mocFolder());
    for (const [p, text] of files) {
      const f = app.vault.getAbstractFileByPath(p);
      if (!f) { await app.vault.create(p, text); mocWritten.add(p); continue; }
      if (!(f instanceof TFile)) continue;
      const old = await app.vault.read(f);
      if (old !== text && ownMocText(old)) await app.vault.process(f, () => text);
    }
    // a category disappeared — remove its note (only notes we generated)
    const folder = app.vault.getAbstractFileByPath(mocFolder());
    if (!(folder instanceof TFolder)) return;
    for (const f of [...folder.children]) {
      if (!(f instanceof TFile) || f.extension !== "md" || files.has(f.path)) continue;
      const fm = (app.metadataCache.getFileCache(f) || {}).frontmatter;
      if (fm && fm.generated === MOC_MARKER) await app.vault.delete(f);
    }
  }

  return {
    renderLibrary, renderBook, renderLinks, openForm, syncMoc, isMocPath, inBooks,
    getBooks, applyTemplateToEmpty, ensureFolder, uniquePath, confirmDialog, toast, resolveFile,
    hue, libraryPath,
  };
}
