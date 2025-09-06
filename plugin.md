This file is a merged representation of the entire codebase, combined into a single document by Repomix.

# File Summary

## Purpose
This file contains a packed representation of the entire repository's contents.
It is designed to be easily consumable by AI systems for analysis, code review,
or other automated processes.

## File Format
The content is organized as follows:
1. This summary section
2. Repository information
3. Directory structure
4. Multiple file entries, each consisting of:
  a. A header with the file path (## File: path/to/file)
  b. The full contents of the file in a code block

## Usage Guidelines
- This file should be treated as read-only. Any changes should be made to the
  original repository files, not this packed version.
- When processing this file, use the file path to distinguish
  between different files in the repository.
- Be aware that this file may contain sensitive information. Handle it with
  the same level of security as you would the original repository.

## Notes
- Some files may have been excluded based on .gitignore rules and Repomix's configuration
- Binary files are not included in this packed representation. Please refer to the Repository Structure section for a complete list of file paths, including binary files
- Files matching patterns in .gitignore are excluded
- Files matching default ignore patterns are excluded
- Files are sorted by Git change count (files with more changes are at the bottom)

## Additional Info

# Directory Structure
```
.gitignore
.tool-versions
main.ts
manifest.json
obsidian-plugin-plan.md
package.json
styles.css
tsconfig.json
```

# Files

## File: .tool-versions
````
nodejs 22.11.0
````

## File: .gitignore
````
node_modules
main.js
main.js.map
````

## File: main.ts
````typescript
import {
  App,
  MarkdownPostProcessorContext,
  MarkdownView,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
} from "obsidian";

import { RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
} from "@codemirror/view";

/* ---------------- Settings ---------------- */

interface WordCountIndicatorSettings {
  /** Words considered a “full” circle. */
  fullWordTarget: number; // default 1000

  /** Use log scale to avoid saturating on long notes. */
  useLogScale: boolean; // default true

  /** Show browser tooltip with exact word count. */
  showTooltip: boolean; // default true
}

const DEFAULT_SETTINGS: WordCountIndicatorSettings = {
  fullWordTarget: 1000,
  useLogScale: true,
  showTooltip: true,
};

/* ---------------- Utilities ---------------- */

function stripSectionAndAlias(link: string): string {
  // [[path#heading|alias]] -> "path"
  const pipe = link.indexOf("|");
  if (pipe !== -1) link = link.slice(0, pipe);
  const hash = link.indexOf("#");
  if (hash !== -1) link = link.slice(0, hash);
  return link.trim();
}

function countWords(text: string): number {
  // Simple, fast tokenizer. Adjust if you want to ignore code blocks, YAML, etc.
  const m = text.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9_’'-]+/g);
  return m ? m.length : 0;
}

function pctFromCount(count: number, full: number, useLog: boolean): number {
  if (count <= 0) return 0;
  if (!useLog) return Math.min(1, count / Math.max(1, full));
  // Log10 scale: log(count+1)/log(full+1)
  const denom = Math.log10(Math.max(2, full) + 1);
  const numer = Math.log10(count + 1);
  return Math.max(0, Math.min(1, numer / denom));
}

function renderIndicator(
  el: HTMLElement,
  count: number,
  settings: WordCountIndicatorSettings
) {
  const pct = pctFromCount(
    count,
    settings.fullWordTarget,
    settings.useLogScale
  );
  const angle = Math.round(pct * 360);
  el.style.setProperty("--wci-angle", `${angle}deg`);
  el.classList.remove("wci--loading");
  if (settings.showTooltip) el.setAttribute("title", `${count} words`);
  el.setAttribute("aria-label", `${count} words`);
  el.setAttribute("role", "img");
}

/* ---------------- Word Count Cache ---------------- */

class WordCountCache {
  private plugin: WordCountIndicatorPlugin;
  private cache = new Map<string, { count: number; mtime: number }>();

  constructor(plugin: WordCountIndicatorPlugin) {
    this.plugin = plugin;

    // Invalidate modified files
    this.plugin.registerEvent(
      this.plugin.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.invalidate(file.path);
        }
      })
    );

    this.plugin.registerEvent(
      this.plugin.app.vault.on("delete", (file) => {
        if (file instanceof TFile) {
          this.cache.delete(file.path);
        }
      })
    );
  }

  invalidate(path: string) {
    this.cache.delete(path);
  }

  async getCount(file: TFile): Promise<number> {
    const stat = file.stat;
    const cached = this.cache.get(file.path);
    if (cached && cached.mtime === stat.mtime) {
      return cached.count;
    }
    const text = await this.plugin.app.vault.cachedRead(file);
    const count = countWords(text);
    this.cache.set(file.path, { count, mtime: stat.mtime });
    return count;
  }
}

