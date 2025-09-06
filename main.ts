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
        const mdView = plugin.app.workspace.getActiveViewOfType(MarkdownView);
        const file = mdView?.file;
        if (!mdView || !file) return Decoration.none;

        // Pull link tokens from metadata cache
        const cache = plugin.app.metadataCache.getFileCache(file);
        const links = cache?.links ?? [];
        if (!links.length) return Decoration.none;

        const doc = this.view.state.doc;
        const ranges: any[] = [];

        for (const l of links) {
          // Prefer the raw '[[...]]' text when present; otherwise fall back to parsed target
          const raw = (l as any).original ?? l.link ?? "";
          if (!raw || (typeof raw === "string" && !raw.startsWith("[["))) continue;
          const end = (l as any).position?.end;
          const target = (l as any).link as string | undefined;
          if (!end || !target) continue;

          // Convert {line, col} to absolute offset within the current document
          const lineInfo = doc.line(end.line + 1); // CM6 lines are 1-based
          const offset = Math.min(lineInfo.to, lineInfo.from + end.col);

          const deco = Decoration.widget({
            widget: new WCIWidget(plugin, file.path, stripSectionAndAlias(target)),
            side: 1,
          });
          ranges.push(deco.range(offset, offset));
        }

        return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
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
