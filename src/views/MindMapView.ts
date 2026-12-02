import { FileView, Menu, Notice, normalizePath, TFile, WorkspaceLeaf } from "obsidian";
import type MindMapStudioPlugin from "../main";
import { parseOpmlOrMmToSheet } from "../parsers/opml";
import { parseXMindBuffer } from "../parsers/xmind";
import { transformSheet } from "../pipeline/transform";
import { stripInlineMarkdown } from "../utils/inlineMarkdown";
import {
  exportSheetToMarkdown,
  sanitizeMarkdownFilename,
} from "../utils/markdownExporter";
import {
  captureSheetReadingState,
  restoreSheetReadingState,
} from "../utils/readingState";
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MindNode,
  MindSheet,
  NodeSpacing,
  ViewMode,
} from "../types";
import { CanvasRenderer } from "./CanvasRenderer";
import { renderControlsBar } from "./ControlsBar";
import { openMindNodeLink } from "./linkOpener";
import { OutlineRenderer } from "./OutlineRenderer";

export const VIEW_TYPE_XMIND = "mindmap-lens-xmind";

/**
 * 外部导图文件离线阅读视图（支持 .xmind、.opml、.mm，复用筛选/样式控制面板与懒加载画布）
 */
export class XMindFileView extends FileView {
  private readonly plugin: MindMapStudioPlugin;

  private rawSheets: MindSheet[] = [];
  private displaySheet: MindSheet | null = null;
  private currentSheetIdx = 0;
  private viewMode: ViewMode = "mindmap";
  private thumbnailUrl: string | null = null;

  private layoutDirection: LayoutDirection;
  private lineStyle: LineStyle;
  private nodeSpacing: NodeSpacing;
  private colorTheme: ColorTheme;
  private filterQuery = "";
  private hideNotes = false;
  private maxDepth: number | null = null;
  private focusNodeId: string | null = null;
  private showControls = false;

  private readonly expandedIds = new Set<string>();
  private selectedNodeId: string | null = null;
  private readonly nodeMap = new Map<string, MindNode>();

  private searchQuery = "";
  private searchMatches: string[] = [];
  private searchMatchIdx = -1;

  private bodyEl: HTMLElement | null = null;
  private controlsEl: HTMLElement | null = null;
  private focusBannerEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private searchCountEl: HTMLElement | null = null;
  private modeButtons: Record<string, HTMLButtonElement> = {};

  private readonly canvasRenderer = new CanvasRenderer();
  private readonly outlineRenderer = new OutlineRenderer();
  private loadedFilePath: string | null = null;
  private readingStateTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(leaf: WorkspaceLeaf, plugin: MindMapStudioPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.layoutDirection = plugin.settings.layoutDirection;
    this.lineStyle = plugin.settings.lineStyle;
    this.nodeSpacing = plugin.settings.nodeSpacing;
    this.colorTheme = plugin.settings.colorTheme;
    this.onKeyDownBound = this.handleKeyDown.bind(this);
  }

  getViewType(): string {
    return VIEW_TYPE_XMIND;
  }

  getIcon(): string {
    return "brain";
  }

  getDisplayText(): string {
    if (!this.file) return "MindMap Lens";
    const ext = this.file.extension.toUpperCase();
    return `${ext}: ${this.file.basename}`;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mms-viewer-root");
    document.addEventListener("keydown", this.onKeyDownBound);
  }

  async onClose(): Promise<void> {
    this.flushReadingState();
    document.removeEventListener("keydown", this.onKeyDownBound);
    this.canvasRenderer.destroy();
    this.revokeThumbnail();
    this.contentEl.empty();
  }

  private revokeThumbnail(): void {
    if (this.thumbnailUrl) {
      URL.revokeObjectURL(this.thumbnailUrl);
      this.thumbnailUrl = null;
    }
  }