/* ---------------- Markdown (Reading) View ---------------- */

function enhanceReadingView(
  plugin: WordCountIndicatorPlugin,
  container: HTMLElement,
  ctx: MarkdownPostProcessorContext
) {
  const anchors =
    container.querySelectorAll<HTMLAnchorElement>("a.internal-link");
  const seen = new Set<string>();

  anchors.forEach((a) => {
    const raw =
      a.getAttribute("data-href") ||
      a.getAttribute("href") ||
      a.innerText ||
      "";
    if (!raw) return;

    const link = stripSectionAndAlias(raw);
    const key = `${link}@@${ctx.sourcePath}`;
    if (seen.has(key)) return;
    seen.add(key);

    // Insert indicator placeholder right after the link
    const indicator = document.createElement("span");
    indicator.className = "wci wci--loading";
    a.insertAdjacentElement("afterend", indicator);

    const file = plugin.app.metadataCache.getFirstLinkpathDest(
      link,
      ctx.sourcePath
    );
    if (!file) {
      indicator.classList.remove("wci--loading");
      indicator.classList.add("wci--missing");
      indicator.setAttribute("title", "Unresolved link");
      return;
    }

    // Fetch & render
    plugin.wordCache
      .getCount(file)
      .then((count) => renderIndicator(indicator, count, plugin.settings))
      .catch(() => {
        indicator.classList.remove("wci--loading");
        indicator.classList.add("wci--error");
        indicator.setAttribute("title", "Error reading linked note");
      });
  });
}

/* ---------------- Live Preview (Editor) ---------------- */

class WCIWidget extends WidgetType {
  private plugin: WordCountIndicatorPlugin;
  private sourcePath: string;
  private link: string;

  constructor(
    plugin: WordCountIndicatorPlugin,
    sourcePath: string,
    link: string
  ) {
    super();
    this.plugin = plugin;
    this.sourcePath = sourcePath;
    this.link = link;
  }

