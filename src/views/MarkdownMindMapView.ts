import {
  ItemView,
  MarkdownView,
  Notice,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import type MindMapStudioPlugin from "../main";
import { parseMarkdownToSheet } from "../parsers/markdown";
import { transformSheet } from "../pipeline/transform";
import { stripInlineMarkdown } from "../utils/inlineMarkdown";
import { aggregateMocSheet } from "../utils/mocAggregator";
import { toggleMarkdownTodoLine } from "../utils/todoToggle";
import {
  captureSheetReadingState,
  restoreSheetReadingState,
} from "../utils/readingState";
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MarkdownSplitMode,
  MindNode,
  MindSheet,
  NodeSpacing,
  VirtualMindMapPayload,
} from "../types";
import { CanvasRenderer } from "./CanvasRenderer";
import { renderControlsBar } from "./ControlsBar";
import { highlightEditorLine, highlightPreviewLine } from "./editorHighlight";
import { openMindNodeLink } from "./linkOpener";
import { OutlineRenderer } from "./OutlineRenderer";

export const VIEW_TYPE_MARKDOWN_MINDMAP = "mindmap-lens-markdown";
export const VIEW_TYPE_VIRTUAL_MINDMAP = "mindmap-lens-virtual";

/**
 * Markdown 笔记实时导图联动视图：
 * 支持自动跟随当前活动 .md 笔记、编辑防抖刷新、单笔记偏好持久化、自定义分层/筛选/样式管线、导出 SVG/PNG 与双向定位。
 */
export class MarkdownMindMapView extends ItemView {
  protected readonly isVirtual: boolean = false;
  private readonly plugin: MindMapStudioPlugin;

  private activeFile: TFile | null = null;
  private virtualPayload: VirtualMindMapPayload | null = null;
  private rawSheet: MindSheet | null = null;
  private displaySheet: MindSheet | null = null;

  private viewMode: "mindmap" | "outline" = "mindmap";
  private splitMode: MarkdownSplitMode;
  private layoutDirection: LayoutDirection;
  private lineStyle: LineStyle;
  private nodeSpacing: NodeSpacing;
  private colorTheme: ColorTheme;
  private fontSize: number;

  private filterQuery = "";
  private onlyUncheckedTodo = false;
  private mocAggregate = false;
  private mocAggregateOverridden = false;
  private mocLinkedCount = 0;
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
  private badgeEl: HTMLElement | null = null;
  private focusBannerEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private searchCountEl: HTMLElement | null = null;
  private modeButtons: Record<string, HTMLButtonElement> = {};

  private readonly canvasRenderer = new CanvasRenderer();
  private readonly outlineRenderer = new OutlineRenderer();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readingStateTimer: ReturnType<typeof setTimeout> | null = null;
  private rebuildSeq = 0;
  private suppressFollowPath: string | null = null;
  private isTogglingTodo = false;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(leaf: WorkspaceLeaf, plugin: MindMapStudioPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.splitMode = plugin.settings.markdownSplitMode;
    this.layoutDirection = plugin.settings.layoutDirection;
    this.lineStyle = plugin.settings.lineStyle;
    this.nodeSpacing = plugin.settings.nodeSpacing;
    this.colorTheme = plugin.settings.colorTheme;
    this.fontSize = plugin.settings.fontSize;
    this.onKeyDownBound = this.handleKeyDown.bind(this);
  }

  getViewType(): string {
    return VIEW_TYPE_MARKDOWN_MINDMAP;
  }

  getIcon(): string {
    return "git-fork";
  }

