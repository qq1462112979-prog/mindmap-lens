import { App } from "obsidian";
import type MindMapStudioPlugin from "../main";
import { parseMarkdownToSheet } from "../parsers/markdown";
import { transformSheet } from "../pipeline/transform";
import {
  EmbeddedMindMapCallbacks,
  EmbeddedMindMapHandle,
  EmbeddedMindMapUpdateOptions,
  LayoutDirection,
  MindNode,
  MindSheet,
} from "../types";
import {
  captureSheetReadingState,
  restoreSheetReadingState,
} from "../utils/readingState";
import { CanvasRenderer } from "./CanvasRenderer";
import { openMindNodeLink } from "./linkOpener";

/**
 * 嵌入式导图画布控制器：
 * 将 MindMap Lens 的 CanvasRenderer 轻量挂载到外部插件提供的 DOM 容器（如 Vault-Lens 主画布），
 * 不带冗余顶部工具栏，支持热更新、局部聚焦、自定义节点右键与详情卡主按钮，并在 destroy() 时彻底回收资源。
 */
export class EmbeddedMindMapController implements EmbeddedMindMapHandle {
  private readonly app: App;
  private readonly plugin: MindMapStudioPlugin;
  private readonly callbacks: EmbeddedMindMapCallbacks;
  private readonly onDispose: () => void;

  private readonly rootEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly canvasRenderer = new CanvasRenderer();

  private currentOptions: EmbeddedMindMapUpdateOptions | null = null;
  private rawSheet: MindSheet | null = null;
  private displaySheet: MindSheet | null = null;
  private layoutDirection: LayoutDirection;
  private focusNodeId: string | null = null;

  private readonly expandedIds = new Set<string>();
  private selectedNodeId: string | null = null;
  private readonly nodeMap = new Map<string, MindNode>();
  private destroyed = false;

  constructor(
    app: App,
    plugin: MindMapStudioPlugin,
    containerEl: HTMLElement,
    initialOptions: EmbeddedMindMapUpdateOptions,
    callbacks: EmbeddedMindMapCallbacks,
    onDispose: () => void
  ) {
    this.app = app;
    this.plugin = plugin;
    this.callbacks = callbacks;
    this.onDispose = onDispose;
    this.layoutDirection = plugin.settings.layoutDirection;

    containerEl.empty();
    this.rootEl = containerEl.createDiv({
      cls: "mms-viewer-root mms-embedded-root",
    });
    this.bodyEl = this.rootEl.createDiv({ cls: "mms-body" });

    this.update({ ...initialOptions, resetView: true });
  }

  update(options: EmbeddedMindMapUpdateOptions): void {
    if (this.destroyed) return;
    const prevTransient =
      !options.resetView && this.rawSheet?.rootTopic
        ? captureSheetReadingState(
            this.rawSheet.rootTopic,
            this.expandedIds,
            this.selectedNodeId,
            "path"
          )
        : null;

    this.currentOptions = { ...options };

    if (options.sheet) {
      this.rawSheet = options.sheet;
    } else {
      this.rawSheet = parseMarkdownToSheet(options.markdown ?? "", {
        title: options.title || "导图",
        mode: options.splitMode ?? this.plugin.settings.markdownSplitMode,
      });
    }

    if (options.resetView) {
      this.focusNodeId = null;
      this.expandedIds.clear();
      this.selectedNodeId = null;
      this.canvasRenderer.resetViewport();
      this.callbacks.onFocusBranchChange?.(null);
      this.applyTransformAndRender(true);
      return;
    }

    if (prevTransient && this.rawSheet.rootTopic) {
      const remapped = restoreSheetReadingState(
        this.rawSheet.rootTopic,
        prevTransient
      );
      if (!remapped.fallbackToDefault) {
        this.expandedIds.clear();
        remapped.expandedIds.forEach((id) => this.expandedIds.add(id));
        this.selectedNodeId = remapped.selectedNodeId;
        this.applyTransformAndRender(false);
        return;
      }
    }

    this.expandedIds.clear();
    this.applyTransformAndRender(true);
  }

  expandToLevel(level: number): void {
    if (this.destroyed || !this.displaySheet?.rootTopic) return;
    this.expandedIds.clear();
    const walk = (node: MindNode): void => {
      if (node.depth < level && node.children.length > 0) {
        this.expandedIds.add(node.id);
      }
      for (const c of node.children) walk(c);
    };
    walk(this.displaySheet.rootTopic);
    this.renderCanvas();
  }

  collapseToRoot(): void {
    if (this.destroyed || !this.displaySheet?.rootTopic) return;
    this.expandedIds.clear();
    this.expandedIds.add(this.displaySheet.rootTopic.id);
    this.renderCanvas();
  }