  eq(other: WCIWidget) {
    // Reuse widget if same link + same scale-relevant settings
    return (
      this.link === other.link &&
      this.plugin.settings.fullWordTarget ===
        other.plugin.settings.fullWordTarget &&
      this.plugin.settings.useLogScale === other.plugin.settings.useLogScale &&
      this.plugin.settings.showTooltip === other.plugin.settings.showTooltip
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement("span");
    span.className = "wci wci--loading";

    const clean = stripSectionAndAlias(this.link);
    const file = this.plugin.app.metadataCache.getFirstLinkpathDest(
      clean,
      this.sourcePath
    );
    if (!file) {
      span.classList.remove("wci--loading");
      span.classList.add("wci--missing");
      span.setAttribute("title", "Unresolved link");
      return span;
    }

    this.plugin.wordCache
      .getCount(file)
      .then((count) => renderIndicator(span, count, this.plugin.settings))
      .catch(() => {
        span.classList.remove("wci--loading");
        span.classList.add("wci--error");
        span.setAttribute("title", "Error reading linked note");
      });

    return span;
  }
}

function editorInlineExtension(plugin: WordCountIndicatorPlugin) {
  return ViewPlugin.fromClass(
    class {
      decorations: any;

      constructor(private view: EditorView) {
        this.decorations = this.buildDecorations();
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations();
        }
        // Also refresh when metadata cache says this file changed (positions/links).
        // Obsidian emits cache resolved events; piggyback by cheap timer if needed.
      }

      destroy() {}

      buildDecorations() {
        const builder = new RangeSetBuilder<Decoration>();
        const mdView = plugin.app.workspace.getActiveViewOfType(MarkdownView);
        const file = mdView?.file;
        if (!file) return builder.finish();

        // Pull link tokens from metadata cache
        const cache = plugin.app.metadataCache.getFileCache(file);
        const links = cache?.links || [];
        if (!links.length) return Decoration.none;

        for (const l of links) {
          // Many Obsidian versions include .original for the raw text; guard in case it's missing
          const raw = (l as any).original || l.link || "";
          if (!raw) continue;
          const clean = stripSectionAndAlias(raw);
          const from = l.position.end.offset; // Place after link

          const deco = Decoration.widget({
            widget: new WCIWidget(plugin, file.path, clean),
            side: 1,
          });
          builder.add(from, from, deco);
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}

/* ---------------- Settings Tab ---------------- */

class WCISettingsTab extends PluginSettingTab {
  plugin: WordCountIndicatorPlugin;

  constructor(app: App, plugin: WordCountIndicatorPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h3", { text: "Inline Word Count Indicator" });

    new Setting(containerEl)
      .setName("Full word target")
      .setDesc(
        "Words that correspond to a fully filled circle (linear or log-scaled)."
      )
      .addText((t) =>
        t
          .setPlaceholder("1000")
          .setValue(String(this.plugin.settings.fullWordTarget))
          .onChange(async (val) => {
            const n = parseInt(val, 10);
            if (!Number.isNaN(n) && n > 0) {
              this.plugin.settings.fullWordTarget = n;
              await this.plugin.saveSettings();
              this.plugin.refreshActiveEditors();
            }
          })
      );

    new Setting(containerEl)
      .setName("Use logarithmic scale")
      .setDesc("Prevents huge notes from instantly saturating the circle.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.useLogScale).onChange(async (v) => {
          this.plugin.settings.useLogScale = v;
          await this.plugin.saveSettings();
          this.plugin.refreshActiveEditors();
        })
      );

    new Setting(containerEl)
      .setName("Show tooltip")
      .setDesc("Show exact word count on hover.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showTooltip).onChange(async (v) => {
          this.plugin.settings.showTooltip = v;
          await this.plugin.saveSettings();
          this.plugin.refreshActiveEditors();
        })
      );
  }
}

/* ---------------- Plugin ---------------- */

export default class WordCountIndicatorPlugin extends Plugin {
  settings: WordCountIndicatorSettings;
  wordCache!: WordCountCache;

  async onload() {
    await this.loadSettings();
    this.wordCache = new WordCountCache(this);

    // Reading view: inject next to <a.internal-link>
    this.registerMarkdownPostProcessor((el, ctx) =>
      enhanceReadingView(this, el, ctx)
    );

    // Live Preview: CodeMirror decoration next to wikilinks
    this.registerEditorExtension(editorInlineExtension(this));

    // Add settings
    this.addSettingTab(new WCISettingsTab(this.app, this));

    // Force refresh when the active file changes (ensures we only decorate the open file).
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.refreshActiveEditors();
      })
    );
  }

  refreshActiveEditors() {
    // Nudge editor to rebuild decorations (cheap). Editing/scrolling also triggers it.
    const md = this.app.workspace.getActiveViewOfType(MarkdownView);
    const cm = (md?.editor as any)?.cm as EditorView | undefined;
    if (cm) {
      // Schedule a trivial measure to provoke a refresh without DOM reads/writes
      cm.requestMeasure?.({ read: () => null });
    }
  }

  onunload() {}

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
````

## File: manifest.json
````json
{
  "id": "inline-wordcount-indicator",
  "name": "Inline Word Count Indicator",
  "version": "0.1.0",
  "minAppVersion": "1.4.0",
  "description": "Shows a progressively filled sphere next to [[links]] indicating the linked note's word count, with tooltip.",
  "author": "You",
  "authorUrl": "https://example.com",
  "isDesktopOnly": false,
  "main": "main.js"
}
````

## File: obsidian-plugin-plan.md
````markdown
Below is a minimal but production-ready Obsidian plugin that:

