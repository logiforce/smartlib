/* SmartLib — a beautiful book library for Obsidian. */
import {
  Plugin, PluginSettingTab, Setting, MarkdownRenderChild, TFile, TFolder,
  AbstractInputSuggest, Notice, normalizePath, moment, debounce,
} from "obsidian";
import { DICTS, pickLanguage } from "./i18n";
import { createUI, hueToHex, hashHue } from "./ui";

const REPO_URL = "https://github.com/logiforce/smartlib";

const DEFAULTS = {
  language: "auto",
  booksFolder: "",
  coversFolder: "",
  libraryNote: "",
  mocFolder: "",
  templatePath: "",
  autoTemplate: true,
  categories: null,
  goal: 12,
  libraryTitle: "",
  defaultView: "grid",
  hideMeta: true,
  animations: true,
  searchEnabled: true,
  searchProvider: "auto",
  googleApiKey: "",
  saveCovers: true,
  mocEnabled: true,
};

const LIBRARY_NOTE = "---\ncssclasses:\n  - smartlib-library\n---\n```smartlib\nlibrary\n```\n";
const LIBRARY_BLOCK = /```+[ \t]*smartlib[ \t]*\r?\n\s*library\b/;

/* A rendered ```smartlib``` block that re-renders itself when its data changes. */
class SmartLibBlock extends MarkdownRenderChild {
  constructor(plugin, el, kind, sourcePath) {
    super(el);
    this.plugin = plugin;
    this.kind = kind;
    this.sourcePath = sourcePath;
  }
  onload() {
    this.plugin.blocks.add(this);
    this.render(false);
  }
  onunload() {
    this.plugin.blocks.delete(this);
  }
  async render(refresh) {
    const el = this.containerEl;
    const prev = refresh ? el.firstElementChild : null;
    if (refresh && !prev) return;
    const ui = this.plugin.ui;
    try {
      if (this.kind === "library") ui.renderLibrary(el, prev, this.sourcePath);
      else if (this.kind === "book") await ui.renderBook(el, prev, this.sourcePath);
      else if (this.kind === "links") ui.renderLinks(el, prev, this.sourcePath);
      else if (!refresh) el.createEl("pre", { cls: "sl-error", text: "SmartLib: library | book | links" });
    } catch (e) {
      console.error("SmartLib:", e);
      el.empty();
      el.createEl("pre", { cls: "sl-error", text: `${this.plugin.t.error}\n${(e && e.stack) || e}` });
    }
  }
}

/* Folder / file suggestions for path settings. */
class PathSuggest extends AbstractInputSuggest {
  constructor(app, inputEl, kind, onPick) {
    super(app, inputEl);
    this.kind = kind;
    this.onPick = onPick;
  }
  getSuggestions(query) {
    const q = query.toLowerCase();
    const items = this.kind === "folder"
      ? this.app.vault.getAllLoadedFiles().filter((f) => f instanceof TFolder && f.path !== "/")
      : this.app.vault.getMarkdownFiles();
    return items.map((f) => f.path).filter((p) => p.toLowerCase().includes(q)).sort().slice(0, 50);
  }
  renderSuggestion(path, el) {
    el.setText(path);
  }
  selectSuggestion(path) {
    this.setValue(path);
    this.onPick(path);
    this.close();
  }
}

export default class SmartLibPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.state = { animated: new Set(), cache: {}, ratio: {}, size: {}, files: {}, highlight: null };
    this.blocks = new Set();
    this.renderVersion = 0;
    this.ui = createUI(this);
    this.applyBodyClasses();

    this.registerMarkdownCodeBlockProcessor("smartlib", (source, el, ctx) => {
      const kind = (source.trim().split(/\s+/)[0] || "library").toLowerCase();
      ctx.addChild(new SmartLibBlock(this, el, kind, ctx.sourcePath));
    });

    this.addRibbonIcon("library", this.t.cmdOpen, () => this.openLibrary());
    this.addCommand({ id: "open-library", name: this.t.cmdOpen, callback: () => this.openLibrary() });
    this.addCommand({
      id: "add-book",
      name: this.t.cmdAdd,
      callback: () => this.ui.openForm(null, {
        onDone: (file) => {
          this.state.highlight = { path: file.path, t: Date.now() };
          this.app.workspace.getLeaf(false).openFile(file);
        },
      }),
    });
    this.addCommand({
      id: "rebuild-moc",
      name: this.t.cmdMoc,
      callback: async () => {
        await this.ui.syncMoc();
        new Notice(this.t.mocDone);
      },
    });

    this.addSettingTab(new SmartLibSettingTab(this.app, this));

    this.refreshLibraries = debounce(() => this.refreshKind("library"), 300, true);
    this.refreshLinks = debounce(() => this.refreshKind("links"), 500, true);

    this.app.workspace.onLayoutReady(() => {
      const { vault, metadataCache } = this.app;
      this.registerEvent(metadataCache.on("changed", (file) => {
        this.refreshBook(file.path);
        if (this.ui.inBooks(file.path)) { this.refreshLibraries(); this.scheduleMoc(); }
      }));
      this.registerEvent(vault.on("delete", (f) => {
        if (this.ui.inBooks(f.path)) { this.refreshLibraries(); this.scheduleMoc(); }
      }));
      this.registerEvent(vault.on("rename", (f, old) => {
        if (this.ui.inBooks(f.path) || this.ui.inBooks(old)) { this.refreshLibraries(); this.scheduleMoc(); }
      }));
      this.registerEvent(vault.on("create", (f) => {
        if (!(f instanceof TFile) || !this.ui.inBooks(f.path)) return;
        this.scheduleMoc();
        if (this.settings.autoTemplate) {
          window.setTimeout(async () => {
            try { await this.ui.applyTemplateToEmpty(f); } catch (e) { console.error("SmartLib:", e); }
          }, 400);
        }
      }));
      this.registerEvent(metadataCache.on("resolved", () => this.refreshLinks()));
      this.scheduleMoc(4000);
    });
  }

  onunload() {
    window.clearTimeout(this.mocTimer);
    document.body.removeClass("smartlib-hide-meta", "smartlib-no-anim");
  }

  /* ───── settings ───── */

  async loadSettings() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULTS, data);
    this.applyLanguage();
    const d = this.t;
    let changed = false;
    const fill = (key, val) => { if (!this.settings[key]) { this.settings[key] = val; changed = true; } };
    fill("booksFolder", d.folders.books);
    fill("coversFolder", d.folders.covers);
    fill("libraryNote", d.folders.library);
    fill("mocFolder", d.folders.moc);
    if (!Array.isArray(this.settings.categories)) {
      this.settings.categories = this.defaultCategories();
      changed = true;
    }
    if (changed) await this.saveData(this.settings);
  }
  defaultCategories() {
    return this.t.defaultCategories.map(([name, h]) => ({ name, color: hueToHex(h) }));
  }
  applyLanguage() {
    this.lang = pickLanguage(this.settings.language, moment.locale());
    this.t = DICTS[this.lang];
  }
  applyBodyClasses() {
    document.body.toggleClass("smartlib-hide-meta", !!this.settings.hideMeta);
    document.body.toggleClass("smartlib-no-anim", !this.settings.animations);
  }
  async saveSettings() {
    await this.saveData(this.settings);
    this.applyLanguage();
    this.applyBodyClasses();
    this.refreshAll();
  }
  async updateSettings(patch) {
    Object.assign(this.settings, patch);
    await this.saveSettings();
  }
  /* New categories typed in the add/edit window join the settings list with their own color. */
  async rememberCategories(names) {
    const list = this.settings.categories;
    let added = false;
    for (const n of names) {
      const name = String(n || "").trim();
      if (!name || list.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
      list.push({ name, color: hueToHex(hashHue(name)) });
      added = true;
    }
    if (added) await this.saveData(this.settings);
  }

  /* ───── rendering ───── */

  refreshAll() {
    this.renderVersion++;
    for (const b of this.blocks) b.render(true);
    this.scheduleMoc(800);
  }
  refreshKind(kind) {
    for (const b of this.blocks) if (b.kind === kind) b.render(true);
  }
  refreshBook(path) {
    for (const b of this.blocks) if (b.kind === "book" && b.sourcePath === path) b.render(true);
  }

  scheduleMoc(delay = 1500) {
    if (!this.settings.mocEnabled) return;
    window.clearTimeout(this.mocTimer);
    this.mocTimer = window.setTimeout(async () => {
      if (this.mocBusy) { this.mocAgain = true; return; }
      this.mocBusy = true;
      try { await this.ui.syncMoc(); } catch (e) { console.error("SmartLib MOC:", e); }
      this.mocBusy = false;
      if (this.mocAgain) { this.mocAgain = false; this.scheduleMoc(400); }
    }, delay);
  }

  async openLibrary(fromEl, newTab) {
    const path = this.ui.libraryPath();
    let file = this.app.vault.getAbstractFileByPath(path);
    if (!file) {
      const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      if (dir) await this.ui.ensureFolder(dir);
      file = await this.app.vault.create(path, LIBRARY_NOTE);
    } else if (!(file instanceof TFile) || !LIBRARY_BLOCK.test(await this.app.vault.cachedRead(file))) {
      // Someone's own note (or a folder) already has this name: leave it alone and put the catalog next to it.
      const np = await this.ui.uniquePath(path.replace(/\.md$/i, "") + " (SmartLib)", "md");
      file = await this.app.vault.create(np, LIBRARY_NOTE);
      await this.updateSettings({ libraryNote: np });
      new Notice(this.t.libraryMoved(np), 10000);
    }
    let leaf = null;
    if (fromEl && !newTab) {
      this.app.workspace.iterateAllLeaves((l) => {
        if (!leaf && l.view && l.view.containerEl && l.view.containerEl.contains(fromEl)) leaf = l;
      });
    }
    await (leaf || this.app.workspace.getLeaf(newTab ? "tab" : false)).openFile(file);
  }
}

/* ───── settings tab ───── */

class SmartLibSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    const p = this.plugin, st = p.settings, t = p.t, s = t.s;
    containerEl.empty();
    containerEl.addClass("sl-settings");

    new Setting(containerEl)
      .setName(s.language)
      .setDesc(s.languageDesc)
      .addDropdown((d) => d
        .addOption("auto", s.langAuto)
        .addOption("ru", "Русский")
        .addOption("en", "English")
        .setValue(st.language)
        .onChange(async (v) => { await p.updateSettings({ language: v }); this.display(); }));

    /* folders */
    new Setting(containerEl).setName(s.hFolders).setHeading();
    this.pathSetting(s.booksFolder, s.booksFolderDesc, "booksFolder", "folder");
    this.pathSetting(s.coversFolder, s.coversFolderDesc, "coversFolder", "folder");
    this.pathSetting(s.libraryNote, s.libraryNoteDesc, "libraryNote", "file")
      .addButton((b) => b.setButtonText(s.createLibrary).onClick(() => p.openLibrary()));
    this.pathSetting(s.template, s.templateDesc, "templatePath", "file");
    new Setting(containerEl)
      .setName(s.autoTemplate)
      .setDesc(s.autoTemplateDesc)
      .addToggle((tg) => tg.setValue(st.autoTemplate).onChange((v) => p.updateSettings({ autoTemplate: v })));

    /* categories */
    new Setting(containerEl).setName(s.hCategories).setHeading();
    containerEl.createEl("p", { cls: "setting-item-description sl-set-desc", text: s.categoriesDesc });
    const catBox = containerEl.createDiv("sl-set-cats");
    this.renderCategories(catBox);
    new Setting(containerEl)
      .addButton((b) => b.setButtonText(s.resetCategories).onClick(async () => {
        await p.updateSettings({ categories: p.defaultCategories() });
        this.renderCategories(catBox);
      }))
      .addButton((b) => b.setCta().setButtonText(s.addCategory).onClick(async () => {
        let name = s.newCategory, i = 2;
        while (st.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) name = `${s.newCategory} ${i++}`;
        st.categories.push({ name, color: hueToHex(Math.floor(Math.random() * 360)) });
        await p.saveSettings();
        this.renderCategories(catBox, true);
      }));

    /* catalog */
    new Setting(containerEl).setName(s.hLibrary).setHeading();
    new Setting(containerEl)
      .setName(s.goal)
      .setDesc(s.goalDesc)
      .addText((tx) => {
        tx.inputEl.type = "number";
        tx.inputEl.min = "1";
        tx.setValue(String(st.goal)).onChange(async (v) => {
          const n = parseInt(v);
          if (n > 0) await p.updateSettings({ goal: n });
        });
      });
    new Setting(containerEl)
      .setName(s.defaultView)
      .addDropdown((d) => d
        .addOption("grid", t.grid)
        .addOption("shelves", t.shelves)
        .setValue(st.defaultView)
        .onChange((v) => p.updateSettings({ defaultView: v })));
    new Setting(containerEl)
      .setName(s.hideMeta)
      .setDesc(s.hideMetaDesc)
      .addToggle((tg) => tg.setValue(st.hideMeta).onChange((v) => p.updateSettings({ hideMeta: v })));
    new Setting(containerEl)
      .setName(s.animations)
      .setDesc(s.animationsDesc)
      .addToggle((tg) => tg.setValue(st.animations).onChange((v) => p.updateSettings({ animations: v })));

    /* online search */
    new Setting(containerEl).setName(s.hSearch).setHeading();
    new Setting(containerEl)
      .setName(s.searchEnabled)
      .setDesc(s.searchEnabledDesc)
      .addToggle((tg) => tg.setValue(st.searchEnabled).onChange(async (v) => { await p.updateSettings({ searchEnabled: v }); this.display(); }));
    if (st.searchEnabled) {
      new Setting(containerEl)
        .setName(s.provider)
        .addDropdown((d) => d
          .addOption("auto", s.providerAuto)
          .addOption("litres", "LitRes")
          .addOption("openlibrary", "Open Library")
          .addOption("google", "Google Books")
          .setValue(st.searchProvider)
          .onChange((v) => p.updateSettings({ searchProvider: v })));
      new Setting(containerEl)
        .setName(s.googleKey)
        .setDesc(s.googleKeyDesc)
        .addText((tx) => {
          tx.inputEl.type = "password";
          tx.setValue(st.googleApiKey).onChange(async (v) => { st.googleApiKey = v.trim(); await p.saveData(st); });
        });
      new Setting(containerEl)
        .setName(s.saveCovers)
        .setDesc(s.saveCoversDesc)
        .addToggle((tg) => tg.setValue(st.saveCovers).onChange((v) => p.updateSettings({ saveCovers: v })));
    }

    /* graph */
    new Setting(containerEl).setName(s.hMoc).setHeading();
    new Setting(containerEl)
      .setName(s.mocEnabled)
      .setDesc(s.mocEnabledDesc)
      .addToggle((tg) => tg.setValue(st.mocEnabled).onChange(async (v) => { await p.updateSettings({ mocEnabled: v }); this.display(); }));
    if (st.mocEnabled) {
      this.pathSetting(s.mocFolder, "", "mocFolder", "folder")
        .addButton((b) => b.setButtonText(s.mocRebuild).onClick(async () => {
          await p.ui.syncMoc();
          new Notice(t.mocDone);
        }));
    }

    /* about */
    new Setting(containerEl).setName(s.hAbout).setHeading();
    const about = new Setting(containerEl).setName(`SmartLib ${p.manifest.version}`).setDesc(s.aboutDesc);
    about.addButton((b) => b.setButtonText("GitHub").onClick(() => window.open(REPO_URL)));
  }

  /* A text setting for a path that is applied when the field loses focus. */
  pathSetting(name, desc, key, kind) {
    const p = this.plugin;
    let value = p.settings[key];
    const commit = async () => {
      const v = value.trim() ? normalizePath(value.trim()) : "";
      if (v === p.settings[key]) return;
      if (!v && key !== "templatePath") return;
      await p.updateSettings({ [key]: v });
    };
    const setting = new Setting(this.containerEl).setName(name);
    if (desc) setting.setDesc(desc);
    setting.addText((tx) => {
      tx.setValue(value).onChange((v) => { value = v; });
      tx.inputEl.addEventListener("blur", commit);
      tx.inputEl.addClass("sl-set-path");
      new PathSuggest(this.app, tx.inputEl, kind, (v) => { value = v; commit(); });
    });
    return setting;
  }

  renderCategories(box, focusLast) {
    const p = this.plugin, st = p.settings, t = p.t, s = t.s;
    box.empty();
    st.categories.forEach((cat, idx) => {
      const row = new Setting(box).setClass("sl-set-cat");
      const preview = row.nameEl.createSpan({ cls: "sl-tag", text: cat.name });
      const paint = () => { preview.setText(cat.name || "…"); preview.setCssProps({ "--h": String(p.ui.hue(cat.name)) }); };
      paint();
      row.addColorPicker((cp) => cp.setValue(cat.color).onChange(async (v) => {
        cat.color = v;
        paint();
        await p.saveSettings();
      }));
      let draft = cat.name;
      row.addText((tx) => {
        tx.setValue(cat.name).onChange((v) => { draft = v; });
        tx.inputEl.addEventListener("blur", async () => {
          const name = draft.trim();
          if (!name || name === cat.name) { tx.setValue(cat.name); return; }
          if (st.categories.some((c, i) => i !== idx && c.name.toLowerCase() === name.toLowerCase())) {
            new Notice(s.duplicate);
            tx.setValue(cat.name);
            return;
          }
          const ok = await this.renameInBooks(cat.name, name);
          if (!ok) { tx.setValue(cat.name); draft = cat.name; return; }
          cat.name = name;
          paint();
          await p.saveSettings();
        });
        if (focusLast && idx === st.categories.length - 1) setTimeout(() => { tx.inputEl.focus(); tx.inputEl.select(); }, 30);
      });
      row.addExtraButton((b) => b.setIcon("trash-2").setTooltip(s.removeCategory).onClick(async () => {
        st.categories.splice(idx, 1);
        await p.saveSettings();
        this.renderCategories(box);
      }));
    });
  }

  /* Rename a category in every book that uses it (after asking). */
  async renameInBooks(from, to) {
    const p = this.plugin, s = p.t.s;
    const lower = from.toLowerCase();
    const books = p.ui.getBooks().filter((b) => b.genres.some((g) => g.toLowerCase() === lower));
    if (!books.length) return true;
    const ok = await p.ui.confirmDialog({ icon: "🏷️", title: s.renameAsk(from, to, books.length), ok: s.renameOk, danger: false });
    if (!ok) return false;
    for (const b of books) {
      await this.app.fileManager.processFrontMatter(b.file, (fm) => {
        const key = fm.genre != null ? "genre" : fm.category != null ? "category" : "тематика";
        const v = fm[key];
        const swap = (x) => (String(x).trim().toLowerCase() === lower ? to : x);
        fm[key] = Array.isArray(v) ? v.map(swap) : swap(v);
      });
    }
    p.ui.toast(s.renamed(books.length), "🏷️");
    return true;
  }
}