  async onLoadFile(file: TFile): Promise<void> {
    this.flushReadingState();
    this.loadedFilePath = file.path;
    this.revokeThumbnail();
    this.contentEl.empty();
    this.rawSheets = [];
    this.displaySheet = null;
    this.currentSheetIdx = 0;
    this.searchQuery = "";
    this.searchMatches = [];
    this.searchMatchIdx = -1;
    this.selectedNodeId = null;
    this.focusNodeId = null;
    this.filterQuery = "";
    this.maxDepth = null;
    this.canvasRenderer.resetViewport();

    const loadingEl = this.contentEl.createDiv({ cls: "mms-status-box" });
    loadingEl.createDiv({
      cls: "mms-status-title",
      text: `正在本地解析 ${file.extension.toUpperCase()} 导图...`,
    });
    loadingEl.createDiv({ cls: "mms-status-desc", text: file.path });

    try {
      const ext = file.extension.toLowerCase();
      if (ext === "opml" || ext === "mm") {
        const xmlText = await this.app.vault.cachedRead(file);
        const sheet = parseOpmlOrMmToSheet(xmlText, file.basename, ext);
        this.rawSheets = [sheet];
        if (this.viewMode === "thumbnail") this.viewMode = "mindmap";
      } else {
        const buffer = await this.app.vault.readBinary(file);
        const parsed = await parseXMindBuffer(buffer);
        this.rawSheets = parsed.sheets;

        if (parsed.thumbnailBytes) {
          const copy = new Uint8Array(parsed.thumbnailBytes.byteLength);
          copy.set(parsed.thumbnailBytes);
          const blob = new Blob([copy], { type: parsed.thumbnailMimeType });
          this.thumbnailUrl = URL.createObjectURL(blob);
        } else if (this.viewMode === "thumbnail") {
          this.viewMode = "mindmap";
        }
      }

      const savedFileState = this.plugin.getFileReadingState(file.path);
      const savedSheetIdx = savedFileState?.sheetIdx;
      const initialSheetIdx =
        typeof savedSheetIdx === "number" &&
        savedSheetIdx >= 0 &&
        savedSheetIdx < this.rawSheets.length
          ? savedSheetIdx
          : 0;

      this.initSheetState(initialSheetIdx);
      const restored = this.restoreCurrentSheetReadingState();
      this.buildShell();
      this.applyTransformAndRender(!restored);
    } catch (err) {
      this.contentEl.empty();
      const errBox = this.contentEl.createDiv({
        cls: "mms-status-box mms-error",
      });
      errBox.createDiv({
        cls: "mms-status-title",
        text: "导图本地解析失败",
      });
      errBox.createDiv({
        cls: "mms-status-desc",
        text: err instanceof Error ? err.message : String(err),
      });
      const openExtBtn = errBox.createEl("button", {
        cls: "mms-btn mms-btn-primary",
        text: "用系统默认程序打开",
      });
      openExtBtn.addEventListener("click", () => this.openExternal());
    }
  }

  private initSheetState(sheetIdx: number): void {
    this.currentSheetIdx = sheetIdx;
    this.focusNodeId = null;
    this.expandedIds.clear();
    this.nodeMap.clear();
    this.selectedNodeId = null;
  }

  private getReadingKeyMode(): "id" | "path" {
    return this.file?.extension.toLowerCase() === "xmind" ? "id" : "path";
  }

  private restoreCurrentSheetReadingState(): boolean {
    const filePath = this.loadedFilePath;
    const rawSheet = this.rawSheets[this.currentSheetIdx];
    if (!filePath || !rawSheet || !rawSheet.rootTopic) {
      this.canvasRenderer.resetViewport();
      return false;
    }
    const saved = this.plugin.getFileReadingState(filePath)?.sheets[rawSheet.id];
    if (!saved) {
      this.canvasRenderer.resetViewport();
      return false;
    }

    const restored = restoreSheetReadingState(rawSheet.rootTopic, saved);
    if (restored.fallbackToDefault) {
      this.canvasRenderer.resetViewport();
      return false;
    }

    this.expandedIds.clear();
    restored.expandedIds.forEach((id) => this.expandedIds.add(id));
    this.selectedNodeId = restored.selectedNodeId;
    if (restored.viewport) {
      this.canvasRenderer.setViewportState(restored.viewport);
    } else {
      this.canvasRenderer.resetViewport();
    }
    return true;
  }

  private scheduleSaveReadingState(): void {
    if (this.readingStateTimer) clearTimeout(this.readingStateTimer);
    this.readingStateTimer = setTimeout(() => {
      this.readingStateTimer = null;
      this.persistReadingStateNow();
    }, 400);
  }

  private flushReadingState(): void {
    if (this.readingStateTimer) {
      clearTimeout(this.readingStateTimer);
      this.readingStateTimer = null;
    }
    this.persistReadingStateNow();
  }