- Adds a **filled-circle indicator** next to each internal link (`[[Note]]`) in **Reading** and **Live Preview** modes.
- Fill amount is proportional to the **word count** of the linked note (configurable scale).
- Shows a **tooltip** with exact word count on hover.
- Only processes links **in the currently open file** (fast and safe).
- Caches counts and updates automatically when files change.

You can drop these files into a plugin folder and build with `esbuild` (instructions at the end).

---

### `manifest.json`

```json
{
  "id": "inline-wordcount-indicator",
  "name": "Inline Word Count Indicator",
  "version": "0.1.0",
  "minAppVersion": "1.4.0",
  "description": "Shows a progressively filled sphere next to [[links]] indicating the linked note's word count, with tooltip.",
  "author": "You",
  "authorUrl": "https://example.com",
  "isDesktopOnly": false,
  "main": "main.js"
}
```

---

### `styles.css`

```css
/* Inline Word Count Indicator - minimal, theme-friendly */
.wci {
  display: inline-block;
  width: 0.9em;
  height: 0.9em;
  margin-left: 0.25em;
  vertical-align: text-bottom;
  border-radius: 50%;
  border: 1px solid currentColor;
  /* Use CSS custom property for fill angle */
  background: conic-gradient(
    currentColor var(--wci-angle, 0deg),
    transparent 0
  );
  opacity: 0.8;
}

.wci--loading {
  /* A subtle spinner-like hatch while loading */
  background: repeating-conic-gradient(
    currentColor 0deg 12deg,
    transparent 12deg 24deg
  );
  opacity: 0.4;
}

.wci--missing {
  /* Unresolved link = ring only */
  background: radial-gradient(
    circle at 50% 50%,
    transparent 55%,
    currentColor 56% 57%,
    transparent 58%
  );
  opacity: 0.5;
}

.wci--error {
  background: transparent;
  outline: 1px dashed currentColor;
  opacity: 0.5;
}

/* Make it feel consistent in both views */
.markdown-reading-view .wci,
.markdown-source-view .wci {
  cursor: default;
}
```

---

### `main.ts`