  fitToScreen(): void {
    if (this.destroyed) return;
    this.canvasRenderer.fitToScreen();
  }

  setLayoutDirection(dir: LayoutDirection): void {
    if (this.destroyed || this.layoutDirection === dir) return;
    this.layoutDirection = dir;
    this.renderCanvas();
  }

  getLayoutDirection(): LayoutDirection {
    return this.layoutDirection;
  }

  clearFocusSubtree(): void {
    if (this.destroyed || !this.focusNodeId) return;
    this.focusNodeId = null;
    this.callbacks.onFocusBranchChange?.(null);
    this.applyTransformAndRender(true);
  }

  exportSvg(filename?: string): void {
    if (this.destroyed) return;
    this.canvasRenderer.exportSvg(
      filename || this.currentOptions?.title || "mindmap"
    );
  }

  async exportPng(filename?: string): Promise<void> {
    if (this.destroyed) return;
    await this.canvasRenderer.exportPng(
      filename || this.currentOptions?.title || "mindmap"
    );
  }

  applySettingsUpdate(): void {
    if (this.destroyed) return;
    this.renderCanvas();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.canvasRenderer.destroy();
    this.rootEl.remove();
    this.nodeMap.clear();
    this.expandedIds.clear();
    this.onDispose();
  }

  private applyTransformAndRender(resetExpand: boolean): void {
    if (!this.rawSheet) return;

    this.displaySheet = transformSheet(this.rawSheet, {
      focusNodeId: this.focusNodeId,
    });

    if (this.focusNodeId && !this.displaySheet.rootTopic) {
      this.focusNodeId = null;
      this.callbacks.onFocusBranchChange?.(null);
      this.displaySheet = transformSheet(this.rawSheet, {});
    }

    this.nodeMap.clear();
    const root = this.displaySheet.rootTopic;
    if (root) {
      const configuredDepth =
        typeof this.currentOptions?.defaultExpandDepth === "number"
          ? this.currentOptions.defaultExpandDepth
          : this.plugin.settings.defaultExpandDepth;
      const autoExpand =
        this.displaySheet.topicCount > 400
          ? Math.min(1, configuredDepth)
          : configuredDepth;

      const walk = (node: MindNode): void => {
        this.nodeMap.set(node.id, node);
        if (resetExpand && node.depth < autoExpand && node.children.length > 0) {
          this.expandedIds.add(node.id);
        }
        for (const c of node.children) walk(c);
      };
      walk(root);

      if (!this.selectedNodeId || !this.nodeMap.has(this.selectedNodeId)) {
        this.selectedNodeId = null;
      }
    }

    this.renderCanvas();
  }

  private renderCanvas(): void {
    if (this.destroyed) return;
    this.bodyEl.empty();

    const rootTopic = this.displaySheet?.rootTopic;
    if (!rootTopic) {
      this.bodyEl.createDiv({
        cls: "mms-status-box",
        text: "当前范围无可展示的导图节点",
      });
      return;
    }

    const s = this.plugin.settings;
    const sourcePath = this.currentOptions?.sourcePath ?? "";

    this.canvasRenderer.render(this.bodyEl, {
      rootTopic,
      expandedIds: this.expandedIds,
      selectedNodeId: this.selectedNodeId,
      nodeMap: this.nodeMap,
      searchMatches: [],
      searchMatchIdx: -1,
      layoutDirection: this.layoutDirection,
      lineStyle: s.lineStyle,
      fontSize: s.fontSize,
      nodeMaxWidth: s.nodeMaxWidth,
      nodeSpacing: s.nodeSpacing,
      customHGap: s.customHGap,
      customVGap: s.customVGap,
      colorTheme: s.colorTheme,
      showNoteBadge: s.showNoteBadge,
      app: this.app,
      sourcePath,
      onSelectNode: (node) => {
        this.selectedNodeId = node.id;
      },
      onToggleExpand: (nodeId) => {
        if (this.expandedIds.has(nodeId)) {
          this.expandedIds.delete(nodeId);
        } else {
          this.expandedIds.add(nodeId);
        }
        this.renderCanvas();
      },
      onFocusSubtree: (node) => {
        this.focusNodeId = node.id;
        this.callbacks.onFocusBranchChange?.(node);
        this.applyTransformAndRender(true);
      },
      onOpenLink: (href, node) => {
        void openMindNodeLink(href, node, {
          app: this.app,
          sourcePath,
        });
      },
      onNodeContextMenu: this.callbacks.onNodeContextMenu,
      getInspectorAction: this.callbacks.getInspectorAction,
    });
  }
}