  getDisplayText(): string {
    if (this.isVirtual) {
      return this.virtualPayload?.title
        ? `导图: ${this.virtualPayload.title}`
        : "独立导图";
    }
    return this.activeFile
      ? `导图: ${this.activeFile.basename}`
      : "Markdown 导图";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mms-viewer-root");
    document.addEventListener("keydown", this.onKeyDownBound);

    if (!this.isVirtual) {
      this.registerEvent(
        this.app.workspace.on("file-open", (file) => {
          if (file && file.extension === "md") {
            if (
              this.suppressFollowPath &&
              file.path === this.suppressFollowPath
            ) {
              this.suppressFollowPath = null;
              return;
            }
            void this.bindFile(file);
          }
        })
      );

      this.registerEvent(
        this.app.workspace.on("editor-change", (editor, info) => {
          const changedFile = info.file;
          if (!changedFile || !this.activeFile) return;
          if (changedFile.path !== this.activeFile.path) return;
          const text = editor.getValue();
          this.scheduleRefreshFromText(text);
        })
      );
    }

    this.buildShell();

    if (this.isVirtual) {
      if (this.virtualPayload) {
        await this.loadVirtualPayload(this.virtualPayload);
      } else {
        this.renderEmptyState("当前为外部联动导图视图，请从来源插件重新打开");
      }
      return;
    }

    const current = this.app.workspace.getActiveFile();
    if (current && current.extension === "md") {
      await this.bindFile(current);
    } else {
      this.renderEmptyState("请打开一个 Markdown (.md) 笔记以预览导图");
    }
  }

  async onClose(): Promise<void> {
    this.flushReadingState();
    document.removeEventListener("keydown", this.onKeyDownBound);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.canvasRenderer.destroy();
    this.contentEl.empty();
  }

  isBoundTo(file: TFile): boolean {
    if (this.isVirtual) return false;
    return this.activeFile?.path === file.path && this.rawSheet !== null;
  }

  getVirtualSourceId(): string | null {
    return this.virtualPayload?.sourceId ?? null;
  }

  async loadVirtualPayload(payload: VirtualMindMapPayload): Promise<void> {
    this.activeFile = null;
    this.virtualPayload = { ...payload };
    this.splitMode = payload.splitMode ?? this.plugin.settings.markdownSplitMode;
    this.mocAggregate = false;
    this.mocAggregateOverridden = true;
    this.mocLinkedCount = 0;

    this.focusNodeId = null;
    this.expandedIds.clear();
    this.selectedNodeId = null;
    this.filterQuery = "";
    this.onlyUncheckedTodo = false;
    this.maxDepth = null;
    this.searchQuery = "";
    this.searchMatches = [];
    this.searchMatchIdx = -1;
    if (this.searchInputEl) {
      this.searchInputEl.value = "";
    }
    this.updateSearchCounter();
    this.canvasRenderer.resetViewport();
    this.refreshControlsPanel();

    if (payload.sheet) {
      this.rawSheet = payload.sheet;
      this.applyTransformAndRender(true);
    } else {
      const md = payload.markdown ?? "";
      this.rawSheet = parseMarkdownToSheet(md, {
        title: payload.title || "独立导图",
        mode: this.splitMode,
      });
      this.applyTransformAndRender(true);
    }

    this.updateHeaderLabel();
    const leafWithHeader = this.leaf as WorkspaceLeaf & {
      updateHeader?: () => void;
    };
    leafWithHeader.updateHeader?.();
  }

  async bindFile(file: TFile, forceReapplyPrefs = true): Promise<void> {
    if (file.extension !== "md") return;
    const isNewFile = !this.activeFile || this.activeFile.path !== file.path;
    if (isNewFile && this.activeFile && this.rawSheet) {
      this.flushReadingState();
    }
    this.activeFile = file;

    if (isNewFile && forceReapplyPrefs) {
      this.loadNotePreferences(file.path);
      this.focusNodeId = null;
      this.expandedIds.clear();
      this.selectedNodeId = null;
      this.canvasRenderer.resetViewport();
      this.refreshControlsPanel();
    }

    const content = await this.app.vault.cachedRead(file);
    await this.rebuildTree(content, isNewFile);
    this.updateHeaderLabel();
  }