```ts
import {
  App,
  MarkdownPostProcessorContext,
  MarkdownView,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
} from "obsidian";

import { RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
} from "@codemirror/view";

/* ---------------- Settings ---------------- */

interface WordCountIndicatorSettings {
  /** Words considered a “full” circle. */
  fullWordTarget: number; // default 1000

  /** Use log scale to avoid saturating on long notes. */
  useLogScale: boolean; // default true

  /** Show browser tooltip with exact word count. */
  showTooltip: boolean; // default true
}

const DEFAULT_SETTINGS: WordCountIndicatorSettings = {
  fullWordTarget: 1000,
  useLogScale: true,
  showTooltip: true,
};

/* ---------------- Utilities ---------------- */

function stripSectionAndAlias(link: string): string {
  // [[path#heading|alias]] -> "path"
  const pipe = link.indexOf("|");
  if (pipe !== -1) link = link.slice(0, pipe);
  const hash = link.indexOf("#");
  if (hash !== -1) link = link.slice(0, hash);
  return link.trim();
}

function countWords(text: string): number {
  // Simple, fast tokenizer. Adjust if you want to ignore code blocks, YAML, etc.
  const m = text.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9_’'-]+/g);
  return m ? m.length : 0;
}

function pctFromCount(count: number, full: number, useLog: boolean): number {
  if (count <= 0) return 0;
  if (!useLog) return Math.min(1, count / Math.max(1, full));
  // Log10 scale: log(count+1)/log(full+1)
  const denom = Math.log10(Math.max(2, full) + 1);
  const numer = Math.log10(count + 1);
  return Math.max(0, Math.min(1, numer / denom));
}

function renderIndicator(
  el: HTMLElement,
  count: number,
  settings: WordCountIndicatorSettings
) {
  const pct = pctFromCount(
    count,
    settings.fullWordTarget,
    settings.useLogScale
  );
  const angle = Math.round(pct * 360);
  el.style.setProperty("--wci-angle", `${angle}deg`);
  el.classList.remove("wci--loading");
  if (settings.showTooltip) el.setAttribute("title", `${count} words`);
  el.setAttribute("aria-label", `${count} words`);
  el.setAttribute("role", "img");
}

/* ---------------- Word Count Cache ---------------- */

class WordCountCache {
  private plugin: WordCountIndicatorPlugin;
  private cache = new Map<string, { count: number; mtime: number }>();

  constructor(plugin: WordCountIndicatorPlugin) {
    this.plugin = plugin;

    // Invalidate modified files
    this.plugin.registerEvent(
      this.plugin.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.invalidate(file.path);
        }
      })
    );

    this.plugin.registerEvent(
      this.plugin.app.vault.on("delete", (file) => {
        if (file instanceof TFile) {
          this.cache.delete(file.path);
        }
      })
    );
  }

  invalidate(path: string) {
    this.cache.delete(path);
  }

  async getCount(file: TFile): Promise<number> {
    const stat = file.stat;
    const cached = this.cache.get(file.path);
    if (cached && cached.mtime === stat.mtime) {
      return cached.count;
    }
    const text = await this.plugin.app.vault.cachedRead(file);
    const count = countWords(text);
    this.cache.set(file.path, { count, mtime: stat.mtime });
    return count;
  }
}

/* ---------------- Markdown (Reading) View ---------------- */

function enhanceReadingView(
  plugin: WordCountIndicatorPlugin,
  container: HTMLElement,
  ctx: MarkdownPostProcessorContext
) {
  const anchors =
    container.querySelectorAll<HTMLAnchorElement>("a.internal-link");
  const seen = new Set<string>();

  anchors.forEach((a) => {
    const raw =
      a.getAttribute("data-href") ||
      a.getAttribute("href") ||
      a.innerText ||
      "";
    if (!raw) return;

    const link = stripSectionAndAlias(raw);
    const key = `${link}@@${ctx.sourcePath}`;
    if (seen.has(key)) return;
    seen.add(key);

    // Insert indicator placeholder right after the link
    const indicator = document.createElement("span");
    indicator.className = "wci wci--loading";
    a.insertAdjacentElement("afterend", indicator);

    const file = plugin.app.metadataCache.getFirstLinkpathDest(
      link,
      ctx.sourcePath
    );
    if (!file) {
      indicator.classList.remove("wci--loading");
      indicator.classList.add("wci--missing");
      indicator.setAttribute("title", "Unresolved link");
      return;
    }

    // Fetch & render
    plugin.wordCache
      .getCount(file)
      .then((count) => renderIndicator(indicator, count, plugin.settings))
      .catch(() => {
        indicator.classList.remove("wci--loading");
        indicator.classList.add("wci--error");
        indicator.setAttribute("title", "Error reading linked note");
      });
  });
}

/* ---------------- Live Preview (Editor) ---------------- */

class WCIWidget extends WidgetType {
  private plugin: WordCountIndicatorPlugin;
  private sourcePath: string;
  private link: string;

  constructor(
    plugin: WordCountIndicatorPlugin,
    sourcePath: string,
    link: string
  ) {
    super();
    this.plugin = plugin;
    this.sourcePath = sourcePath;
    this.link = link;
  }

  eq(other: WCIWidget) {
    // Reuse widget if same link + same scale-relevant settings
    return (
      this.link === other.link &&
      this.plugin.settings.fullWordTarget ===
        other.plugin.settings.fullWordTarget &&
      this.plugin.settings.useLogScale === other.plugin.settings.useLogScale &&
      this.plugin.settings.showTooltip === other.plugin.settings.showTooltip
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement("span");
    span.className = "wci wci--loading";

    const clean = stripSectionAndAlias(this.link);
    const file = this.plugin.app.metadataCache.getFirstLinkpathDest(
      clean,
      this.sourcePath
    );
    if (!file) {
      span.classList.remove("wci--loading");
      span.classList.add("wci--missing");
      span.setAttribute("title", "Unresolved link");
      return span;
    }

    this.plugin.wordCache
      .getCount(file)
      .then((count) => renderIndicator(span, count, this.plugin.settings))
      .catch(() => {
        span.classList.remove("wci--loading");
        span.classList.add("wci--error");
        span.setAttribute("title", "Error reading linked note");
      });

    return span;
  }
}

function editorInlineExtension(plugin: WordCountIndicatorPlugin) {
  return ViewPlugin.fromClass(
    class {
      decorations: any;

      constructor(private view: EditorView) {
        this.decorations = this.buildDecorations();
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.buildDecorations();
        }
        // Also refresh when metadata cache says this file changed (positions/links).
        // Obsidian emits cache resolved events; piggyback by cheap timer if needed.
      }

      destroy() {}

      buildDecorations() {
        const builder = new RangeSetBuilder<Decoration>();
        const mdView = plugin.app.workspace.getActiveViewOfType(MarkdownView);
        const file = mdView?.file;
        if (!mdView || !file) return Decoration.none;

        const cache = plugin.app.metadataCache.getFileCache(file);
        const links = cache?.links ?? [];
        if (!links.length) return Decoration.none;

        const doc = this.view.state.doc;

        // Only decorate [[wikilinks]] (ignore external/markdown links)
        for (const l of links) {
          // Many Obsidian versions include .original for the raw text; guard in case it's missing
          if ((l as any).original && !(l as any).original.startsWith("[["))
            continue;

          const end = l.position?.end;
          const linkTarget = l.link; // already sans alias
          if (!end || !linkTarget) continue;

          // Convert line/col to absolute offset
          const line = doc.line(end.line + 1);
          const offset = line.from + end.col;

          const deco = Decoration.widget({
            widget: new WCIWidget(plugin, file.path, linkTarget),
            side: 1,
          }).range(offset);

          builder.add(offset, offset, deco);
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );
}

/* ---------------- Settings Tab (optional) ---------------- */

class WCISettingsTab extends PluginSettingTab {
  plugin: WordCountIndicatorPlugin;

  constructor(app: App, plugin: WordCountIndicatorPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h3", { text: "Inline Word Count Indicator" });

    new Setting(containerEl)
      .setName("Full word target")
      .setDesc(
        "Words that correspond to a fully filled circle (linear or log-scaled)."
      )
      .addText((t) =>
        t
          .setPlaceholder("1000")
          .setValue(String(this.plugin.settings.fullWordTarget))
          .onChange(async (val) => {
            const n = parseInt(val, 10);
            if (!Number.isNaN(n) && n > 0) {
              this.plugin.settings.fullWordTarget = n;
              await this.plugin.saveSettings();
              this.plugin.refreshActiveEditors();
            }
          })
      );

    new Setting(containerEl)
      .setName("Use logarithmic scale")
      .setDesc("Prevents huge notes from instantly saturating the circle.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.useLogScale).onChange(async (v) => {
          this.plugin.settings.useLogScale = v;
          await this.plugin.saveSettings();
          this.plugin.refreshActiveEditors();
        })
      );

    new Setting(containerEl)
      .setName("Show tooltip")
      .setDesc("Show exact word count on hover.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.showTooltip).onChange(async (v) => {
          this.plugin.settings.showTooltip = v;
          await this.plugin.saveSettings();
          this.plugin.refreshActiveEditors();
        })
      );
  }
}

/* ---------------- Plugin ---------------- */

export default class WordCountIndicatorPlugin extends Plugin {
  settings: WordCountIndicatorSettings;
  wordCache!: WordCountCache;

  async onload() {
    await this.loadSettings();
    this.wordCache = new WordCountCache(this);

    // Reading view: inject next to <a.internal-link>
    this.registerMarkdownPostProcessor((el, ctx) =>
      enhanceReadingView(this, el, ctx)
    );

    // Live Preview: CodeMirror decoration next to wikilinks
    this.registerEditorExtension(editorInlineExtension(this));

    // Add settings
    this.addSettingTab(new WCISettingsTab(this.app, this));

    // Force refresh when the active file changes (ensures we only decorate the open file).
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.refreshActiveEditors();
      })
    );
  }

  refreshActiveEditors() {
    // Nudge editor to rebuild decorations (cheap). Editing/scrolling also triggers it.
    const md = this.app.workspace.getActiveViewOfType(MarkdownView);
    const cm = (md?.editor as any)?.cm as EditorView | undefined;
    if (cm) {
      // A no-op transaction that still triggers a re-measure pass
      cm.requestMeasure?.(() => {});
    }
  }

  onunload() {}

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}
```

