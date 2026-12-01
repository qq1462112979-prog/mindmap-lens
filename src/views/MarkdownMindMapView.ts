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
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MarkdownSplitMode,
  MindNode,
  MindSheet,
  NodeSpacing,
} from "../types";
import { CanvasRenderer } from "./CanvasRenderer";
import { highlightEditorLine } from "./editorHighlight";
import { openMindNodeLink } from "./linkOpener";
import { OutlineRenderer } from "./OutlineRenderer";

export const VIEW_TYPE_MARKDOWN_MINDMAP = "mindmap-studio-markdown";

/**
 * Markdown 笔记实时导图联动视图：
 * 支持自动跟随当前活动 .md 笔记、编辑防抖刷新、单笔记偏好持久化、自定义分层/筛选/样式管线、导出 SVG/PNG 与点击跳回源码行。
 */
export class MarkdownMindMapView extends ItemView {
  private readonly plugin: MindMapStudioPlugin;

  private activeFile: TFile | null = null;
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
    return this.activeFile
      ? `导图: ${this.activeFile.basename}`
      : "Markdown 导图";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mms-viewer-root");
    document.addEventListener("keydown", this.onKeyDownBound);

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file && file.extension === "md") {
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

    this.buildShell();

    const current = this.app.workspace.getActiveFile();
    if (current && current.extension === "md") {
      await this.bindFile(current);
    } else {
      this.renderEmptyState("请打开一个 Markdown (.md) 笔记以预览导图");
    }
  }

  async onClose(): Promise<void> {
    document.removeEventListener("keydown", this.onKeyDownBound);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.canvasRenderer.destroy();
    this.contentEl.empty();
  }

  async bindFile(file: TFile, forceReapplyPrefs = true): Promise<void> {
    if (file.extension !== "md") return;
    const isNewFile = !this.activeFile || this.activeFile.path !== file.path;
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
    this.rebuildTree(content, isNewFile);
    this.updateHeaderLabel();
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
    });
  }

  private scheduleRefreshFromText(text: string): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.rebuildTree(text, false);
    }, 220);
  }

  private rebuildTree(markdownText: string, resetExpand: boolean): void {
    const title = this.activeFile ? this.activeFile.basename : "Markdown 导图";
    this.rawSheet = parseMarkdownToSheet(markdownText, {
      title,
      mode: this.splitMode,
    });
    this.applyTransformAndRender(resetExpand);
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
      const configuredDepth = this.plugin.settings.defaultExpandDepth;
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
    if (!this.activeFile || !this.displaySheet) {
      this.badgeEl.setText("未绑定笔记");
      return;
    }
    this.badgeEl.setText(
      `${this.activeFile.basename} · ${this.displaySheet.topicCount} 节点`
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
      text: `正在聚焦分支：${this.displaySheet.rootTopic.title}`,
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

    const collapseBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "收起",
    });
    collapseBtn.addEventListener("click", () => this.collapseToRoot());

    const fitBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "适应屏幕",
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
      this.canvasRenderer.exportSvg(this.activeFile?.basename || "mindmap");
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
      void this.canvasRenderer.exportPng(this.activeFile?.basename || "mindmap");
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
    this.buildControlsPanel(this.controlsEl);

    // 局部聚焦提示条
    this.focusBannerEl = this.contentEl.createDiv({ cls: "mms-focus-banner" });
    this.focusBannerEl.style.display = "none";

    // 主体区
    this.bodyEl = this.contentEl.createDiv({ cls: "mms-body" });
  }

  private refreshControlsPanel(): void {
    if (!this.controlsEl) return;
    this.controlsEl.empty();
    this.buildControlsPanel(this.controlsEl);
  }

  private buildControlsPanel(panel: HTMLElement): void {
    // 分层模式
    const splitWrap = panel.createDiv({ cls: "mms-control-item" });
    splitWrap.createSpan({ cls: "mms-control-label", text: "分层:" });
    const splitSelect = splitWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "mixed", label: "标题+列表混合" },
      { value: "headings-only", label: "仅按标题" },
      { value: "lists-only", label: "仅按列表缩进" },
    ]) {
      const el = splitSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if (opt.value === this.splitMode) el.selected = true;
    }
    splitSelect.addEventListener("change", () => {
      this.splitMode = splitSelect.value as MarkdownSplitMode;
      this.persistNotePreferences();
      if (this.activeFile) {
        void this.bindFile(this.activeFile, false);
      }
    });

    // 布局方向
    const dirWrap = panel.createDiv({ cls: "mms-control-item" });
    dirWrap.createSpan({ cls: "mms-control-label", text: "布局:" });
    const dirSelect = dirWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "right", label: "右侧树形" },
      { value: "balanced", label: "左右平衡" },
    ]) {
      const el = dirSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if (opt.value === this.layoutDirection) el.selected = true;
    }
    dirSelect.addEventListener("change", () => {
      this.layoutDirection = dirSelect.value as LayoutDirection;
      this.persistNotePreferences();
      this.renderBody();
    });

    // 连线风格
    const lineWrap = panel.createDiv({ cls: "mms-control-item" });
    lineWrap.createSpan({ cls: "mms-control-label", text: "连线:" });
    const lineSelect = lineWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "bezier", label: "贝塞尔曲线" },
      { value: "orthogonal", label: "直角折线" },
    ]) {
      const el = lineSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if (opt.value === this.lineStyle) el.selected = true;
    }
    lineSelect.addEventListener("change", () => {
      this.lineStyle = lineSelect.value as LineStyle;
      this.persistNotePreferences();
      this.renderBody();
    });

    // 节点间距
    const spaceWrap = panel.createDiv({ cls: "mms-control-item" });
    spaceWrap.createSpan({ cls: "mms-control-label", text: "间距:" });
    const spaceSelect = spaceWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "compact", label: "紧凑" },
      { value: "normal", label: "标准" },
      { value: "relaxed", label: "宽松" },
      {
        value: "custom",
        label: `自定义(${this.plugin.settings.customHGap}×${this.plugin.settings.customVGap})`,
      },
    ]) {
      const el = spaceSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if (opt.value === this.nodeSpacing) el.selected = true;
    }
    spaceSelect.addEventListener("change", () => {
      this.nodeSpacing = spaceSelect.value as NodeSpacing;
      this.persistNotePreferences();
      this.renderBody();
    });

    // 配色方案
    const themeWrap = panel.createDiv({ cls: "mms-control-item" });
    themeWrap.createSpan({ cls: "mms-control-label", text: "配色:" });
    const themeSelect = themeWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "obsidian", label: "跟随主题" },
      { value: "ocean", label: "深海蓝青" },
      { value: "forest", label: "松林绿意" },
      { value: "sunset", label: "暖阳琥珀" },
    ]) {
      const el = themeSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if (opt.value === this.colorTheme) el.selected = true;
    }
    themeSelect.addEventListener("change", () => {
      this.colorTheme = themeSelect.value as ColorTheme;
      this.persistNotePreferences();
      this.renderBody();
    });

    // 最大显示深度
    const depthWrap = panel.createDiv({ cls: "mms-control-item" });
    depthWrap.createSpan({ cls: "mms-control-label", text: "深度:" });
    const depthSelect = depthWrap.createEl("select", { cls: "mms-select" });
    for (const opt of [
      { value: "", label: "不限" },
      { value: "1", label: "1层" },
      { value: "2", label: "2层" },
      { value: "3", label: "3层" },
      { value: "4", label: "4层" },
    ]) {
      const el = depthSelect.createEl("option", {
        value: opt.value,
        text: opt.label,
      });
      if ((this.maxDepth === null ? "" : String(this.maxDepth)) === opt.value) {
        el.selected = true;
      }
    }
    depthSelect.addEventListener("change", () => {
      this.maxDepth = depthSelect.value ? Number(depthSelect.value) : null;
      this.persistNotePreferences();
      this.applyTransformAndRender(false);
    });

    // 关键词/标签过滤
    const filterWrap = panel.createDiv({ cls: "mms-control-item" });
    filterWrap.createSpan({ cls: "mms-control-label", text: "筛选:" });
    const filterInput = filterWrap.createEl("input", {
      cls: "mms-search-input mms-filter-input",
      type: "text",
      placeholder: "关键词或 #标签...",
    });
    filterInput.value = this.filterQuery;
    let filterTimer: ReturnType<typeof setTimeout> | null = null;
    filterInput.addEventListener("input", () => {
      if (filterTimer) clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        this.filterQuery = filterInput.value;
        this.applyTransformAndRender(false);
      }, 150);
    });

    // 仅看未完成待办
    const todoLabel = panel.createEl("label", { cls: "mms-control-check" });
    const todoCheck = todoLabel.createEl("input", { type: "checkbox" });
    todoCheck.checked = this.onlyUncheckedTodo;
    todoLabel.createSpan({ text: "仅未完成待办" });
    todoCheck.addEventListener("change", () => {
      this.onlyUncheckedTodo = todoCheck.checked;
      this.persistNotePreferences();
      this.applyTransformAndRender(false);
    });

    // 隐藏正文备注
    const noteLabel = panel.createEl("label", { cls: "mms-control-check" });
    const noteCheck = noteLabel.createEl("input", { type: "checkbox" });
    noteCheck.checked = this.hideNotes;
    noteLabel.createSpan({ text: "隐藏正文备注" });
    noteCheck.addEventListener("change", () => {
      this.hideNotes = noteCheck.checked;
      this.persistNotePreferences();
      this.applyTransformAndRender(false);
    });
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
        this.activeFile ? "当前筛选条件下无匹配节点" : "请打开一个 Markdown (.md) 笔记"
      );
      return;
    }

    const rootTopic = this.displaySheet.rootTopic;
    const openLink = (href: string, node: MindNode): void => {
      void openMindNodeLink(href, node, {
        app: this.app,
        sourcePath: this.activeFile?.path ?? "",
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
        onSelectNode: (node) => {
          this.selectedNodeId = node.id;
          void this.jumpToSourceLine(node);
        },
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onFocusSubtree: (node) => {
          this.focusNodeId = node.id;
          this.applyTransformAndRender(true);
        },
        onOpenLink: openLink,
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
      });
    }
  }

  private async jumpToSourceLine(node: MindNode): Promise<void> {
    if (!this.activeFile || typeof node.sourceLine !== "number") return;
    const line = node.sourceLine;

    const mdLeaves = this.app.workspace.getLeavesOfType("markdown");
    let targetLeaf = mdLeaves.find((leaf) => {
      const view = leaf.view;
      return view instanceof MarkdownView && view.file?.path === this.activeFile?.path;
    });

    if (!targetLeaf) {
      targetLeaf = this.app.workspace.getLeaf("tab");
      await targetLeaf.openFile(this.activeFile);
    } else {
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: false });
    }

    const view = targetLeaf.view;
    if (view instanceof MarkdownView && view.editor) {
      highlightEditorLine(view, line);
    } else {
      new Notice(`已定位到第 ${line + 1} 行`);
    }
  }

  private toggleNodeExpand(nodeId: string): void {
    if (this.expandedIds.has(nodeId)) {
      this.expandedIds.delete(nodeId);
    } else {
      this.expandedIds.add(nodeId);
    }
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
    this.renderBody();
  }

  private collapseToRoot(): void {
    const root = this.displaySheet?.rootTopic;
    if (!root) return;
    this.expandedIds.clear();
    if (root.children.length > 0) {
      this.expandedIds.add(root.id);
    }
    this.renderBody();
    if (this.viewMode === "mindmap") {
      this.canvasRenderer.fitToScreen();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.contentEl.isShown() || !this.searchInputEl) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      const isActiveView =
        this.contentEl.contains(document.activeElement) ||
        this.app.workspace.getActiveViewOfType(MarkdownMindMapView) === this;
      if (isActiveView) {
        e.preventDefault();
        this.searchInputEl.focus();
        this.searchInputEl.select();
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
          (node.notes && node.notes.toLowerCase().includes(q))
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