  private persistReadingStateNow(): void {
    const filePath = this.loadedFilePath;
    const rawSheet = this.rawSheets[this.currentSheetIdx];
    if (!filePath || !rawSheet || !rawSheet.rootTopic) return;

    const rootTopic = rawSheet.rootTopic;
    const isTemporaryView = Boolean(this.filterQuery || this.focusNodeId);
    const sheetId = rawSheet.id;
    const sheetIdx = this.currentSheetIdx;
    const keyMode = this.getReadingKeyMode();
    const viewport = this.canvasRenderer.getViewportState();

    void this.plugin.updateFileReadingState(filePath, (prev) => {
      const sheets = { ...(prev?.sheets ?? {}) };
      if (!isTemporaryView) {
        sheets[sheetId] = captureSheetReadingState(
          rootTopic,
          this.expandedIds,
          this.selectedNodeId,
          keyMode,
          viewport
        );
      }
      return {
        sheetIdx,
        sheets,
        updatedAt: Date.now(),
      };
    });
  }

  private applyTransformAndRender(resetExpand: boolean): void {
    const rawSheet = this.rawSheets[this.currentSheetIdx];
    if (!rawSheet) return;

    this.displaySheet = transformSheet(rawSheet, {
      searchQuery: this.filterQuery,
      hideNotes: this.hideNotes,
      maxDepth: this.maxDepth,
      focusNodeId: this.focusNodeId,
    });

    this.nodeMap.clear();
    const root = this.displaySheet.rootTopic;
    if (root) {
      const configuredDepth = this.plugin.settings.defaultExpandDepth;
      const defaultExpandDepth =
        this.displaySheet.topicCount > 500
          ? Math.min(1, configuredDepth)
          : this.displaySheet.topicCount > 150
            ? Math.min(2, configuredDepth)
            : configuredDepth;

      const walk = (node: MindNode): void => {
        this.nodeMap.set(node.id, node);
        if (
          resetExpand &&
          node.depth < defaultExpandDepth &&
          node.children.length > 0
        ) {
          this.expandedIds.add(node.id);
        } else if (this.filterQuery && node.children.length > 0) {
          this.expandedIds.add(node.id);
        }
        for (const c of node.children) walk(c);
      };
      walk(root);

      if (!this.selectedNodeId || !this.nodeMap.has(this.selectedNodeId)) {
        this.selectedNodeId = root.id;
      }
    }

    this.updateFocusBanner();

    if (this.searchQuery) {
      this.runSearch(this.searchQuery, false);
    } else {
      this.renderBody();
    }
  }

  private updateFocusBanner(): void {
    if (!this.focusBannerEl) return;
    this.focusBannerEl.empty();
    if (!this.focusNodeId || !this.displaySheet?.rootTopic) {
      this.focusBannerEl.style.display = "none";
      return;
    }
    this.focusBannerEl.style.display = "flex";
    this.focusBannerEl.createSpan({
      text: `正在聚焦分支：${stripInlineMarkdown(this.displaySheet.rootTopic.title)}`,
    });
    const resetBtn = this.focusBannerEl.createEl("button", {
      cls: "mms-btn",
      text: "恢复整张画布",
    });
    resetBtn.addEventListener("click", () => {
      this.focusNodeId = null;
      this.applyTransformAndRender(true);
    });
  }