  /**
   * 反向定位：根据 Markdown 编辑器光标所在行号，在导图中自动展开并居中高亮对应节点
   */
  locateBySourceLine(targetLine: number): void {
    const root = this.displaySheet?.rootTopic;
    if (!root) {
      new Notice("当前导图无可定位节点");
      return;
    }

    let bestNode: MindNode | null = null;
    let bestLine = -1;

    for (const node of this.nodeMap.values()) {
      if (node.sourceFilePath && node.sourceFilePath !== this.activeFile?.path) {
        continue;
      }
      if (typeof node.sourceLine !== "number") continue;
      if (node.sourceLine === targetLine) {
        bestNode = node;
        bestLine = node.sourceLine;
        break;
      }
      if (node.sourceLine < targetLine && node.sourceLine >= bestLine) {
        bestLine = node.sourceLine;
        bestNode = node;
      }
    }

    const target = bestNode ?? root;
    this.focusNode(target.id);
    new Notice(`已定位导图节点：${stripInlineMarkdown(target.title)}`);
  }

  private loadNotePreferences(filePath: string): void {
    const prefs = this.plugin.getNotePreferences(filePath);
    const s = this.plugin.settings;
    this.splitMode = prefs.splitMode ?? s.markdownSplitMode;
    this.layoutDirection = prefs.layoutDirection ?? s.layoutDirection;
    this.lineStyle = prefs.lineStyle ?? s.lineStyle;
    this.nodeSpacing = prefs.nodeSpacing ?? s.nodeSpacing;
    this.colorTheme = prefs.colorTheme ?? s.colorTheme;
    this.maxDepth = prefs.maxDepth !== undefined ? prefs.maxDepth : null;
    this.hideNotes = prefs.hideNotes ?? false;
    this.onlyUncheckedTodo = prefs.onlyUncheckedTodo ?? false;
    this.mocAggregateOverridden = prefs.mocAggregate !== undefined;
    this.mocAggregate = prefs.mocAggregate ?? s.defaultMocAggregate;
    this.fontSize = s.fontSize;
  }

  private persistNotePreferences(): void {
    if (!this.activeFile) return;
    void this.plugin.updateNotePreferences(this.activeFile.path, {
      splitMode: this.splitMode,
      layoutDirection: this.layoutDirection,
      lineStyle: this.lineStyle,
      nodeSpacing: this.nodeSpacing,
      colorTheme: this.colorTheme,
      maxDepth: this.maxDepth,
      hideNotes: this.hideNotes,
      onlyUncheckedTodo: this.onlyUncheckedTodo,
      ...(this.mocAggregateOverridden ? { mocAggregate: this.mocAggregate } : {}),
    });
  }