---

### `package.json`

```json
{
  "name": "inline-wordcount-indicator",
  "version": "0.1.0",
  "private": true,
  "license": "MIT",
  "scripts": {
    "build": "esbuild main.ts --bundle --outfile=main.js --format=cjs --platform=browser --external:obsidian --target=es2018 --sourcemap",
    "dev": "esbuild main.ts --bundle --outfile=main.js --format=cjs --platform=browser --external:obsidian --target=es2018 --sourcemap --watch",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "@codemirror/state": "^6.4.1",
    "@codemirror/view": "^6.24.0",
    "esbuild": "^0.21.5",
    "obsidian": "^1.7.0",
    "typescript": "^5.5.4"
  }
}
```

---

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "types": ["obsidian"],
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["main.ts"]
}
```

---

## Build & Install

1. Create a folder in your vault:
   `.obsidian/plugins/inline-wordcount-indicator/`

2. Put the five files above into that folder:

   - `manifest.json`
   - `styles.css`
   - `main.ts`
   - `package.json`
   - `tsconfig.json`

3. From that folder, install deps and build:

   ```bash
   pnpm i
   pnpm build
   ```

   This outputs `main.js` alongside `manifest.json` and `styles.css`.

4. In Obsidian → **Settings → Community plugins**, enable **Inline Word Count Indicator**.

---

## Notes & Extensions

- **Performance:** The plugin caches counts per file (`mtime`-aware). Reading view and live preview both render asynchronously; indicators may show a short “hatch” loading state first.
- **Updates:** When a linked note changes, the indicator updates next time the editor re-measures (typing, scrolling, or switching files). You can force-refresh via the plugin settings toggle as well.
- **Scaling:** The default is **log scale** against a **full = 1000 words** target. Tweak in settings to your taste.
- **Future hooks (easy to add):**

  - Color-code by thresholds (e.g., under 100 words = red-ish ring).
  - Add **reading time** in tooltip (`≈ X min`).
  - Show a “stub” ring style for notes below a minimum word count.

If you want me to add any of those right now (e.g., color thresholds or reading time), say the word and I’ll drop the deltas.
````

## File: package.json
````json
{
  "name": "inline-wordcount-indicator",
  "version": "0.1.0",
  "private": true,
  "license": "MIT",
  "scripts": {
    "build": "esbuild main.ts --bundle --outfile=main.js --format=cjs --platform=browser --external:obsidian --external:@codemirror/* --target=es2018 --sourcemap",
    "dev": "esbuild main.ts --bundle --outfile=main.js --format=cjs --platform=browser --external:obsidian --external:@codemirror/* --target=es2018 --sourcemap --watch",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "esbuild": "^0.21.5",
    "obsidian": "^1.7.0",
    "typescript": "^5.5.4"
  }
}
````

## File: styles.css
````css
/* Inline Word Count Indicator - minimal, theme-friendly */
.wci {
  display: inline-block;
  width: 0.9em;
  height: 0.9em;
  margin-left: 0.25em;
  vertical-align: text-bottom;
  border-radius: 50%;
  border: 1px solid currentColor;
  /* Use CSS custom property for fill angle */
  background: conic-gradient(
    currentColor var(--wci-angle, 0deg),
    transparent 0
  );
  opacity: 0.8;
}

.wci--loading {
  /* A subtle spinner-like hatch while loading */
  background: repeating-conic-gradient(
    currentColor 0deg 12deg,
    transparent 12deg 24deg
  );
  opacity: 0.4;
}

.wci--missing {
  /* Unresolved link = ring only */
  background: radial-gradient(
    circle at 50% 50%,
    transparent 55%,
    currentColor 56% 57%,
    transparent 58%
  );
  opacity: 0.5;
}

.wci--error {
  background: transparent;
  outline: 1px dashed currentColor;
  opacity: 0.5;
}

/* Make it feel consistent in both views */
.markdown-reading-view .wci,
.markdown-source-view .wci {
  cursor: default;
}
````

## File: tsconfig.json
````json
{
  "compilerOptions": {
    "baseUrl": ".",
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "types": ["obsidian"],
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["main.ts"]
}
````