  private buildShell(): void {
    this.contentEl.empty();

    const toolbar = this.contentEl.createDiv({ cls: "mms-toolbar" });
    const leftGroup = toolbar.createDiv({ cls: "mms-toolbar-group" });
    const centerGroup = toolbar.createDiv({
      cls: "mms-toolbar-group mms-search-group",
    });
    const rightGroup = toolbar.createDiv({ cls: "mms-toolbar-group" });

    const sheet = this.rawSheets[this.currentSheetIdx];
    if (this.rawSheets.length > 1) {
      const select = leftGroup.createEl("select", { cls: "mms-select" });
      this.rawSheets.forEach((s, idx) => {
        const opt = select.createEl("option", {
          text: `${s.title} (${s.topicCount})`,
          value: String(idx),
        });
        if (idx === this.currentSheetIdx) opt.selected = true;
      });
      select.addEventListener("change", () => {
        this.flushReadingState();
        this.initSheetState(Number(select.value));
        const restored = this.restoreCurrentSheetReadingState();
        this.applyTransformAndRender(!restored);
        this.scheduleSaveReadingState();
      });
    } else if (sheet) {
      leftGroup.createSpan({
        cls: "mms-badge",
        text: `${sheet.title} · ${sheet.topicCount} 节点`,
      });
    }

    const modes: Array<{ id: ViewMode; label: string }> = [
      { id: "mindmap", label: "导图" },
      { id: "outline", label: "大纲" },
    ];
    if (this.thumbnailUrl) {
      modes.push({ id: "thumbnail", label: "缩略图" });
    }
    const modeWrap = leftGroup.createDiv({ cls: "mms-segmented" });
    this.modeButtons = {};
    for (const m of modes) {
      const btn = modeWrap.createEl("button", {
        cls: `mms-seg-btn ${this.viewMode === m.id ? "is-active" : ""}`,
        text: m.label,
      });
      btn.addEventListener("click", () => {
        this.viewMode = m.id;
        Object.entries(this.modeButtons).forEach(([k, el]) => {
          el.toggleClass("is-active", k === m.id);
        });
        this.renderBody();
      });
      this.modeButtons[m.id] = btn;
    }

    // 搜索框
    const searchInput = centerGroup.createEl("input", {
      cls: "mms-search-input",
      type: "text",
      placeholder: "搜索节点内容 (Ctrl+F)...",
    });
    searchInput.value = this.searchQuery;
    this.searchInputEl = searchInput;
    this.searchCountEl = centerGroup.createSpan({ cls: "mms-search-count" });

    const prevBtn = centerGroup.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "↑",
      title: "上一个匹配",
    });
    const nextBtn = centerGroup.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "↓",
      title: "下一个匹配",
    });
    const clearBtn = centerGroup.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "×",
      title: "清空搜索",
    });

    let searchTimer: ReturnType<typeof setTimeout> | null = null;
    searchInput.addEventListener("input", () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        this.runSearch(searchInput.value, true);
      }, 120);
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.stepSearch(e.shiftKey ? -1 : 1);
      }
    });
    prevBtn.addEventListener("click", () => this.stepSearch(-1));
    nextBtn.addEventListener("click", () => this.stepSearch(1));
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      this.runSearch("", false);
    });

    // 右侧操作按钮
    const expandStepBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "展开+1层",
      title: "将当前可见叶子节点再向下展开一层",
    });
    expandStepBtn.addEventListener("click", () => this.expandOneMoreLevel());

    const levelSelect = rightGroup.createEl("select", {
      cls: "mms-select",
      title: "展开到指定层级",
    });
    for (const opt of [
      { value: "", label: "层级..." },
      { value: "1", label: "展开1层" },
      { value: "2", label: "展开2层" },
      { value: "3", label: "展开3层" },
      { value: "all", label: "全部展开" },
    ]) {
      levelSelect.createEl("option", { value: opt.value, text: opt.label });
    }
    levelSelect.addEventListener("change", () => {
      if (!levelSelect.value) return;
      this.expandToLevel(
        levelSelect.value === "all" ? Infinity : Number(levelSelect.value)
      );
      levelSelect.value = "";
    });

    const collapseBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "收起",
      title: "仅保留根节点展开一层",
    });
    collapseBtn.addEventListener("click", () => this.collapseToRoot());

    const fitBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "适应屏幕",
      title: "重置缩放并居中导图 (Ctrl+0)",
    });
    fitBtn.addEventListener("click", () => {
      if (this.viewMode === "mindmap") {
        this.canvasRenderer.fitToScreen();
      }
    });

    const exportSvgBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "SVG",
      title: "导出当前可见导图为 SVG 文件",
    });
    exportSvgBtn.addEventListener("click", () => {
      if (this.viewMode !== "mindmap") {
        new Notice("请先切换到「导图」视图再导出");
        return;
      }
      this.canvasRenderer.exportSvg(this.file?.basename || "xmind");
    });

    const exportPngBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "PNG",
      title: "导出当前可见导图为高清 PNG 图片",
    });
    exportPngBtn.addEventListener("click", () => {
      if (this.viewMode !== "mindmap") {
        new Notice("请先切换到「导图」视图再导出");
        return;
      }
      void this.canvasRenderer.exportPng(this.file?.basename || "xmind");
    });

    const exportMdBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "转存MD",
      title: "将当前导图（或聚焦分支）单向转为 Markdown 笔记",
    });
    exportMdBtn.addEventListener("click", (e) => {
      const sheet = this.displaySheet;
      if (!sheet || !sheet.rootTopic) {
        new Notice("当前没有可转存的导图内容");
        return;
      }
      const menu = new Menu();
      menu.addItem((item) => {
        item
          .setTitle("转存为新 Markdown 笔记")
          .setIcon("file-plus")
          .onClick(() => {
            void this.exportAsMarkdownNote(sheet);
          });
      });
      menu.addItem((item) => {
        item
          .setTitle("复制为 Markdown")
          .setIcon("copy")
          .onClick(() => {
            void this.copyAsMarkdown(sheet);
          });
      });
      menu.showAtMouseEvent(e);
    });

    const toggleControlsBtn = rightGroup.createEl("button", {
      cls: `mms-btn ${this.showControls ? "mms-btn-primary" : ""}`,
      text: "筛选/样式",
    });
    toggleControlsBtn.addEventListener("click", () => {
      this.showControls = !this.showControls;
      toggleControlsBtn.toggleClass("mms-btn-primary", this.showControls);
      if (this.controlsEl) {
        this.controlsEl.style.display = this.showControls ? "flex" : "none";
      }
    });

    const extBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "外部打开",
      title: "使用系统默认程序打开",
    });
    extBtn.addEventListener("click", () => this.openExternal());

    // 可折叠控制面板
    this.controlsEl = this.contentEl.createDiv({ cls: "mms-controls-bar" });
    this.controlsEl.style.display = this.showControls ? "flex" : "none";
    this.refreshControlsPanel();

    // 局部聚焦提示条
    this.focusBannerEl = this.contentEl.createDiv({ cls: "mms-focus-banner" });
    this.focusBannerEl.style.display = "none";

    this.bodyEl = this.contentEl.createDiv({ cls: "mms-body" });
    this.updateSearchCounter();
  }

  applySettingsUpdate(): void {
    this.refreshControlsPanel();
    this.renderBody();
  }

  private refreshControlsPanel(): void {
    if (!this.controlsEl) return;
    renderControlsBar(
      this.controlsEl,
      {
        showMarkdownOptions: false,
        splitMode: this.plugin.settings.markdownSplitMode,
        layoutDirection: this.layoutDirection,
        lineStyle: this.lineStyle,
        nodeSpacing: this.nodeSpacing,
        customHGap: this.plugin.settings.customHGap,
        customVGap: this.plugin.settings.customVGap,
        colorTheme: this.colorTheme,
        maxDepth: this.maxDepth,
        filterQuery: this.filterQuery,
        onlyUncheckedTodo: false,
        mocAggregate: false,
        hideNotes: this.hideNotes,
      },
      {
        onLayoutDirectionChange: (dir) => {
          this.layoutDirection = dir;
          this.renderBody();
        },
        onLineStyleChange: (style) => {
          this.lineStyle = style;
          this.renderBody();
        },
        onNodeSpacingChange: (spacing) => {
          this.nodeSpacing = spacing;
          this.renderBody();
        },
        onColorThemeChange: (theme) => {
          this.colorTheme = theme;
          this.renderBody();
        },
        onMaxDepthChange: (depth) => {
          this.maxDepth = depth;
          this.applyTransformAndRender(false);
        },
        onFilterQueryChange: (q) => {
          this.filterQuery = q;
          this.applyTransformAndRender(false);
        },
        onHideNotesChange: (hide) => {
          this.hideNotes = hide;
          this.applyTransformAndRender(false);
        },
      }
    );
  }

  private async exportAsMarkdownNote(sheet: MindSheet): Promise<void> {
    const markdown = exportSheetToMarkdown(sheet, {
      includeNotes: !this.hideNotes,
    });
    if (!markdown) {
      new Notice("导出内容为空");
      return;
    }

    const baseName = sanitizeMarkdownFilename(this.file?.basename || sheet.title || "mindmap");
    const focusSuffix =
      this.focusNodeId && sheet.rootTopic
        ? ` - ${sanitizeMarkdownFilename(stripInlineMarkdown(sheet.rootTopic.title))}`
        : "";
    const stem = `${baseName}${focusSuffix}`;
    const folderPath = this.file?.parent?.path ?? "";

    let targetPath = normalizePath(
      folderPath ? `${folderPath}/${stem}.md` : `${stem}.md`
    );
    let idx = 1;
    while (this.app.vault.getAbstractFileByPath(targetPath)) {
      targetPath = normalizePath(
        folderPath ? `${folderPath}/${stem} (${idx}).md` : `${stem} (${idx}).md`
      );
      idx++;
    }

    try {
      const created = await this.app.vault.create(targetPath, markdown);
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(created);
      new Notice(`已转存 Markdown 笔记：${created.path}`);
    } catch (err) {
      new Notice(
        `转存 Markdown 失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async copyAsMarkdown(sheet: MindSheet): Promise<void> {
    const markdown = exportSheetToMarkdown(sheet, {
      includeNotes: !this.hideNotes,
    });
    if (!markdown) {
      new Notice("导出内容为空");
      return;
    }
    try {
      await navigator.clipboard.writeText(markdown);
      new Notice("已复制为 Markdown 格式");
    } catch {
      new Notice("无法写入剪贴板，请尝试使用「转存为新 Markdown 笔记」");
    }
  }

  private openExternal(): void {
    if (!this.file) return;
    const appWithExt = this.app as unknown as {
      openWithDefaultApp?: (path: string) => void;
    };
    if (typeof appWithExt.openWithDefaultApp === "function") {
      appWithExt.openWithDefaultApp(this.file.path);
    } else {
      new Notice("当前平台不支持直接调用系统默认程序打开");
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.contentEl.isShown()) return;
    const isActiveView =
      this.contentEl.contains(document.activeElement) ||
      this.app.workspace.getActiveViewOfType(XMindFileView) === this;
    if (!isActiveView) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && this.searchInputEl) {
      e.preventDefault();
      this.searchInputEl.focus();
      this.searchInputEl.select();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
      if (this.viewMode === "mindmap") {
        e.preventDefault();
        this.canvasRenderer.fitToScreen();
      }
    }
  }

  private runSearch(query: string, autoJump: boolean): void {
    this.searchQuery = query.trim();
    this.searchMatches = [];
    this.searchMatchIdx = -1;

    if (this.searchQuery) {
      const q = this.searchQuery.toLowerCase();
      for (const node of this.nodeMap.values()) {
        if (
          node.title.toLowerCase().includes(q) ||
          stripInlineMarkdown(node.title).toLowerCase().includes(q) ||
          (node.notes && node.notes.toLowerCase().includes(q)) ||
          (node.labels && node.labels.some((lb) => lb.toLowerCase().includes(q)))
        ) {
          this.searchMatches.push(node.id);
        }
      }
      if (this.searchMatches.length > 0 && autoJump) {
        this.searchMatchIdx = 0;
        this.focusNode(this.searchMatches[0]);
        this.updateSearchCounter();
        return;
      }
    }
    this.updateSearchCounter();
    this.renderBody();
  }

  private stepSearch(delta: number): void {
    if (this.searchMatches.length === 0) return;
    this.searchMatchIdx =
      (this.searchMatchIdx + delta + this.searchMatches.length) %
      this.searchMatches.length;
    this.focusNode(this.searchMatches[this.searchMatchIdx]);
    this.updateSearchCounter();
  }

  private updateSearchCounter(): void {
    if (!this.searchCountEl) return;
    if (!this.searchQuery) {
      this.searchCountEl.setText("");
      return;
    }
    if (this.searchMatches.length === 0) {
      this.searchCountEl.setText("0/0");
    } else {
      this.searchCountEl.setText(
        `${this.searchMatchIdx + 1}/${this.searchMatches.length}`
      );
    }
  }

  private focusNode(nodeId: string): void {
    let curr = this.nodeMap.get(nodeId);
    while (curr && curr.parentId) {
      this.expandedIds.add(curr.parentId);
      curr = this.nodeMap.get(curr.parentId);
    }
    this.selectedNodeId = nodeId;
    this.renderBody(nodeId);
  }

  private expandOneMoreLevel(): void {
    const root = this.displaySheet?.rootTopic;
    if (!root) return;

    const toExpand: string[] = [];
    const walk = (node: MindNode): void => {
      if (node.children.length === 0) return;
      if (!this.expandedIds.has(node.id)) {
        toExpand.push(node.id);
        return;
      }
      for (const c of node.children) walk(c);
    };
    walk(root);

    if (toExpand.length === 0) {
      new Notice("所有节点已全部展开");
      return;
    }
    if (toExpand.length > 800) {
      new Notice(
        `即将展开 ${toExpand.length} 个分支，若较卡顿可点击“收起”或使用搜索定位`
      );
    }
    toExpand.forEach((id) => this.expandedIds.add(id));
    this.scheduleSaveReadingState();
    this.renderBody();
  }

  private expandToLevel(maxLevel: number): void {
    const sheet = this.displaySheet;
    if (!sheet || !sheet.rootTopic) return;
    if (maxLevel === Infinity && sheet.topicCount > 2000) {
      new Notice(
        `当前导图共 ${sheet.topicCount} 个节点，全量展开可能较慢，建议使用“展开+1层”或筛选`
      );
    }
    this.expandedIds.clear();
    const walk = (node: MindNode): void => {
      if (node.depth < maxLevel && node.children.length > 0) {
        this.expandedIds.add(node.id);
        for (const c of node.children) walk(c);
      }
    };
    walk(sheet.rootTopic);
    this.scheduleSaveReadingState();
    this.renderBody();
  }

  private collapseToRoot(): void {
    const root = this.displaySheet?.rootTopic;
    if (!root) return;
    this.expandedIds.clear();
    if (root.children.length > 0) {
      this.expandedIds.add(root.id);
    }
    this.scheduleSaveReadingState();
    this.renderBody();
    if (this.viewMode === "mindmap") {
      this.canvasRenderer.fitToScreen();
    }
  }

  private toggleNodeExpand(nodeId: string): void {
    if (this.expandedIds.has(nodeId)) {
      this.expandedIds.delete(nodeId);
    } else {
      this.expandedIds.add(nodeId);
    }
    this.scheduleSaveReadingState();
    this.renderBody();
  }

  private renderBody(centerOnNodeId: string | null = null): void {
    if (!this.bodyEl) return;
    this.bodyEl.empty();

    const sheet = this.displaySheet;
    if (!sheet || !sheet.rootTopic) {
      this.bodyEl.createDiv({ cls: "mms-status-box", text: "当前筛选条件下无匹配节点" });
      return;
    }

    const openLink = (href: string, node: MindNode): void => {
      void openMindNodeLink(href, node, {
        app: this.app,
        sourcePath: this.file?.path ?? "",
        onFocusTopicId: (topicId) => {
          if (this.nodeMap.has(topicId)) {
            this.focusNode(topicId);
          } else {
            new Notice(`当前画布中未找到主题：${topicId}`);
          }
        },
      });
    };

    if (this.viewMode === "mindmap") {
      this.canvasRenderer.render(this.bodyEl, {
        rootTopic: sheet.rootTopic,
        expandedIds: this.expandedIds,
        selectedNodeId: this.selectedNodeId,
        nodeMap: this.nodeMap,
        searchMatches: this.searchMatches,
        searchMatchIdx: this.searchMatchIdx,
        centerOnNodeId,
        layoutDirection: this.layoutDirection,
        lineStyle: this.lineStyle,
        fontSize: this.plugin.settings.fontSize,
        nodeMaxWidth: this.plugin.settings.nodeMaxWidth,
        nodeSpacing: this.nodeSpacing,
        customHGap: this.plugin.settings.customHGap,
        customVGap: this.plugin.settings.customVGap,
        colorTheme: this.colorTheme,
        showNoteBadge: this.plugin.settings.showNoteBadge,
        app: this.app,
        sourcePath: this.file?.path ?? "",
        onSelectNode: (node) => {
          this.selectedNodeId = node.id;
          this.scheduleSaveReadingState();
        },
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onFocusSubtree: (node) => {
          this.focusNodeId = node.id;
          this.applyTransformAndRender(true);
        },
        onOpenLink: openLink,
        onViewportChange: () => {
          this.scheduleSaveReadingState();
        },
      });
    } else if (this.viewMode === "outline") {
      this.outlineRenderer.render(this.bodyEl, {
        rootTopic: sheet.rootTopic,
        expandedIds: this.expandedIds,
        searchMatches: this.searchMatches,
        searchMatchIdx: this.searchMatchIdx,
        centerOnNodeId,
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onOpenLink: openLink,
      });
    } else if (this.viewMode === "thumbnail") {
      this.renderThumbnail(this.bodyEl);
    }
  }

  private renderThumbnail(container: HTMLElement): void {
    const wrap = container.createDiv({ cls: "mms-thumbnail-wrap" });
    if (!this.thumbnailUrl) {
      wrap.createDiv({
        cls: "mms-status-box",
        text: "该文件未包含内置缩略图",
      });
      return;
    }
    wrap.createEl("img", {
      cls: "mms-thumbnail-img",
      attr: { src: this.thumbnailUrl, alt: "XMind Thumbnail" },
    });
  }
}
