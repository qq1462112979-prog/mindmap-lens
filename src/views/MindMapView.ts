import { FileView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import type MindMapStudioPlugin from "../main";
import { parseXMindBuffer } from "../parsers/xmind";
import { MindNode, MindSheet, ViewMode } from "../types";
import { CanvasRenderer } from "./CanvasRenderer";
import { openMindNodeLink } from "./linkOpener";
import { OutlineRenderer } from "./OutlineRenderer";

export const VIEW_TYPE_XMIND = "mindmap-studio-xmind";

/**
 * XMind 本地离线阅读视图（阶段一：FileView 承载 .xmind 文件）
 */
export class XMindFileView extends FileView {
  private readonly plugin: MindMapStudioPlugin;

  private sheets: MindSheet[] = [];
  private currentSheetIdx = 0;
  private viewMode: ViewMode = "mindmap";
  private thumbnailUrl: string | null = null;

  private readonly expandedIds = new Set<string>();
  private selectedNodeId: string | null = null;
  private readonly nodeMap = new Map<string, MindNode>();

  private searchQuery = "";
  private searchMatches: string[] = [];
  private searchMatchIdx = -1;

  private bodyEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private searchCountEl: HTMLElement | null = null;
  private modeButtons: Record<string, HTMLButtonElement> = {};

  private readonly canvasRenderer = new CanvasRenderer();
  private readonly outlineRenderer = new OutlineRenderer();
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(leaf: WorkspaceLeaf, plugin: MindMapStudioPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.onKeyDownBound = this.handleKeyDown.bind(this);
  }

  getViewType(): string {
    return VIEW_TYPE_XMIND;
  }

  getIcon(): string {
    return "brain";
  }

  getDisplayText(): string {
    return this.file ? `XMind: ${this.file.basename}` : "MindMap Studio";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mms-viewer-root");
    document.addEventListener("keydown", this.onKeyDownBound);
  }

  async onClose(): Promise<void> {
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
    this.revokeThumbnail();
    this.contentEl.empty();
    this.sheets = [];
    this.currentSheetIdx = 0;
    this.searchQuery = "";
    this.searchMatches = [];
    this.searchMatchIdx = -1;
    this.selectedNodeId = null;
    this.canvasRenderer.resetViewport();

    const loadingEl = this.contentEl.createDiv({ cls: "mms-status-box" });
    loadingEl.createDiv({
      cls: "mms-status-title",
      text: "正在本地解析 XMind 导图...",
    });
    loadingEl.createDiv({ cls: "mms-status-desc", text: file.path });

    try {
      const buffer = await this.app.vault.readBinary(file);
      const parsed = await parseXMindBuffer(buffer);
      this.sheets = parsed.sheets;

      if (parsed.thumbnailBytes) {
        const copy = new Uint8Array(parsed.thumbnailBytes.byteLength);
        copy.set(parsed.thumbnailBytes);
        const blob = new Blob([copy], { type: parsed.thumbnailMimeType });
        this.thumbnailUrl = URL.createObjectURL(blob);
      } else if (this.viewMode === "thumbnail") {
        this.viewMode = "mindmap";
      }

      this.initSheetState(0);
      this.buildShell();
      this.renderBody();
    } catch (err) {
      this.contentEl.empty();
      const errBox = this.contentEl.createDiv({
        cls: "mms-status-box mms-error",
      });
      errBox.createDiv({
        cls: "mms-status-title",
        text: "XMind 本地解析失败",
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
    const sheet = this.sheets[sheetIdx];
    this.expandedIds.clear();
    this.nodeMap.clear();
    this.selectedNodeId = null;

    if (!sheet || !sheet.rootTopic) return;

    // 针对超大导图（如万级节点）自动收敛初始展开深度，保证秒开流畅
    const configuredDepth = this.plugin.settings.defaultExpandDepth;
    const defaultExpandDepth =
      sheet.topicCount > 500
        ? Math.min(1, configuredDepth)
        : sheet.topicCount > 150
          ? Math.min(2, configuredDepth)
          : configuredDepth;

    const indexWalk = (node: MindNode): void => {
      this.nodeMap.set(node.id, node);
      if (node.depth < defaultExpandDepth && node.children.length > 0) {
        this.expandedIds.add(node.id);
      }
      for (const c of node.children) {
        indexWalk(c);
      }
    };
    indexWalk(sheet.rootTopic);
    this.selectedNodeId = sheet.rootTopic.id;

    if (this.searchQuery) {
      this.runSearch(this.searchQuery, false);
    }
  }

  private getCurrentSheet(): MindSheet | null {
    return this.sheets[this.currentSheetIdx] ?? null;
  }

  private buildShell(): void {
    this.contentEl.empty();

    const toolbar = this.contentEl.createDiv({ cls: "mms-toolbar" });
    const leftGroup = toolbar.createDiv({ cls: "mms-toolbar-group" });
    const centerGroup = toolbar.createDiv({
      cls: "mms-toolbar-group mms-search-group",
    });
    const rightGroup = toolbar.createDiv({ cls: "mms-toolbar-group" });

    // 多画布下拉切换 / 单画布统计徽标
    const sheet = this.getCurrentSheet();
    if (this.sheets.length > 1) {
      const select = leftGroup.createEl("select", { cls: "mms-select" });
      this.sheets.forEach((s, idx) => {
        const opt = select.createEl("option", {
          text: `${s.title} (${s.topicCount})`,
          value: String(idx),
        });
        if (idx === this.currentSheetIdx) opt.selected = true;
      });
      select.addEventListener("change", () => {
        this.initSheetState(Number(select.value));
        this.canvasRenderer.resetViewport();
        this.renderBody();
      });
    } else if (sheet) {
      leftGroup.createSpan({
        cls: "mms-badge",
        text: `${sheet.title} · ${sheet.topicCount} 节点`,
      });
    }

    // 视图模式切换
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

    const collapseBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "收起",
      title: "仅保留根节点展开一层",
    });
    collapseBtn.addEventListener("click", () => this.collapseToRoot());

    const fitBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "适应屏幕",
      title: "重置缩放并居中导图",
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

    const extBtn = rightGroup.createEl("button", {
      cls: "mms-btn",
      text: "外部打开",
      title: "使用系统默认程序打开",
    });
    extBtn.addEventListener("click", () => this.openExternal());

    this.bodyEl = this.contentEl.createDiv({ cls: "mms-body" });
    this.updateSearchCounter();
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
    if (!this.contentEl.isShown() || !this.searchInputEl) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      const isActiveView =
        this.contentEl.contains(document.activeElement) ||
        this.app.workspace.getActiveViewOfType(XMindFileView) === this;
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

  private expandOneMoreLevel(): void {
    const sheet = this.getCurrentSheet();
    if (!sheet || !sheet.rootTopic) return;

    const toExpand: string[] = [];
    const walk = (node: MindNode): void => {
      if (node.children.length === 0) return;
      if (!this.expandedIds.has(node.id)) {
        toExpand.push(node.id);
        return;
      }
      for (const c of node.children) walk(c);
    };
    walk(sheet.rootTopic);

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
    this.renderBody();
  }

  private collapseToRoot(): void {
    const sheet = this.getCurrentSheet();
    if (!sheet || !sheet.rootTopic) return;
    this.expandedIds.clear();
    if (sheet.rootTopic.children.length > 0) {
      this.expandedIds.add(sheet.rootTopic.id);
    }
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
    this.renderBody();
  }

  private renderBody(centerOnNodeId: string | null = null): void {
    if (!this.bodyEl) return;
    this.bodyEl.empty();

    const sheet = this.getCurrentSheet();
    if (!sheet || !sheet.rootTopic) {
      this.bodyEl.createDiv({ cls: "mms-status-box", text: "当前画布无内容" });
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
        layoutDirection: this.plugin.settings.layoutDirection,
        lineStyle: this.plugin.settings.lineStyle,
        fontSize: this.plugin.settings.fontSize,
        nodeMaxWidth: this.plugin.settings.nodeMaxWidth,
        nodeSpacing: this.plugin.settings.nodeSpacing,
        customHGap: this.plugin.settings.customHGap,
        customVGap: this.plugin.settings.customVGap,
        colorTheme: this.plugin.settings.colorTheme,
        showNoteBadge: this.plugin.settings.showNoteBadge,
        onSelectNode: (node) => {
          this.selectedNodeId = node.id;
        },
        onToggleExpand: (nodeId) => this.toggleNodeExpand(nodeId),
        onOpenLink: openLink,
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