  private scheduleRefreshFromText(text: string): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.rebuildTree(text, false);
    }, 220);
  }

  async applySettingsUpdate(
    options: { rebuildData?: boolean; expandMocSubtrees?: boolean } = {}
  ): Promise<void> {
    const s = this.plugin.settings;
    this.fontSize = s.fontSize;
    if (!this.mocAggregateOverridden) {
      this.mocAggregate = s.defaultMocAggregate;
    }
    this.refreshControlsPanel();

    if (this.isVirtual) {
      if (
        options.rebuildData &&
        this.virtualPayload &&
        !this.virtualPayload.sheet &&
        typeof this.virtualPayload.markdown === "string"
      ) {
        this.rawSheet = parseMarkdownToSheet(this.virtualPayload.markdown, {
          title: this.virtualPayload.title || "独立导图",
          mode: this.splitMode,
        });
        this.applyTransformAndRender(false);
        this.updateHeaderLabel();
        return;
      }
      this.renderBody();
      return;
    }

    if ((options.rebuildData || options.expandMocSubtrees) && this.activeFile) {
      const content = await this.app.vault.cachedRead(this.activeFile);
      await this.rebuildTree(content, false, Boolean(options.expandMocSubtrees));
      this.updateHeaderLabel();
      return;
    }

    this.renderBody();
  }

  private async rebuildTree(
    markdownText: string,
    isNewFile: boolean,
    expandMocSubtrees = false
  ): Promise<void> {
    const seq = ++this.rebuildSeq;
    const expectedPath = this.activeFile?.path ?? "";
    const title = this.activeFile ? this.activeFile.basename : "Markdown 导图";
    const prevTransientState =
      !isNewFile && this.rawSheet?.rootTopic
        ? captureSheetReadingState(
            this.rawSheet.rootTopic,
            this.expandedIds,
            this.selectedNodeId,
            "path"
          )
        : null;

    let nextSheet = parseMarkdownToSheet(markdownText, {
      title,
      mode: this.splitMode,
    });
    let nextMocCount = 0;

    if (this.mocAggregate && this.activeFile) {
      const s = this.plugin.settings;
      const mocResult = await aggregateMocSheet(
        nextSheet,
        this.activeFile.path,
        async (linkTarget, sourcePath) => {
          const dest = this.app.metadataCache.getFirstLinkpathDest(
            linkTarget,
            sourcePath
          );
          if (!(dest instanceof TFile) || dest.extension !== "md") return null;
          const subMarkdown = await this.app.vault.cachedRead(dest);
          return {
            path: dest.path,
            title: dest.basename,
            markdown: subMarkdown,
          };
        },
        {
          maxLinkedNotes: s.mocMaxLinkedNotes,
          maxSubDepth: s.mocMaxSubDepth,
          maxSubNodesPerNote: s.mocMaxSubNodesPerNote,
          splitMode:
            this.splitMode === "headings-only" ? "headings-only" : "mixed",
        }
      );
      if (seq !== this.rebuildSeq || this.activeFile?.path !== expectedPath) {
        return;
      }
      nextSheet = mocResult.sheet;
      nextMocCount = mocResult.aggregatedNoteCount;
    }

    this.rawSheet = nextSheet;
    this.mocLinkedCount = nextMocCount;

    if (isNewFile && this.activeFile && this.rawSheet.rootTopic) {
      const saved = this.plugin.getFileReadingState(this.activeFile.path)?.sheets[
        this.rawSheet.id
      ];
      if (saved) {
        const restored = restoreSheetReadingState(this.rawSheet.rootTopic, saved);
        if (!restored.fallbackToDefault) {
          this.expandedIds.clear();
          restored.expandedIds.forEach((id) => this.expandedIds.add(id));
          this.selectedNodeId = restored.selectedNodeId;
          if (restored.viewport) {
            this.canvasRenderer.setViewportState(restored.viewport);
          }
          if (expandMocSubtrees) {
            this.expandExternalSubtrees(this.rawSheet.rootTopic);
          }
          this.applyTransformAndRender(false);
          return;
        }
      }
    } else if (prevTransientState && this.rawSheet.rootTopic) {
      const remapped = restoreSheetReadingState(
        this.rawSheet.rootTopic,
        prevTransientState
      );
      if (!remapped.fallbackToDefault) {
        this.expandedIds.clear();
        remapped.expandedIds.forEach((id) => this.expandedIds.add(id));
        this.selectedNodeId = remapped.selectedNodeId;
      }
    }

    if (expandMocSubtrees && this.rawSheet.rootTopic) {
      this.expandExternalSubtrees(this.rawSheet.rootTopic);
    }

    this.applyTransformAndRender(isNewFile);
  }

  /**
   * 仅展开 MOC 聚合产生的外部子笔记分支及其直系祖先，
   * 保证调整「MOC 子笔记标题抽取深度」或开启 MOC 后立即在画布可见。
   */
  private expandExternalSubtrees(root: MindNode): void {
    const walk = (node: MindNode, ancestors: string[]): void => {
      if (node.sourceFilePath) {
        for (const ancId of ancestors) {
          this.expandedIds.add(ancId);
        }
        if (node.children.length > 0) {
          this.expandedIds.add(node.id);
        }
      }
      if (node.children.length === 0) return;
      ancestors.push(node.id);
      for (const child of node.children) {
        walk(child, ancestors);
      }
      ancestors.pop();
    };
    walk(root, []);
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
    const filePath = this.activeFile?.path;
    const rawSheet = this.rawSheet;
    if (!filePath || !rawSheet || !rawSheet.rootTopic) return;

    const rootTopic = rawSheet.rootTopic;
    const isTemporaryView = Boolean(
      this.filterQuery || this.onlyUncheckedTodo || this.focusNodeId
    );
    const sheetId = rawSheet.id;
    const viewport = this.canvasRenderer.getViewportState();

    void this.plugin.updateFileReadingState(filePath, (prev) => {
      const sheets = { ...(prev?.sheets ?? {}) };
      if (!isTemporaryView) {
        sheets[sheetId] = captureSheetReadingState(
          rootTopic,
          this.expandedIds,
          this.selectedNodeId,
          "path",
          viewport
        );
      }
      return {
        sheets,
        updatedAt: Date.now(),
      };
    });
  }

  private applyTransformAndRender(resetExpand: boolean): void {
    if (!this.rawSheet) return;

    this.displaySheet = transformSheet(this.rawSheet, {
      searchQuery: this.filterQuery,
      onlyUncheckedTodo: this.onlyUncheckedTodo,
      hideNotes: this.hideNotes,
      maxDepth: this.maxDepth,
      focusNodeId: this.focusNodeId,
    });

    this.nodeMap.clear();
    const root = this.displaySheet.rootTopic;
    if (root) {
      const configuredDepth =
        this.isVirtual && typeof this.virtualPayload?.defaultExpandDepth === "number"
          ? this.virtualPayload.defaultExpandDepth
          : this.plugin.settings.defaultExpandDepth;
      const autoExpand =
        this.displaySheet.topicCount > 400
          ? Math.min(1, configuredDepth)
          : configuredDepth;

      const walk = (node: MindNode): void => {
        this.nodeMap.set(node.id, node);
        if (resetExpand && node.depth < autoExpand && node.children.length > 0) {
          this.expandedIds.add(node.id);
        } else if (
          (this.filterQuery || this.onlyUncheckedTodo) &&
          node.children.length > 0
        ) {
          this.expandedIds.add(node.id);
        }
        for (const c of node.children) walk(c);
      };
      walk(root);

      if (!this.selectedNodeId || !this.nodeMap.has(this.selectedNodeId)) {
        this.selectedNodeId = root.id;
      }
    }

    this.updateHeaderLabel();
    this.updateFocusBanner();

    if (this.searchQuery) {
      this.runSearch(this.searchQuery, false);
    } else {
      this.renderBody();
    }
  }

  private updateHeaderLabel(): void {
    if (!this.badgeEl) return;
    if (this.isVirtual) {
      if (!this.virtualPayload || !this.displaySheet) {
        this.badgeEl.setText("独立导图");
        return;
      }
      const prefix = this.virtualPayload.sourceLabel
        ? `${this.virtualPayload.sourceLabel} · `
        : "";
      this.badgeEl.setText(
        `${prefix}${this.virtualPayload.title} · ${this.displaySheet.topicCount} 节点`
      );
      return;
    }
    if (!this.activeFile || !this.displaySheet) {
      this.badgeEl.setText("未绑定笔记");
      return;
    }
    const mocSuffix =
      this.mocAggregate && this.mocLinkedCount > 0
        ? ` · MOC +${this.mocLinkedCount}篇`
        : "";
    this.badgeEl.setText(
      `${this.activeFile.basename} · ${this.displaySheet.topicCount} 节点${mocSuffix}`
    );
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
      text: "恢复整篇",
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

    this.badgeEl = leftGroup.createSpan({
      cls: "mms-badge",
      text: "未绑定笔记",
    });

    const modeWrap = leftGroup.createDiv({ cls: "mms-segmented" });
    this.modeButtons = {};
    for (const m of [
      { id: "mindmap" as const, label: "导图" },
      { id: "outline" as const, label: "大纲" },
    ]) {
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

    // 搜索定位
    const searchInput = centerGroup.createEl("input", {
      cls: "mms-search-input",
      type: "text",
      placeholder: "搜索定位节点 (Ctrl+F)...",
    });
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
    const expandBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "展开+1层",
    });
    expandBtn.addEventListener("click", () => this.expandOneMoreLevel());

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
      this.canvasRenderer.exportSvg(
        this.activeFile?.basename || this.virtualPayload?.title || "mindmap"
      );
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
      void this.canvasRenderer.exportPng(
        this.activeFile?.basename || this.virtualPayload?.title || "mindmap"
      );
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

    // 可折叠控制面板
    this.controlsEl = this.contentEl.createDiv({ cls: "mms-controls-bar" });
    this.controlsEl.style.display = this.showControls ? "flex" : "none";
    this.refreshControlsPanel();

    // 局部聚焦提示条
    this.focusBannerEl = this.contentEl.createDiv({ cls: "mms-focus-banner" });
    this.focusBannerEl.style.display = "none";

    // 主体区
    this.bodyEl = this.contentEl.createDiv({ cls: "mms-body" });
  }

  private refreshControlsPanel(): void {
    if (!this.controlsEl) return;
    renderControlsBar(
      this.controlsEl,
      {
        showMarkdownOptions: this.isVirtual
          ? Boolean(this.virtualPayload?.showMarkdownOptions)
          : true,
        splitMode: this.splitMode,
        layoutDirection: this.layoutDirection,
        lineStyle: this.lineStyle,
        nodeSpacing: this.nodeSpacing,
        customHGap: this.plugin.settings.customHGap,
        customVGap: this.plugin.settings.customVGap,
        colorTheme: this.colorTheme,
        maxDepth: this.maxDepth,
        filterQuery: this.filterQuery,
        onlyUncheckedTodo: this.onlyUncheckedTodo,
        mocAggregate: this.mocAggregate,
        mocMaxLinkedNotes: this.plugin.settings.mocMaxLinkedNotes,
        hideNotes: this.hideNotes,
      },
      {
        onSplitModeChange: (mode) => {
          this.splitMode = mode;
          this.persistNotePreferences();
          if (
            this.isVirtual &&
            this.virtualPayload &&
            !this.virtualPayload.sheet &&
            typeof this.virtualPayload.markdown === "string"
          ) {
            this.rawSheet = parseMarkdownToSheet(this.virtualPayload.markdown, {
              title: this.virtualPayload.title || "独立导图",
              mode: this.splitMode,
            });
            this.applyTransformAndRender(false);
            return;
          }
          if (this.activeFile) {
            void this.bindFile(this.activeFile, false);
          }
        },
        onLayoutDirectionChange: (dir) => {
          this.layoutDirection = dir;
          this.persistNotePreferences();
          this.renderBody();
        },
        onLineStyleChange: (style) => {
          this.lineStyle = style;
          this.persistNotePreferences();
          this.renderBody();
        },
        onNodeSpacingChange: (spacing) => {
          this.nodeSpacing = spacing;
          this.persistNotePreferences();
          this.renderBody();
        },
        onColorThemeChange: (theme) => {
          this.colorTheme = theme;
          this.persistNotePreferences();
          this.renderBody();
        },
        onMaxDepthChange: (depth) => {
          this.maxDepth = depth;
          this.persistNotePreferences();
          this.applyTransformAndRender(false);
        },
        onFilterQueryChange: (q) => {
          this.filterQuery = q;
          this.applyTransformAndRender(false);
        },
        onOnlyUncheckedTodoChange: (checked) => {
          this.onlyUncheckedTodo = checked;
          this.persistNotePreferences();
          this.applyTransformAndRender(false);
        },
        onMocAggregateChange: (enabled) => {
          this.mocAggregate = enabled;
          this.mocAggregateOverridden = true;
          this.persistNotePreferences();
          if (this.activeFile) {
            void this.app.vault.cachedRead(this.activeFile).then(async (text) => {
              await this.rebuildTree(text, false, enabled);
              this.updateHeaderLabel();
            });
          }
        },
        onHideNotesChange: (hide) => {
          this.hideNotes = hide;
          this.persistNotePreferences();
          this.applyTransformAndRender(false);
        },
      }
    );
  }

  private renderEmptyState(msg: string): void {
    if (!this.bodyEl) return;
    this.bodyEl.empty();
    this.bodyEl.createDiv({ cls: "mms-status-box", text: msg });
  }

  private renderBody(centerOnNodeId: string | null = null): void {
    if (!this.bodyEl) return;
    this.bodyEl.empty();

    if (!this.displaySheet || !this.displaySheet.rootTopic) {
      this.renderEmptyState(
        this.activeFile || this.virtualPayload
          ? "当前筛选条件下无匹配节点"
          : this.isVirtual
            ? "当前为外部联动导图视图，请从来源插件重新打开"
            : "请打开一个 Markdown (.md) 笔记"
      );
      return;
    }

    const rootTopic = this.displaySheet.rootTopic;
    const linkSourcePath =
      this.activeFile?.path ?? this.virtualPayload?.sourcePath ?? "";
    const openLink = (href: string, node: MindNode): void => {
      void openMindNodeLink(href, node, {
        app: this.app,
        sourcePath: linkSourcePath,
      });
    };

    if (this.viewMode === "mindmap") {
      this.canvasRenderer.render(this.bodyEl, {
        rootTopic,
        expandedIds: this.expandedIds,
        selectedNodeId: this.selectedNodeId,
        nodeMap: this.nodeMap,
        searchMatches: this.searchMatches,
        searchMatchIdx: this.searchMatchIdx,
        centerOnNodeId,
        layoutDirection: this.layoutDirection,
        lineStyle: this.lineStyle,
        fontSize: this.fontSize,
        nodeMaxWidth: this.plugin.settings.nodeMaxWidth,
        nodeSpacing: this.nodeSpacing,
        customHGap: this.plugin.settings.customHGap,
        customVGap: this.plugin.settings.customVGap,
        colorTheme: this.colorTheme,
        showNoteBadge: this.plugin.settings.showNoteBadge,
        app: this.app,
        sourcePath: linkSourcePath,
        onSelectNode: (node) => {
          this.selectedNodeId = node.id;
          this.scheduleSaveReadingState();
          void this.jumpToSourceLine(node);
        },
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onFocusSubtree: (node) => {
          this.focusNodeId = node.id;
          this.applyTransformAndRender(true);
        },
        onOpenLink: openLink,
        onToggleTodo: this.isVirtual
          ? undefined
          : (node) => {
              void this.toggleTodoForNode(node);
            },
        onViewportChange: () => {
          this.scheduleSaveReadingState();
        },
      });
    } else {
      this.outlineRenderer.render(this.bodyEl, {
        rootTopic,
        expandedIds: this.expandedIds,
        searchMatches: this.searchMatches,
        searchMatchIdx: this.searchMatchIdx,
        centerOnNodeId,
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onSelectNode: (node) => {
          this.selectedNodeId = node.id;
          void this.jumpToSourceLine(node);
        },
        onOpenLink: openLink,
        onToggleTodo: this.isVirtual
          ? undefined
          : (node) => {
              void this.toggleTodoForNode(node);
            },
      });
    }
  }

  /**
   * C2：单点待办写回，仅原地切换当前笔记对应行的 `[ ]` ↔ `[x]`，写前校验行号与标题一致性
   */
  private async toggleTodoForNode(node: MindNode): Promise<void> {
    if (this.isTogglingTodo) return;
    if (
      !this.activeFile ||
      typeof node.sourceLine !== "number" ||
      typeof node.checked !== "boolean" ||
      node.sourceFilePath
    ) {
      return;
    }

    const file = this.activeFile;
    const sourceLine = node.sourceLine;
    const expectedChecked = node.checked;
    this.isTogglingTodo = true;

    let failureReason: string | null = null;
    let updatedContent: string | null = null;

    try {
      await this.app.vault.process(file, (data) => {
        const res = toggleMarkdownTodoLine(
          data,
          sourceLine,
          expectedChecked,
          node.title
        );
        if (!res.ok) {
          failureReason = res.reason;
          return data;
        }
        failureReason = null;
        updatedContent = res.updatedText;
        return res.updatedText;
      });

      if (failureReason) {
        new Notice(failureReason);
        return;
      }

      if (updatedContent !== null && this.activeFile?.path === file.path) {
        if (this.debounceTimer) {
          clearTimeout(this.debounceTimer);
          this.debounceTimer = null;
        }
        await this.rebuildTree(updatedContent, false);
        this.updateHeaderLabel();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`待办状态写回失败：${msg}`);
    } finally {
      this.isTogglingTodo = false;
    }
  }

  private async jumpToSourceLine(node: MindNode): Promise<void> {
    if (!this.activeFile || typeof node.sourceLine !== "number") return;
    const line = node.sourceLine;

    let targetFile = this.activeFile;
    if (node.sourceFilePath && node.sourceFilePath !== this.activeFile.path) {
      const linked = this.app.vault.getAbstractFileByPath(node.sourceFilePath);
      if (!(linked instanceof TFile)) return;
      targetFile = linked;
      this.suppressFollowPath = targetFile.path;
    }

    const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
    let targetLeaf = mdLeaves.find((leaf) => {
      const view = leaf.view;
      return view instanceof MarkdownView && view.file?.path === targetFile.path;
    });

    if (!targetLeaf) {
      targetLeaf = this.app.workspace.getLeaf("tab");
      await targetLeaf.openFile(targetFile, { eState: { line } });
    } else {
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: false });
    }

    const view = targetLeaf.view;
    if (view instanceof MarkdownView) {
      if (view.getMode() === "preview") {
        highlightPreviewLine(view, line);
      } else if (view.editor) {
        highlightEditorLine(view, line);
      } else {
        new Notice(`已定位到 ${targetFile.basename} 第 ${line + 1} 行`);
      }
    } else {
      new Notice(`已定位到 ${targetFile.basename} 第 ${line + 1} 行`);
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
    toExpand.forEach((id) => this.expandedIds.add(id));
    this.scheduleSaveReadingState();
    this.renderBody();
  }

  private expandToLevel(maxLevel: number): void {
    const root = this.displaySheet?.rootTopic;
    if (!root) return;
    this.expandedIds.clear();
    const walk = (node: MindNode): void => {
      if (node.depth < maxLevel && node.children.length > 0) {
        this.expandedIds.add(node.id);
        for (const c of node.children) walk(c);
      }
    };
    walk(root);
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

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.contentEl.isShown()) return;
    const isActiveView =
      this.contentEl.contains(document.activeElement) ||
      this.app.workspace.getActiveViewOfType(MarkdownMindMapView) === this;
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
}

/**
 * 独立虚拟导图视图（不绑定磁盘 .md 文件，不跟随活动笔记切换）：
 * 供 Vault-Lens 等外部插件通过 MindMapStudioPlugin.openVirtualMindMap() 展示内存导图，
 * 复用完整的画布/大纲渲染、缩放、搜索、局部聚焦、双链跳转与 SVG/PNG 导出能力。
 */
export class VirtualMindMapView extends MarkdownMindMapView {
  protected override readonly isVirtual = true;

  getViewType(): string {
    return VIEW_TYPE_VIRTUAL_MINDMAP;
  }
}
