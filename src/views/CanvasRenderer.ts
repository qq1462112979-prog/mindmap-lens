import { App, Component, MarkdownRenderer, Notice } from "obsidian";
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MindNode,
  NodeSpacing,
  ViewportState,
} from "../types";
import { normalizeViewportState } from "../utils/readingState";
import {
  InlineSegment,
  InlineStyle,
  inlineStyleEquals,
  tokenizeInlineMarkdown,
} from "../utils/inlineMarkdown";
import { renderInlineMarkdown } from "./inlineRenderer";
import { formatExternalSourceName } from "../utils/mocAggregator";
import { createTodoCheckbox } from "./todoCheckbox";

export interface NodeSize {
  w: number;
  h: number;
}

export interface LayoutItem {
  node: MindNode;
  x: number;
  y: number;
  w: number;
  h: number;
  direction: "right" | "left";
}

export interface LayoutEdge {
  fromId: string;
  toId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  depth: number;
}

export interface TreeLayoutResult {
  items: LayoutItem[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

export interface CanvasRenderOptions {
  rootTopic: MindNode;
  expandedIds: Set<string>;
  selectedNodeId: string | null;
  nodeMap: Map<string, MindNode>;
  searchMatches: string[];
  searchMatchIdx: number;
  centerOnNodeId?: string | null;
  layoutDirection?: LayoutDirection;
  lineStyle?: LineStyle;
  fontSize?: number;
  nodeMaxWidth?: number;
  nodeSpacing?: NodeSpacing;
  customHGap?: number;
  customVGap?: number;
  colorTheme?: ColorTheme;
  showNoteBadge?: boolean;
  app?: App;
  sourcePath?: string;
  onSelectNode: (node: MindNode) => void;
  onToggleExpand: (nodeId: string) => void;
  onFocusSubtree?: (node: MindNode) => void;
  onOpenLink?: (href: string, node: MindNode) => void;
  onToggleTodo?: (node: MindNode) => void;
  onNodeContextMenu?: (node: MindNode, evt: MouseEvent) => void;
  getInspectorAction?: (
    node: MindNode
  ) => { label: string; onClick: () => void } | null;
  onViewportChange?: (state: ViewportState) => void;
}

interface VisibleDomEntry {
  node: MindNode;
  el: HTMLElement;
  toggleBtn: HTMLButtonElement | null;
}

interface CollapseGhostNode {
  el: HTMLElement;
  relX: number;
  relY: number;
  w: number;
  h: number;
  direction: "right" | "left";
}

interface CollapseGhostEdge {
  d: string;
  depth: number;
  direction: "right" | "left";
}

interface PendingToggleAction {
  nodeId: string;
  expanding: boolean;
  anchorOldX: number;
  anchorOldCenterY: number;
  prevPanX: number;
  prevPanY: number;
  prevItems: Map<string, LayoutItem>;
  collapseGhosts?: {
    nodes: CollapseGhostNode[];
    edges: CollapseGhostEdge[];
  };
}

const SPACING_PRESETS: Record<
  Exclude<NodeSpacing, "custom">,
  { hGap: number; vGap: number }
> = {
  compact: { hGap: 48, vGap: 10 },
  normal: { hGap: 64, vGap: 18 },
  relaxed: { hGap: 88, vGap: 28 },
};

/**
 * 懒加载树形/平衡导图画布渲染器：
 * 先批量渲染可见节点 DOM 并测量真实宽高，再进行树形排版与 SVG 连线绘制，
 * 支持方向键/空格导航、主题配色、间距调节及本地离线导出 SVG/PNG。
 */
export class CanvasRenderer {
  private scale = 1;
  private panX = 40;
  private panY = 64;
  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartPanX = 0;
  private dragStartPanY = 0;

  private lastLayout: TreeLayoutResult | null = null;
  private lastViewport: HTMLElement | null = null;
  private lastStage: HTMLElement | null = null;
  private lastOptions: CanvasRenderOptions | null = null;
  private lastDomMap = new Map<string, HTMLElement>();
  private lastItemMap = new Map<string, LayoutItem>();
  private applyTransformFn: (() => void) | null = null;
  private inspectorComponent: Component | null = null;
  private lastInspectorNodeId: string | null = null;
  private viewportAnimTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingToggleAction: PendingToggleAction | null = null;
  private toggleAnimRafId: number | null = null;
  private toggleAnimCleanupTimer: ReturnType<typeof setTimeout> | null = null;
  private activeGhostLayer: HTMLElement | null = null;
  private pendingResizeObserver: ResizeObserver | null = null;
  private pendingRelayoutFrame: number | null = null;

  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;

  constructor() {
    this.onPointerMoveBound = this.handlePointerMove.bind(this);
    this.onPointerUpBound = this.handlePointerUp.bind(this);
    window.addEventListener("pointermove", this.onPointerMoveBound, {
      passive: true,
    });
    window.addEventListener("pointerup", this.onPointerUpBound);
  }

  destroy(): void {
    window.removeEventListener("pointermove", this.onPointerMoveBound);
    window.removeEventListener("pointerup", this.onPointerUpBound);
    this.cancelViewportAnimation();
    this.clearToggleAnimation();
    this.pendingToggleAction = null;
    this.clearPendingRelayout();
    this.clearInspector(this.lastViewport);
    this.lastLayout = null;
    this.lastViewport = null;
    this.lastStage = null;
    this.lastOptions = null;
    this.lastDomMap.clear();
    this.lastItemMap.clear();
    this.applyTransformFn = null;
  }

  private clearPendingRelayout(): void {
    if (this.pendingResizeObserver) {
      this.pendingResizeObserver.disconnect();
      this.pendingResizeObserver = null;
    }
    if (this.pendingRelayoutFrame !== null) {
      cancelAnimationFrame(this.pendingRelayoutFrame);
      this.pendingRelayoutFrame = null;
    }
  }

  /**
   * 当画布在隐藏态/零尺寸容器下触发渲染时，延迟到容器首次获得有效尺寸后重算布局与连线，
   * 避免 getBoundingClientRect() 返回 0×0 退化为 64×32 导致连线错位穿出根节点上下边框。
   */
  private scheduleRelayoutOnVisible(
    container: HTMLElement,
    viewport: HTMLElement,
    options: CanvasRenderOptions,
    retryDepth: number
  ): void {
    this.clearPendingRelayout();

    const triggerRelayout = () => {
      if (!container.isConnected || !viewport.isConnected) return;
      const rect = viewport.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this.clearPendingRelayout();
      container.empty();
      this.renderInternal(container, options, retryDepth + 1);
    };

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
            triggerRelayout();
            return;
          }
        }
      });
      observer.observe(viewport);
      this.pendingResizeObserver = observer;
    }

    // 若视口已具备尺寸但节点在当前帧尚未完成排版，补充下一帧重试（限制最大次数防死循环）
    const currentRect = viewport.getBoundingClientRect();
    if (currentRect.width > 0 && currentRect.height > 0 && retryDepth < 2) {
      this.pendingRelayoutFrame = requestAnimationFrame(() => {
        this.pendingRelayoutFrame = null;
        triggerRelayout();
      });
    }
  }

  private prefersReducedMotion(): boolean {
    return Boolean(
      typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    );
  }

  private clearToggleAnimation(): void {
    if (this.toggleAnimRafId !== null) {
      cancelAnimationFrame(this.toggleAnimRafId);
      this.toggleAnimRafId = null;
    }
    if (this.toggleAnimCleanupTimer !== null) {
      clearTimeout(this.toggleAnimCleanupTimer);
      this.toggleAnimCleanupTimer = null;
    }
    if (this.activeGhostLayer) {
      this.activeGhostLayer.remove();
      this.activeGhostLayer = null;
    }
  }

  /**
   * 在折叠/展开前记录点击节点的屏幕锚点、已有节点布局及折叠幽灵快照，
   * 使重排后被点击节点严格锁死在鼠标原位，同时让子节点沿父级方向伸缩、兄弟节点平滑让位。
   */
  private triggerToggleExpand(nodeId: string): void {
    const opts = this.lastOptions;
    if (!opts) return;

    const anchorItem = this.lastItemMap.get(nodeId);
    const isCurrentlyExpanded = opts.expandedIds.has(nodeId);

    if (anchorItem) {
      const prevItems = new Map<string, LayoutItem>(this.lastItemMap);
      const action: PendingToggleAction = {
        nodeId,
        expanding: !isCurrentlyExpanded,
        anchorOldX: anchorItem.x,
        anchorOldCenterY: anchorItem.y + anchorItem.h / 2,
        prevPanX: this.panX,
        prevPanY: this.panY,
        prevItems,
      };

      if (isCurrentlyExpanded && !this.prefersReducedMotion()) {
        const descendantIds = new Set<string>();
        const collectVisibleDescendants = (curr: MindNode): void => {
          for (const child of curr.children) {
            if (this.lastItemMap.has(child.id)) {
              descendantIds.add(child.id);
              collectVisibleDescendants(child);
            }
          }
        };
        collectVisibleDescendants(anchorItem.node);

        if (descendantIds.size > 0 && descendantIds.size <= 60) {
          const ghostNodes: CollapseGhostNode[] = [];
          for (const descId of descendantIds) {
            const descItem = this.lastItemMap.get(descId);
            const descEl = this.lastDomMap.get(descId);
            if (!descItem || !descEl) continue;
            const clone = descEl.cloneNode(true) as HTMLElement;
            clone.removeClass(
              "is-selected",
              "is-match",
              "is-active-match",
              "mms-node-pulse"
            );
            clone.addClass("mms-ghost-node");
            ghostNodes.push({
              el: clone,
              relX: descItem.x - anchorItem.x,
              relY: descItem.y - anchorItem.y,
              w: descItem.w,
              h: descItem.h,
              direction: descItem.direction,
            });
          }

          const ghostEdges: CollapseGhostEdge[] = [];
          if (this.lastLayout) {
            const lineStyle = opts.lineStyle ?? "bezier";
            for (const edge of this.lastLayout.edges) {
              if (!descendantIds.has(edge.toId)) continue;
              const toItem = this.lastItemMap.get(edge.toId);
              const x1 = edge.fromX - anchorItem.x;
              const y1 = edge.fromY - anchorItem.y;
              const x2 = edge.toX - anchorItem.x;
              const y2 = edge.toY - anchorItem.y;
              const mx = (x1 + x2) / 2;
              const d =
                lineStyle === "orthogonal"
                  ? `M ${x1} ${y1} L ${mx} ${y1} L ${mx} ${y2} L ${x2} ${y2}`
                  : `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
              ghostEdges.push({
                d,
                depth: edge.depth,
                direction: toItem?.direction ?? anchorItem.direction,
              });
            }
          }

          action.collapseGhosts = {
            nodes: ghostNodes,
            edges: ghostEdges,
          };
        }
      }

      this.pendingToggleAction = action;
    }

    opts.onToggleExpand(nodeId);
  }

  private cancelViewportAnimation(): void {
    if (this.viewportAnimTimer !== null) {
      clearTimeout(this.viewportAnimTimer);
      this.viewportAnimTimer = null;
    }
    this.lastStage?.removeClass("is-animating-viewport");
  }

  private applyAnimatedTransform(): void {
    if (!this.applyTransformFn) return;
    if (!this.lastStage) {
      this.applyTransformFn();
      return;
    }
    if (this.viewportAnimTimer !== null) {
      clearTimeout(this.viewportAnimTimer);
    }
    const stage = this.lastStage;
    stage.addClass("is-animating-viewport");
    this.applyTransformFn();
    this.viewportAnimTimer = setTimeout(() => {
      this.viewportAnimTimer = null;
      stage.removeClass("is-animating-viewport");
    }, 260);
  }

  private clearInspector(viewport?: HTMLElement | null): void {
    if (this.inspectorComponent) {
      this.inspectorComponent.unload();
      this.inspectorComponent = null;
    }
    this.lastInspectorNodeId = null;
    if (viewport) {
      viewport.querySelectorAll(".mms-inspector").forEach((el) => el.remove());
    }
  }

  resetViewport(): void {
    this.scale = 1;
    this.panX = 40;
    this.panY = 64;
  }

  /**
   * 动态计算顶部安全边距（自动避让顶部浮窗工具栏，含窄屏折行高度；嵌入式无顶栏时保持 36px）
   */
  private getTopSafeMargin(viewport: HTMLElement | null = this.lastViewport): number {
    if (!viewport) return 56;
    const root = viewport.closest(".mms-viewer-root");
    if (!root || root.classList.contains("mms-embedded-root")) {
      return 36;
    }
    const toolbar = root.querySelector(".mms-toolbar");
    if (toolbar) {
      const tRect = toolbar.getBoundingClientRect();
      const vRect = viewport.getBoundingClientRect();
      const covered = Math.max(0, tRect.bottom - vRect.top);
      if (covered > 0) {
        return Math.ceil(covered) + 14;
      }
    }
    return 56;
  }

  getViewportState(): ViewportState {
    return {
      scale: this.scale,
      panX: this.panX,
      panY: this.panY,
    };
  }

  setViewportState(state: ViewportState): void {
    const normalized = normalizeViewportState(state);
    if (!normalized) {
      this.resetViewport();
      return;
    }
    this.scale = normalized.scale;
    this.panX = normalized.panX;
    this.panY = normalized.panY;
    if (this.applyTransformFn) this.applyTransformFn();
  }

  private notifyViewportChange(): void {
    this.lastOptions?.onViewportChange?.(this.getViewportState());
  }

  fitToScreen(): void {
    if (!this.lastLayout || !this.lastViewport) return;
    const rect = this.lastViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const topMargin = this.getTopSafeMargin(this.lastViewport);
    const sideMargin = 30;
    const bottomMargin = 36;
    const availW = Math.max(rect.width - sideMargin * 2, 120);
    const availH = Math.max(rect.height - topMargin - bottomMargin, 100);

    const scaleX = availW / Math.max(this.lastLayout.width, 1);
    const scaleY = availH / Math.max(this.lastLayout.height, 1);
    this.scale = Math.min(1, Math.max(0.25, Math.min(scaleX, scaleY)));
    this.panX = Math.max(
      sideMargin,
      (rect.width - this.lastLayout.width * this.scale) / 2
    );
    this.panY = Math.max(
      topMargin,
      topMargin + (availH - this.lastLayout.height * this.scale) / 2
    );
    this.applyAnimatedTransform();
    this.notifyViewportChange();
  }

  render(container: HTMLElement, options: CanvasRenderOptions): void {
    this.renderInternal(container, options, 0);
  }

  private renderInternal(
    container: HTMLElement,
    options: CanvasRenderOptions,
    retryDepth: number
  ): void {
    const {
      rootTopic,
      expandedIds,
      selectedNodeId,
      nodeMap,
      searchMatches,
      searchMatchIdx,
      centerOnNodeId,
      layoutDirection = "right",
      lineStyle = "bezier",
      fontSize = 14,
      nodeMaxWidth = 320,
      nodeSpacing = "normal",
      customHGap = 64,
      customVGap = 18,
      colorTheme = "obsidian",
      showNoteBadge = false,
      onSelectNode,
      onToggleExpand,
      onFocusSubtree,
      onOpenLink,
      onToggleTodo,
      onNodeContextMenu,
      getInspectorAction,
    } = options;

    const hadPreviousLayout = this.lastLayout !== null;
    const prevInspectorNodeId = this.lastInspectorNodeId;
    const toggleAction = this.pendingToggleAction;
    this.pendingToggleAction = null;
    this.cancelViewportAnimation();
    this.clearToggleAnimation();
    this.clearPendingRelayout();
    this.clearInspector(this.lastViewport);
    this.lastOptions = options;
    this.lastDomMap.clear();
    this.lastItemMap.clear();

    const viewport = container.createDiv({ cls: "mms-canvas-viewport" });
    viewport.tabIndex = 0;

    // 隐藏态/未布局容器（如折叠边栏、后台标签页）下 getBoundingClientRect() 会返回 0×0，
    // 延迟至容器首次具备有效尺寸后再创建节点与排版，防止连线错位穿出根节点上下边框。
    const viewportRect = viewport.getBoundingClientRect();
    if (
      !container.isConnected ||
      viewportRect.width <= 0 ||
      viewportRect.height <= 0
    ) {
      this.lastLayout = null;
      this.lastViewport = viewport;
      this.lastStage = null;
      this.applyTransformFn = null;
      this.scheduleRelayoutOnVisible(container, viewport, options, retryDepth);
      return;
    }

    const stage = viewport.createDiv({ cls: "mms-canvas-stage" });
    stage.dataset.mmsTheme = colorTheme;
    stage.style.setProperty("--mms-node-font-size", `${fontSize}px`);
    stage.style.setProperty("--mms-node-max-width", `${nodeMaxWidth}px`);
    // 测量阶段给予充足横向空间，避免窄侧边栏导致节点意外折行
    stage.style.width = "4000px";

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "mms-edges-svg");
    stage.appendChild(svg);

    const matchSet = new Set(searchMatches);
    const activeMatchId =
      searchMatchIdx >= 0 ? searchMatches[searchMatchIdx] : null;

    // 1. 批量创建可见节点 DOM（仅遍历已展开路径，保持按需懒加载）
    const domEntries: VisibleDomEntry[] = [];
    const domEntryMap = new Map<string, VisibleDomEntry>();

    const collectAndCreate = (node: MindNode): void => {
      const isExpanded = expandedIds.has(node.id);
      const hasChildren = node.children.length > 0;
      const isSelected = node.id === selectedNodeId;
      const isMatch = matchSet.has(node.id);
      const isActiveMatch = node.id === activeMatchId;
      const labels = node.labels ?? [];
      const isExternal = Boolean(node.sourceFilePath);

      const el = stage.createDiv({
        cls: [
          "mms-node",
          `depth-${Math.min(node.depth, 4)}`,
          isExternal ? "mms-node-external" : "",
          isSelected ? "is-selected" : "",
          isMatch ? "is-match" : "",
          isActiveMatch ? "is-active-match" : "",
        ]
          .filter(Boolean)
          .join(" "),
      });

      const hasTodo = typeof node.checked === "boolean";
      const titleRow = el.createDiv({
        cls: hasTodo ? "mms-node-title has-todo" : "mms-node-title",
      });
      if (hasTodo) {
        createTodoCheckbox(titleRow, node, onToggleTodo);
      }
      const titleTextEl = titleRow.createSpan({
        cls:
          hasTodo && node.checked
            ? "mms-todo-text is-checked"
            : "mms-todo-text",
      });
      renderInlineMarkdown(titleTextEl, node.title);

      const showNoteTag = Boolean(showNoteBadge && node.notes);
      if (showNoteTag || node.href || labels.length > 0 || node.sourceFilePath) {
        const metaEl = el.createDiv({ cls: "mms-node-meta" });
        if (node.sourceFilePath) {
          metaEl.createSpan({
            cls: "mms-meta-tag mms-meta-external",
            text: `↗ ${formatExternalSourceName(node.sourceFilePath)}`,
            attr: { title: `来自外部笔记：${node.sourceFilePath}` },
          });
        }
        if (showNoteTag && node.notes) {
          const preview =
            node.notes.length > 120
              ? `${node.notes.slice(0, 120)}...`
              : node.notes;
          metaEl.createSpan({
            cls: "mms-meta-tag",
            text: "备注",
            attr: { title: preview },
          });
        }
        if (node.href) {
          const linkBtn = metaEl.createEl("button", {
            cls: "mms-meta-tag mms-meta-link-btn",
            text: "↗ 链接",
            title: node.href,
          });
          linkBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (onOpenLink && node.href) {
              onOpenLink(node.href, node);
            } else if (node.href) {
              window.open(node.href, "_blank", "noopener");
            }
          });
        }
        for (const lb of labels.slice(0, 2)) {
          metaEl.createSpan({ cls: "mms-meta-tag", text: lb });
        }
      }

      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.dragMoved) return;
        viewport.focus({ preventScroll: true });
        this.selectNodeVisual(node.id);
        onSelectNode(node);
        this.renderInspector(
          viewport,
          node,
          onFocusSubtree,
          onOpenLink,
          getInspectorAction
        );
      });

      if (onNodeContextMenu) {
        el.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.selectNodeVisual(node.id);
          onSelectNode(node);
          onNodeContextMenu(node, e);
        });
      }

      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (!hasChildren) {
          if (onOpenLink && node.href) {
            onOpenLink(node.href, node);
          }
          return;
        }
        this.triggerToggleExpand(node.id);
      });

      let toggleBtn: HTMLButtonElement | null = null;
      if (hasChildren) {
        toggleBtn = el.createEl("button", {
          cls: `mms-toggle-pill is-right ${isExpanded ? "is-expanded" : ""}`,
          text: isExpanded ? "−" : `+${node.children.length}`,
          title: isExpanded
            ? "折叠子节点"
            : `展开 ${node.children.length} 个子节点`,
        });
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.triggerToggleExpand(node.id);
        });
      }

      const entry: VisibleDomEntry = { node, el, toggleBtn };
      domEntries.push(entry);
      domEntryMap.set(node.id, entry);
      this.lastDomMap.set(node.id, el);

      if (isExpanded) {
        for (const child of node.children) {
          collectAndCreate(child);
        }
      }
    };

    collectAndCreate(rootTopic);

    // 2. 单次批量读取所有可见节点的真实渲染尺寸（精确浮点向上取整，防止二次折行）
    const sizeMap = new Map<string, NodeSize>();
    let hasZeroMeasurement = false;
    for (const entry of domEntries) {
      const rect = entry.el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        hasZeroMeasurement = true;
      }
      sizeMap.set(entry.node.id, {
        w: Math.max(Math.ceil(rect.width), 64),
        h: Math.max(Math.ceil(rect.height), 32),
      });
    }

    if (hasZeroMeasurement && retryDepth < 2) {
      this.lastLayout = null;
      this.lastViewport = viewport;
      this.lastStage = null;
      this.applyTransformFn = null;
      this.scheduleRelayoutOnVisible(container, viewport, options, retryDepth);
      return;
    }

    // 3. 基于真实尺寸计算树形布局
    const layout = this.computeTreeLayout(
      rootTopic,
      expandedIds,
      sizeMap,
      layoutDirection,
      nodeSpacing,
      customHGap,
      customVGap
    );

    // 4. 批量写入坐标并更新折叠按钮左右侧定位
    let centerTargetItem: LayoutItem | null = null;
    for (const item of layout.items) {
      this.lastItemMap.set(item.node.id, item);
      if (centerOnNodeId && item.node.id === centerOnNodeId) {
        centerTargetItem = item;
      }
      const entry = domEntryMap.get(item.node.id);
      if (!entry) continue;
      entry.el.style.left = `${item.x}px`;
      entry.el.style.top = `${item.y}px`;

      if (entry.toggleBtn && item.node.depth > 0 && item.direction === "left") {
        entry.toggleBtn.removeClass("is-right");
        entry.toggleBtn.addClass("is-left");
      }
    }

    // 5. 更新舞台尺寸并按真实节点中心高度绘制 SVG 连线
    stage.style.width = `${layout.width}px`;
    stage.style.height = `${layout.height}px`;
    svg.setAttribute("width", String(layout.width));
    svg.setAttribute("height", String(layout.height));
    const edgeEntries: Array<{ edge: LayoutEdge; path: SVGPathElement }> = [];
    for (const edge of layout.edges) {
      const path = document.createElementNS(svgNS, "path");
      const x1 = edge.fromX;
      const y1 = edge.fromY;
      const x2 = edge.toX;
      const y2 = edge.toY;
      const mx = (x1 + x2) / 2;
      const d =
        lineStyle === "orthogonal"
          ? `M ${x1} ${y1} L ${mx} ${y1} L ${mx} ${y2} L ${x2} ${y2}`
          : `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
      path.setAttribute("d", d);
      path.setAttribute("class", `mms-edge depth-${Math.min(edge.depth, 4)}`);
      svg.appendChild(path);
      edgeEntries.push({ edge, path });
    }

    // 5b. 节点折叠/展开：先锁定点击节点原位，再按需智能平推保证子节点/父节点舒适入镜（绝不擅改缩放，原有节点绝不闪烁）
    let anchorViewportCompensated = false;
    let smartPanTarget: { panX: number; panY: number } | null = null;
    const anchorNewItem = toggleAction
      ? this.lastItemMap.get(toggleAction.nodeId) ?? null
      : null;

    if (toggleAction && anchorNewItem && !centerTargetItem) {
      const newCenterY = anchorNewItem.y + anchorNewItem.h / 2;
      const shiftX = toggleAction.anchorOldX - anchorNewItem.x;
      const shiftY = toggleAction.anchorOldCenterY - newCenterY;
      const anchoredPanX = toggleAction.prevPanX + shiftX * this.scale;
      const anchoredPanY = toggleAction.prevPanY + shiftY * this.scale;

      this.panX = anchoredPanX;
      this.panY = anchoredPanY;
      anchorViewportCompensated = true;

      const desiredPan = this.computeSmartToggleViewport(
        toggleAction.expanding,
        anchorNewItem,
        layout,
        viewport,
        viewportRect.width,
        viewportRect.height,
        anchoredPanX,
        anchoredPanY
      );
      const needsSmartPan =
        Math.abs(desiredPan.panX - anchoredPanX) > 1 ||
        Math.abs(desiredPan.panY - anchoredPanY) > 1;

      if (needsSmartPan) {
        if (this.prefersReducedMotion()) {
          this.panX = desiredPan.panX;
          this.panY = desiredPan.panY;
        } else {
          smartPanTarget = desiredPan;
        }
      }

      if (!this.prefersReducedMotion() && domEntries.length <= 150) {
        const panDeltaStageX = (toggleAction.prevPanX - anchoredPanX) / this.scale;
        const panDeltaStageY = (toggleAction.prevPanY - anchoredPanY) / this.scale;
        const pendingSmartPan = smartPanTarget;
        this.playToggleBranchAnimation(
          stage,
          svgNS,
          toggleAction,
          anchorNewItem,
          layout.items,
          domEntryMap,
          edgeEntries,
          panDeltaStageX,
          panDeltaStageY,
          pendingSmartPan
            ? () => {
                if (
                  !viewport.isConnected ||
                  this.lastStage !== stage ||
                  this.isDragging
                ) {
                  return;
                }
                this.panX = pendingSmartPan.panX;
                this.panY = pendingSmartPan.panY;
                this.applyAnimatedTransform();
                this.notifyViewportChange();
              }
            : undefined
        );
        // 若已有分支动画托管同一帧 rAF，则无需重复调度视口平移
        if (this.toggleAnimRafId !== null) {
          smartPanTarget = null;
        }
      }
    }

    if (centerTargetItem) {
      domEntryMap.get(centerTargetItem.node.id)?.el.addClass("mms-node-pulse");
    }

    const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;
    if (
      selectedNode &&
      (selectedNode.notes ||
        selectedNode.href ||
        (selectedNode.labels && selectedNode.labels.length > 0))
    ) {
      this.renderInspector(
        viewport,
        selectedNode,
        onFocusSubtree,
        onOpenLink,
        getInspectorAction,
        prevInspectorNodeId !== selectedNode.id
      );
    }

    // 左下角缩放栏
    const zoomBar = viewport.createDiv({ cls: "mms-zoom-bar" });
    const zoomOutBtn = zoomBar.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "−",
      title: "缩小画布",
    });
    const zoomLabel = zoomBar.createSpan({
      cls: "mms-zoom-label",
      text: `${Math.round(this.scale * 100)}%`,
    });
    const zoomInBtn = zoomBar.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "+",
      title: "放大画布",
    });

    const applyTransform = () => {
      stage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
      zoomLabel.setText(`${Math.round(this.scale * 100)}%`);
    };

    zoomOutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.scale = Math.max(0.2, this.scale - 0.15);
      this.applyAnimatedTransform();
      this.notifyViewportChange();
    });
    zoomInBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.scale = Math.min(2.5, this.scale + 0.15);
      this.applyAnimatedTransform();
      this.notifyViewportChange();
    });

    viewport.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target.closest("button, a, input, .mms-inspector, .mms-todo-checkbox")
      ) {
        return;
      }
      this.cancelViewportAnimation();
      viewport.focus({ preventScroll: true });
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragStartPanX = this.panX;
      this.dragStartPanY = this.panY;
      viewport.addClass("is-dragging");
    });

    viewport.addEventListener("keydown", (e) => {
      this.handleCanvasKeyDown(e);
    });

    viewport.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.cancelViewportAnimation();
        const rect = viewport.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        if (e.ctrlKey || (Math.abs(e.deltaY) > 0 && !e.shiftKey)) {
          const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
          const nextScale = Math.min(
            2.5,
            Math.max(0.2, this.scale * zoomFactor)
          );
          const ratio = nextScale / this.scale;
          this.panX = mouseX - (mouseX - this.panX) * ratio;
          this.panY = mouseY - (mouseY - this.panY) * ratio;
          this.scale = nextScale;
        } else {
          this.panX -= e.deltaX || e.deltaY;
        }
        applyTransform();
        this.notifyViewportChange();
      },
      { passive: false }
    );

    this.lastLayout = layout;
    this.lastViewport = viewport;
    this.lastStage = stage;
    this.applyTransformFn = applyTransform;

    if (centerTargetItem) {
      const targetItem = centerTargetItem;
      if (hadPreviousLayout) {
        applyTransform();
      }
      requestAnimationFrame(() => {
        if (!viewport.isConnected || this.lastStage !== stage) return;
        const rect = viewport.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.panX =
            rect.width / 2 - (targetItem.x + targetItem.w / 2) * this.scale;
          this.panY =
            rect.height / 2 - (targetItem.y + targetItem.h / 2) * this.scale;
        }
        if (hadPreviousLayout) {
          this.applyAnimatedTransform();
        } else {
          applyTransform();
        }
        this.notifyViewportChange();
      });
    } else {
      applyTransform();
      if (smartPanTarget) {
        const nextPan = smartPanTarget;
        void stage.offsetWidth;
        this.toggleAnimRafId = requestAnimationFrame(() => {
          this.toggleAnimRafId = null;
          if (!viewport.isConnected || this.lastStage !== stage || this.isDragging) {
            return;
          }
          this.panX = nextPan.panX;
          this.panY = nextPan.panY;
          this.applyAnimatedTransform();
          this.notifyViewportChange();
        });
      } else if (anchorViewportCompensated) {
        this.notifyViewportChange();
      }
    }
  }

  /**
   * 导出当前已展开的导图画布为纯本地 SVG 文件
   */
  exportSvg(filenameBase: string): void {
    const svgString = this.buildStandaloneSvg();
    if (!svgString) {
      new Notice("当前没有可导出的导图画布");
      return;
    }
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    this.triggerDownload(blob, `${sanitizeFilename(filenameBase)}.svg`);
    new Notice("已导出 SVG 导图");
  }

  /**
   * 导出当前已展开的导图画布为纯本地高清 PNG 图片（2x）
   */
  async exportPng(filenameBase: string): Promise<void> {
    const svgString = this.buildStandaloneSvg();
    if (!svgString || !this.lastLayout) {
      new Notice("当前没有可导出的导图画布");
      return;
    }

    const { width, height } = this.lastLayout;
    const pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 2));
    const maxDim = 8192;
    const safeRatio = Math.min(
      pixelRatio,
      maxDim / Math.max(width, 1),
      maxDim / Math.max(height, 1)
    );

    const svgBlob = new Blob([svgString], {
      type: "image/svg+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("SVG 渲染为图片失败"));
        image.src = url;
      });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * safeRatio));
      canvas.height = Math.max(1, Math.round(height * safeRatio));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("无法创建 Canvas 2D 上下文");

      ctx.scale(safeRatio, safeRatio);
      ctx.drawImage(img, 0, 0, width, height);

      const pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("PNG 编码失败"));
        }, "image/png");
      });
      this.triggerDownload(pngBlob, `${sanitizeFilename(filenameBase)}.png`);
      new Notice("已导出 PNG 导图");
    } catch (err) {
      new Notice(
        `导出 PNG 失败：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private buildStandaloneSvg(): string | null {
    if (!this.lastLayout || !this.lastViewport || !this.lastStage) return null;

    const layout = this.lastLayout;
    const lineStyle = this.lastOptions?.lineStyle ?? "bezier";
    const viewportStyle = getComputedStyle(this.lastViewport);
    const bgColor = viewportStyle.backgroundColor || "#ffffff";

    const stageSvg = this.lastStage.querySelector(".mms-edges-svg");
    const edgePaths = stageSvg
      ? Array.from(stageSvg.querySelectorAll("path.mms-edge"))
      : [];

    const edgeMarkup = layout.edges
      .map((edge, idx) => {
        const mx = (edge.fromX + edge.toX) / 2;
        const d =
          lineStyle === "orthogonal"
            ? `M ${edge.fromX} ${edge.fromY} L ${mx} ${edge.fromY} L ${mx} ${edge.toY} L ${edge.toX} ${edge.toY}`
            : `M ${edge.fromX} ${edge.fromY} C ${mx} ${edge.fromY}, ${mx} ${edge.toY}, ${edge.toX} ${edge.toY}`;
        const domEdge = edgePaths[idx];
        const cs = domEdge ? getComputedStyle(domEdge) : null;
        const stroke = cs?.stroke || "#888888";
        const strokeWidth = cs?.strokeWidth || "1.8px";
        const opacity = cs?.opacity || "0.8";
        return `<path d="${d}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${escapeXml(strokeWidth)}" opacity="${escapeXml(opacity)}" />`;
      })
      .join("\n");

    const measureCanvas = document.createElement("canvas");
    const measureCtx = measureCanvas.getContext("2d");

    const nodeMarkup = layout.items
      .map((item) => {
        const el = this.lastDomMap.get(item.node.id);
        const cs = el ? getComputedStyle(el) : null;
        const fill = cs?.backgroundColor || "#ffffff";
        const stroke = cs?.borderColor || "#cccccc";
        const textEl = el?.querySelector(".mms-node-title");
        const tcs = textEl ? getComputedStyle(textEl) : cs;
        const textColor = tcs?.color || "#222222";
        const fontSizePx = parseFloat(tcs?.fontSize || "14") || 14;
        const fontWeight = tcs?.fontWeight || "400";
        const fontFamily = tcs?.fontFamily || "sans-serif";
        const radius = item.node.depth === 0 ? 10 : 8;

        const segments: InlineSegment[] = [];
        if (typeof item.node.checked === "boolean") {
          segments.push({
            text: item.node.checked ? "☑ " : "☐ ",
            style: {},
          });
        }
        segments.push(...tokenizeInlineMarkdown(item.node.title));
        const maxTextW = Math.max(40, item.w - 26);

        const lines = wrapStyledLines(
          segments,
          maxTextW,
          measureCtx,
          fontSizePx,
          fontWeight,
          fontFamily
        );
        const lineHeight = fontSizePx * 1.45;
        const totalTextH = lines.length * lineHeight;
        const startY =
          item.y + Math.max(10, (item.h - totalTextH) / 2) + fontSizePx * 0.9;

        const textElements = lines
          .map((lineSegs, i) => {
            const y = (startY + i * lineHeight).toFixed(1);
            const tspans = lineSegs
              .map((seg) => {
                const attrs: string[] = [];
                if (seg.style.bold) attrs.push(`font-weight="700"`);
                if (seg.style.italic) attrs.push(`font-style="italic"`);
                if (seg.style.strike) attrs.push(`text-decoration="line-through"`);
                if (seg.style.code) attrs.push(`font-family="monospace"`);
                const attrStr = attrs.length > 0 ? ` ${attrs.join(" ")}` : "";
                return `<tspan${attrStr}>${escapeXml(seg.text)}</tspan>`;
              })
              .join("");
            return `<text x="${item.x + 12}" y="${y}" font-family="${escapeXml(fontFamily)}" font-size="${fontSizePx}" font-weight="${escapeXml(fontWeight)}" fill="${escapeXml(textColor)}">${tspans}</text>`;
          })
          .join("\n  ");

        const leftAccent =
          item.node.depth === 1 || item.node.depth === 2
            ? `<rect x="${item.x}" y="${item.y}" width="${item.node.depth === 1 ? 3 : 2.5}" height="${item.h}" rx="1.5" fill="${escapeXml(cs?.borderLeftColor || stroke)}" />`
            : "";

        return `<g>
  <rect x="${item.x}" y="${item.y}" width="${item.w}" height="${item.h}" rx="${radius}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="1" />
  ${leftAccent}
  ${textElements}
</g>`;
      })
      .join("\n");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
  <rect width="100%" height="100%" fill="${escapeXml(bgColor)}" />
  ${edgeMarkup}
  ${nodeMarkup}
</svg>`;
  }

  private triggerDownload(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private selectNodeVisual(nodeId: string): void {
    if (!this.lastStage) return;
    this.lastStage
      .querySelectorAll(".mms-node.is-selected")
      .forEach((n) => n.removeClass("is-selected"));
    const el = this.lastDomMap.get(nodeId);
    if (el) el.addClass("is-selected");
    if (this.lastOptions) {
      this.lastOptions.selectedNodeId = nodeId;
    }
  }

  private ensureItemVisible(item: LayoutItem): void {
    if (!this.lastViewport || !this.applyTransformFn) return;
    const rect = this.lastViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const screenLeft = item.x * this.scale + this.panX;
    const screenRight = (item.x + item.w) * this.scale + this.panX;
    const screenTop = item.y * this.scale + this.panY;
    const screenBottom = (item.y + item.h) * this.scale + this.panY;
    const margin = 48;
    const topMargin = Math.max(margin, this.getTopSafeMargin(this.lastViewport));

    let changed = false;
    if (screenLeft < margin) {
      this.panX += margin - screenLeft;
      changed = true;
    } else if (screenRight > rect.width - margin) {
      this.panX -= screenRight - (rect.width - margin);
      changed = true;
    }

    if (screenTop < topMargin) {
      this.panY += topMargin - screenTop;
      changed = true;
    } else if (screenBottom > rect.height - margin) {
      this.panY -= screenBottom - (rect.height - margin);
      changed = true;
    }

    if (changed) {
      this.applyAnimatedTransform();
      this.notifyViewportChange();
    }
  }

  private handleCanvasKeyDown(e: KeyboardEvent): void {
    const opts = this.lastOptions;
    if (!opts) return;

    const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
    if (
      activeTag === "INPUT" ||
      activeTag === "TEXTAREA" ||
      activeTag === "SELECT"
    ) {
      return;
    }

    const keys = [
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Enter",
      " ",
    ];
    if (!keys.includes(e.key)) return;

    const currentId = opts.selectedNodeId ?? opts.rootTopic.id;
    const currentNode = opts.nodeMap.get(currentId) ?? opts.rootTopic;
    const currentItem = this.lastItemMap.get(currentNode.id);

    if (e.key === " " || e.key === "Enter") {
      if (currentNode.children.length > 0) {
        e.preventDefault();
        this.triggerToggleExpand(currentNode.id);
      }
      return;
    }

    let nextNode: MindNode | null = null;
    const isLeftBranch =
      currentNode.depth > 0 && currentItem?.direction === "left";

    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const goingDeeper =
        currentNode.depth === 0
          ? e.key === "ArrowRight" || opts.layoutDirection === "balanced"
          : isLeftBranch
            ? e.key === "ArrowLeft"
            : e.key === "ArrowRight";

      if (goingDeeper) {
        if (currentNode.depth === 0 && opts.layoutDirection === "balanced") {
          // 根节点在左右平衡布局下，左右方向键分别优先进对应侧的第一个子节点
          const sideDir = e.key === "ArrowLeft" ? "left" : "right";
          if (!opts.expandedIds.has(currentNode.id) && currentNode.children.length > 0) {
            this.triggerToggleExpand(currentNode.id);
            return;
          }
          const sideMatch = currentNode.children.find(
            (c) => this.lastItemMap.get(c.id)?.direction === sideDir
          );
          nextNode = sideMatch ?? currentNode.children[0] ?? null;
        } else if (currentNode.children.length > 0) {
          if (!opts.expandedIds.has(currentNode.id)) {
            this.triggerToggleExpand(currentNode.id);
            return;
          }
          nextNode = currentNode.children[0] ?? null;
        }
      } else if (currentNode.parentId) {
        nextNode = opts.nodeMap.get(currentNode.parentId) ?? null;
      }
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      if (currentNode.parentId) {
        const parent = opts.nodeMap.get(currentNode.parentId);
        if (parent) {
          // 在平衡布局中仅在同侧兄弟间按垂直坐标切换
          const siblings = parent.children.filter((c) => {
            if (parent.depth !== 0) return true;
            return (
              this.lastItemMap.get(c.id)?.direction === currentItem?.direction
            );
          });
          const idx = siblings.findIndex((c) => c.id === currentNode.id);
          if (idx >= 0) {
            const delta = e.key === "ArrowUp" ? -1 : 1;
            const nextIdx = (idx + delta + siblings.length) % siblings.length;
            nextNode = siblings[nextIdx] ?? null;
          }
        }
      }
    }

    if (nextNode && nextNode.id !== currentNode.id) {
      this.selectNodeVisual(nextNode.id);
      opts.onSelectNode(nextNode);
      if (this.lastViewport) {
        this.renderInspector(
          this.lastViewport,
          nextNode,
          opts.onFocusSubtree,
          opts.onOpenLink,
          opts.getInspectorAction
        );
      }
      const nextItem = this.lastItemMap.get(nextNode.id);
      if (nextItem) {
        this.ensureItemVisible(nextItem);
      }
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isDragging) return;
    const dx = e.clientX - this.dragStartX;
    const dy = e.clientY - this.dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      this.dragMoved = true;
    }
    this.panX = this.dragStartPanX + dx;
    this.panY = this.dragStartPanY + dy;
    if (this.applyTransformFn) this.applyTransformFn();
  }

  private handlePointerUp(): void {
    if (!this.isDragging) return;
    this.isDragging = false;
    if (this.lastViewport) {
      this.lastViewport.removeClass("is-dragging");
    }
    if (this.dragMoved) {
      this.notifyViewportChange();
    }
    setTimeout(() => {
      this.dragMoved = false;
    }, 0);
  }

  private computeTreeLayout(
    rootTopic: MindNode,
    expandedIds: Set<string>,
    sizeMap: Map<string, NodeSize>,
    layoutDirection: LayoutDirection,
    nodeSpacing: NodeSpacing,
    customHGap = 64,
    customVGap = 18
  ): TreeLayoutResult {
    const { hGap, vGap } =
      nodeSpacing === "custom"
        ? {
            hGap: Math.max(44, Math.min(160, customHGap)),
            vGap: Math.max(8, Math.min(64, customVGap)),
          }
        : (SPACING_PRESETS[nodeSpacing] ?? SPACING_PRESETS.normal);
    const pad = 40;

    interface MeasuredNode {
      node: MindNode;
      w: number;
      h: number;
      subtreeH: number;
      children: MeasuredNode[];
    }

    const buildMeasure = (node: MindNode): MeasuredNode => {
      const size = sizeMap.get(node.id) ?? { w: 120, h: 36 };
      const isExpanded = expandedIds.has(node.id);
      const visibleChildren = isExpanded ? node.children.map(buildMeasure) : [];

      let subtreeH = size.h;
      if (visibleChildren.length > 0) {
        subtreeH =
          visibleChildren.reduce((sum, c) => sum + c.subtreeH, 0) +
          vGap * (visibleChildren.length - 1);
        subtreeH = Math.max(subtreeH, size.h);
      }
      return {
        node,
        w: size.w,
        h: size.h,
        subtreeH,
        children: visibleChildren,
      };
    };

    const rootM = buildMeasure(rootTopic);
    const items: LayoutItem[] = [];
    const edges: LayoutEdge[] = [];

    const placeSubtree = (
      m: MeasuredNode,
      x: number,
      topY: number,
      dir: "right" | "left"
    ): void => {
      const nodeY = topY + (m.subtreeH - m.h) / 2;
      items.push({ node: m.node, x, y: nodeY, w: m.w, h: m.h, direction: dir });

      if (m.children.length > 0) {
        const totalChildrenH =
          m.children.reduce((sum, c) => sum + c.subtreeH, 0) +
          vGap * (m.children.length - 1);
        let childY = topY + (m.subtreeH - totalChildrenH) / 2;

        for (const c of m.children) {
          const childPlacedY = childY + (c.subtreeH - c.h) / 2;
          const childX = dir === "right" ? x + m.w + hGap : x - hGap - c.w;
          edges.push({
            fromId: m.node.id,
            toId: c.node.id,
            fromX: dir === "right" ? x + m.w : x,
            fromY: nodeY + m.h / 2,
            toX: dir === "right" ? childX : childX + c.w,
            toY: childPlacedY + c.h / 2,
            depth: c.node.depth,
          });
          placeSubtree(c, childX, childY, dir);
          childY += c.subtreeH + vGap;
        }
      }
    };

    if (layoutDirection === "right" || rootM.children.length <= 1) {
      placeSubtree(rootM, pad, pad, "right");
    } else {
      const rightChildren: MeasuredNode[] = [];
      const leftChildren: MeasuredNode[] = [];
      let rightH = 0;
      let leftH = 0;

      for (const child of rootM.children) {
        if (rightH <= leftH) {
          rightChildren.push(child);
          rightH += (rightChildren.length > 1 ? vGap : 0) + child.subtreeH;
        } else {
          leftChildren.push(child);
          leftH += (leftChildren.length > 1 ? vGap : 0) + child.subtreeH;
        }
      }

      const maxSideH = Math.max(rootM.h, rightH, leftH);
      const rootY = (maxSideH - rootM.h) / 2;
      items.push({
        node: rootM.node,
        x: 0,
        y: rootY,
        w: rootM.w,
        h: rootM.h,
        direction: "right",
      });

      let rY = (maxSideH - rightH) / 2;
      for (const c of rightChildren) {
        const childPlacedY = rY + (c.subtreeH - c.h) / 2;
        const childX = rootM.w + hGap;
        edges.push({
          fromId: rootM.node.id,
          toId: c.node.id,
          fromX: rootM.w,
          fromY: rootY + rootM.h / 2,
          toX: childX,
          toY: childPlacedY + c.h / 2,
          depth: c.node.depth,
        });
        placeSubtree(c, childX, rY, "right");
        rY += c.subtreeH + vGap;
      }

      let lY = (maxSideH - leftH) / 2;
      for (const c of leftChildren) {
        const childPlacedY = lY + (c.subtreeH - c.h) / 2;
        const childX = -hGap - c.w;
        edges.push({
          fromId: rootM.node.id,
          toId: c.node.id,
          fromX: 0,
          fromY: rootY + rootM.h / 2,
          toX: childX + c.w,
          toY: childPlacedY + c.h / 2,
          depth: c.node.depth,
        });
        placeSubtree(c, childX, lY, "left");
        lY += c.subtreeH + vGap;
      }
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of items) {
      minX = Math.min(minX, item.x);
      minY = Math.min(minY, item.y);
      maxX = Math.max(maxX, item.x + item.w);
      maxY = Math.max(maxY, item.y + item.h);
    }
    const shiftX = pad - minX;
    const shiftY = pad - minY;
    for (const item of items) {
      item.x += shiftX;
      item.y += shiftY;
    }
    for (const edge of edges) {
      edge.fromX += shiftX;
      edge.fromY += shiftY;
      edge.toX += shiftX;
      edge.toY += shiftY;
    }

    return {
      items,
      edges,
      width: maxX - minX + pad * 2,
      height: maxY - minY + pad * 2,
    };
  }

  /**
   * 计算折叠/展开后的按需智能入镜视口坐标（绝不修改当前缩放比例 scale）：
   * - 展开时：若直接子节点已全部在视口内则原地不动；若溢屏但放得下则最小距离平滑平移完整露出；
   *   若子节点总高度超出视口高度，则将最上方第一个子节点对齐至上可视边界（留 36px 边距）。
   * - 折叠时：若父节点仍在舒适区内且导图未大面积漂出视口则原地不动；否则平滑带回视口舒适位置。
   */
  private computeSmartToggleViewport(
    expanding: boolean,
    anchorItem: LayoutItem,
    layout: TreeLayoutResult,
    viewport: HTMLElement,
    vw: number,
    vh: number,
    anchoredPanX: number,
    anchoredPanY: number
  ): { panX: number; panY: number } {
    const margin = 36;
    const topMargin = this.getTopSafeMargin(viewport);
    const bottomMargin = 44;
    const s = this.scale;
    const availW = Math.max(vw - margin * 2, 120);
    const availH = Math.max(vh - topMargin - bottomMargin, 100);

    let targetPanX = anchoredPanX;
    let targetPanY = anchoredPanY;

    if (expanding) {
      const directChildren: LayoutItem[] = [];
      for (const child of anchorItem.node.children) {
        const ci = this.lastItemMap.get(child.id);
        if (ci) directChildren.push(ci);
      }
      if (directChildren.length === 0) {
        return { panX: anchoredPanX, panY: anchoredPanY };
      }

      let childMinX = Infinity;
      let childMaxX = -Infinity;
      let childMinY = Infinity;
      let childMaxY = -Infinity;
      for (const c of directChildren) {
        childMinX = Math.min(childMinX, c.x);
        childMaxX = Math.max(childMaxX, c.x + c.w);
        childMinY = Math.min(childMinY, c.y);
        childMaxY = Math.max(childMaxY, c.y + c.h);
      }

      const groupMinX = Math.min(anchorItem.x, childMinX);
      const groupMaxX = Math.max(anchorItem.x + anchorItem.w, childMaxX);

      const childScreenMinX = anchoredPanX + childMinX * s;
      const childScreenMaxX = anchoredPanX + childMaxX * s;
      const childScreenMinY = anchoredPanY + childMinY * s;
      const childScreenMaxY = anchoredPanY + childMaxY * s;
      const childScreenW = childScreenMaxX - childScreenMinX;
      const childScreenH = childScreenMaxY - childScreenMinY;

      const groupScreenMinX = anchoredPanX + groupMinX * s;
      const groupScreenMaxX = anchoredPanX + groupMaxX * s;
      const groupScreenW = groupScreenMaxX - groupScreenMinX;

      // 纵向：已在视口内则不动；放得下则最小平移完整入镜；超长分支则首个子节点对齐上边界（自动避让顶栏浮窗）
      if (childScreenMinY < topMargin || childScreenMaxY > vh - bottomMargin) {
        if (childScreenH <= availH) {
          if (childScreenMinY < topMargin) {
            targetPanY = anchoredPanY + (topMargin - childScreenMinY);
          } else if (childScreenMaxY > vh - bottomMargin) {
            targetPanY = anchoredPanY - (childScreenMaxY - (vh - bottomMargin));
          }
        } else {
          targetPanY = topMargin - childMinY * s;
        }
      }

      // 横向：已在视口内则不动；优先同时容纳父子，放不下则优先保证子节点可见
      if (childScreenMinX < margin || childScreenMaxX > vw - margin) {
        if (groupScreenW <= availW) {
          if (groupScreenMinX < margin) {
            targetPanX = anchoredPanX + (margin - groupScreenMinX);
          } else if (groupScreenMaxX > vw - margin) {
            targetPanX = anchoredPanX - (groupScreenMaxX - (vw - margin));
          }
        } else if (childScreenW <= availW) {
          if (childScreenMinX < margin) {
            targetPanX = anchoredPanX + (margin - childScreenMinX);
          } else if (childScreenMaxX > vw - margin) {
            targetPanX = anchoredPanX - (childScreenMaxX - (vw - margin));
          }
        } else {
          const primaryDir = directChildren[0]?.direction ?? anchorItem.direction;
          targetPanX =
            primaryDir === "left"
              ? vw - margin - childMaxX * s
              : margin - childMinX * s;
        }
      }

      return { panX: targetPanX, panY: targetPanY };
    }

    // 折叠时：先检查父节点是否越界，再检查整棵剩余导图是否因大幅收缩而漂离视口中心
    const pMinX = anchoredPanX + anchorItem.x * s;
    const pMaxX = anchoredPanX + (anchorItem.x + anchorItem.w) * s;
    const pMinY = anchoredPanY + anchorItem.y * s;
    const pMaxY = anchoredPanY + (anchorItem.y + anchorItem.h) * s;

    const treeScreenMinX = anchoredPanX;
    const treeScreenMaxX = anchoredPanX + layout.width * s;
    const treeScreenMinY = anchoredPanY;
    const treeScreenMaxY = anchoredPanY + layout.height * s;

    const treeMostlyOffscreen =
      treeScreenMaxY < vh * 0.28 ||
      treeScreenMinY > vh * 0.72 ||
      treeScreenMaxX < vw * 0.28 ||
      treeScreenMinX > vw * 0.72;

    if (treeMostlyOffscreen) {
      targetPanX = vw / 2 - (anchorItem.x + anchorItem.w / 2) * s;
      targetPanY =
        topMargin + (availH - anchorItem.h * s) / 2 - anchorItem.y * s;
      return { panX: targetPanX, panY: targetPanY };
    }

    if (pMinX < margin) {
      targetPanX = anchoredPanX + (margin - pMinX);
    } else if (pMaxX > vw - margin) {
      targetPanX = anchoredPanX - (pMaxX - (vw - margin));
    }

    if (pMinY < topMargin) {
      targetPanY = anchoredPanY + (topMargin - pMinY);
    } else if (pMaxY > vh - bottomMargin) {
      targetPanY = anchoredPanY - (pMaxY - (vh - bottomMargin));
    }

    return { panX: targetPanX, panY: targetPanY };
  }

  /**
   * 执行分支折叠/展开物理动画：
   * - 原有兄弟节点使用 FLIP 从旧屏幕位置平滑让位/回拢（opacity 恒为 1，绝不闪烁）；
   * - 新展开子树节点与连线从父节点对应方向边缘伸缩长出；
   * - 被折叠子树通过轻量幽灵层沿对应方向缩回父节点边缘后销毁。
   */
  private playToggleBranchAnimation(
    stage: HTMLElement,
    svgNS: "http://www.w3.org/2000/svg",
    action: PendingToggleAction,
    anchorItem: LayoutItem,
    layoutItems: LayoutItem[],
    domEntryMap: Map<string, VisibleDomEntry>,
    edgeEntries: Array<{ edge: LayoutEdge; path: SVGPathElement }>,
    panDeltaStageX: number,
    panDeltaStageY: number,
    onAnimateFrame?: () => void
  ): void {
    const easeExpand = "cubic-bezier(0.22, 1, 0.36, 1)";
    const easeCollapse = "cubic-bezier(0.4, 0, 0.2, 1)";
    const invertMap = new Map<string, { dx: number; dy: number }>();

    const flipNodes: HTMLElement[] = [];
    const expandingNodes: HTMLElement[] = [];
    const flipEdges: SVGPathElement[] = [];
    const expandingEdges: SVGPathElement[] = [];
    const fadeEdges: SVGPathElement[] = [];

    // 1. 节点初始帧设置（FLIP 反向偏移 / 新子树缩在父节点出线口）
    for (const item of layoutItems) {
      const entry = domEntryMap.get(item.node.id);
      if (!entry) continue;
      const prev = action.prevItems.get(item.node.id);
      if (prev) {
        const dx = prev.x - item.x + panDeltaStageX;
        const dy = prev.y - item.y + panDeltaStageY;
        invertMap.set(item.node.id, { dx, dy });
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          entry.el.style.transition = "none";
          entry.el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
          flipNodes.push(entry.el);
        }
      } else {
        const isRight = item.direction === "right";
        const originX = isRight ? anchorItem.x + anchorItem.w : anchorItem.x;
        const originY = anchorItem.y + anchorItem.h / 2;
        const targetEdgeX = isRight ? item.x : item.x + item.w;
        const targetCenterY = item.y + item.h / 2;
        const fromX = originX - targetEdgeX;
        const fromY = originY - targetCenterY;

        entry.el.style.transition = "none";
        entry.el.style.transformOrigin = isRight ? "0% 50%" : "100% 50%";
        entry.el.style.transform = `translate3d(${fromX}px, ${fromY}px, 0) scale(0.76)`;
        entry.el.style.opacity = "0";
        expandingNodes.push(entry.el);
      }
    }

    // 2. 连线初始帧设置（新连线从父节点出线口伸缩；同位移子树内连线随节点刚体平移）
    for (const { edge, path } of edgeEntries) {
      const isNewEdge = !action.prevItems.has(edge.toId);
      if (isNewEdge) {
        const toItem = this.lastItemMap.get(edge.toId);
        const isRight = (toItem?.direction ?? "right") === "right";
        const originX = isRight ? anchorItem.x + anchorItem.w : anchorItem.x;
        const originY = anchorItem.y + anchorItem.h / 2;
        path.style.transition = "none";
        path.style.transformOrigin = `${originX}px ${originY}px`;
        path.style.transform = "scale(0.05, 0.25)";
        path.style.opacity = "0";
        expandingEdges.push(path);
      } else {
        const invFrom = invertMap.get(edge.fromId);
        const invTo = invertMap.get(edge.toId);
        if (
          invFrom &&
          invTo &&
          Math.abs(invFrom.dx - invTo.dx) < 0.5 &&
          Math.abs(invFrom.dy - invTo.dy) < 0.5
        ) {
          if (Math.abs(invTo.dx) > 0.5 || Math.abs(invTo.dy) > 0.5) {
            path.style.transition = "none";
            path.style.transform = `translate3d(${invTo.dx}px, ${invTo.dy}px, 0)`;
            flipEdges.push(path);
          }
        } else if (
          (invFrom && (Math.abs(invFrom.dx) > 0.5 || Math.abs(invFrom.dy) > 0.5)) ||
          (invTo && (Math.abs(invTo.dx) > 0.5 || Math.abs(invTo.dy) > 0.5))
        ) {
          path.style.transition = "none";
          path.style.opacity = "0.2";
          fadeEdges.push(path);
        }
      }
    }

    // 3. 若为折叠操作，挂载轻量幽灵层准备向父节点方向收缩
    let ghostLayer: HTMLElement | null = null;
    const ghostNodeTargets: Array<{
      el: HTMLElement;
      toX: number;
      toY: number;
      origin: string;
    }> = [];
    const ghostEdgePaths: Array<{
      path: SVGPathElement;
      originX: number;
      originY: number;
    }> = [];

    if (!action.expanding && action.collapseGhosts) {
      ghostLayer = document.createElement("div");
      ghostLayer.addClass("mms-collapse-ghosts");
      ghostLayer.style.left = `${anchorItem.x}px`;
      ghostLayer.style.top = `${anchorItem.y}px`;
      const baseSvg = stage.querySelector(".mms-edges-svg");
      if (baseSvg && baseSvg.nextSibling) {
        stage.insertBefore(ghostLayer, baseSvg.nextSibling);
      } else {
        stage.appendChild(ghostLayer);
      }
      this.activeGhostLayer = ghostLayer;

      if (action.collapseGhosts.edges.length > 0) {
        const ghostSvg = document.createElementNS(svgNS, "svg");
        ghostSvg.setAttribute("class", "mms-ghost-edges-svg");
        ghostLayer.appendChild(ghostSvg);
        for (const ge of action.collapseGhosts.edges) {
          const p = document.createElementNS(svgNS, "path");
          p.setAttribute("d", ge.d);
          p.setAttribute("class", `mms-edge depth-${Math.min(ge.depth, 4)}`);
          ghostSvg.appendChild(p);
          const originX = ge.direction === "right" ? anchorItem.w : 0;
          const originY = anchorItem.h / 2;
          ghostEdgePaths.push({ path: p, originX, originY });
        }
      }

      for (const gn of action.collapseGhosts.nodes) {
        const isRight = gn.direction === "right";
        gn.el.style.left = `${gn.relX}px`;
        gn.el.style.top = `${gn.relY}px`;
        ghostLayer.appendChild(gn.el);

        const originRelX = isRight ? anchorItem.w : 0;
        const originRelY = anchorItem.h / 2;
        const nodeEdgeX = isRight ? gn.relX : gn.relX + gn.w;
        const nodeCenterY = gn.relY + gn.h / 2;
        ghostNodeTargets.push({
          el: gn.el,
          toX: originRelX - nodeEdgeX,
          toY: originRelY - nodeCenterY,
          origin: isRight ? "0% 50%" : "100% 50%",
        });
      }
    }

    const hasAnyAnim =
      flipNodes.length > 0 ||
      expandingNodes.length > 0 ||
      flipEdges.length > 0 ||
      expandingEdges.length > 0 ||
      fadeEdges.length > 0 ||
      ghostNodeTargets.length > 0 ||
      Boolean(onAnimateFrame);
    if (!hasAnyAnim) return;

    // 强制提交首帧初始样式，再在下一帧启动过渡动画
    void stage.offsetWidth;

    this.toggleAnimRafId = requestAnimationFrame(() => {
      this.toggleAnimRafId = null;
      onAnimateFrame?.();

      for (const el of flipNodes) {
        el.style.transition = `transform 220ms ${easeExpand}`;
        el.style.transform = "translate3d(0, 0, 0)";
      }
      for (const el of expandingNodes) {
        el.style.transition = `transform 220ms ${easeExpand}, opacity 160ms ease-out`;
        el.style.transform = "translate3d(0, 0, 0) scale(1)";
        el.style.opacity = "1";
      }
      for (const p of flipEdges) {
        p.style.transition = `transform 220ms ${easeExpand}`;
        p.style.transform = "translate3d(0, 0, 0)";
      }
      for (const p of expandingEdges) {
        p.style.transition = `transform 220ms ${easeExpand}, opacity 160ms ease-out`;
        p.style.transform = "scale(1, 1)";
        p.style.opacity = "";
      }
      for (const p of fadeEdges) {
        p.style.transition = "opacity 180ms ease-out";
        p.style.opacity = "";
      }
      for (const gn of ghostNodeTargets) {
        gn.el.style.transformOrigin = gn.origin;
        gn.el.style.transition = `transform 190ms ${easeCollapse}, opacity 150ms ease-in`;
        gn.el.style.transform = `translate3d(${gn.toX}px, ${gn.toY}px, 0) scale(0.74)`;
        gn.el.style.opacity = "0";
      }
      for (const ge of ghostEdgePaths) {
        ge.path.style.transformOrigin = `${ge.originX}px ${ge.originY}px`;
        ge.path.style.transition = `transform 190ms ${easeCollapse}, opacity 140ms ease-in`;
        ge.path.style.transform = "scale(0.05, 0.25)";
        ge.path.style.opacity = "0";
      }

      this.toggleAnimCleanupTimer = setTimeout(() => {
        this.toggleAnimCleanupTimer = null;
        for (const el of flipNodes) {
          el.style.transition = "";
          el.style.transform = "";
        }
        for (const el of expandingNodes) {
          el.style.transition = "";
          el.style.transform = "";
          el.style.transformOrigin = "";
          el.style.opacity = "";
        }
        for (const p of flipEdges) {
          p.style.transition = "";
          p.style.transform = "";
        }
        for (const p of expandingEdges) {
          p.style.transition = "";
          p.style.transform = "";
          p.style.transformOrigin = "";
          p.style.opacity = "";
        }
        for (const p of fadeEdges) {
          p.style.transition = "";
          p.style.opacity = "";
        }
        if (ghostLayer && ghostLayer === this.activeGhostLayer) {
          ghostLayer.remove();
          this.activeGhostLayer = null;
        }
      }, 250);
    });
  }

  private renderInspector(
    viewport: HTMLElement,
    node: MindNode,
    onFocusSubtree?: (node: MindNode) => void,
    onOpenLink?: (href: string, node: MindNode) => void,
    getInspectorAction?: (
      node: MindNode
    ) => { label: string; onClick: () => void } | null,
    animate = true
  ): void {
    const shouldAnimate = animate && this.lastInspectorNodeId !== node.id;
    this.clearInspector(viewport);
    const labels = node.labels ?? [];
    const links =
      node.links && node.links.length > 0
        ? node.links
        : node.href
          ? [{ label: node.href, href: node.href }]
          : [];
    const customAction = getInspectorAction?.(node) ?? null;
    const hasMeta = Boolean(
      node.notes || links.length > 0 || labels.length > 0 || node.sourceFilePath
    );
    if (!hasMeta && !onFocusSubtree && !customAction) return;

    this.lastInspectorNodeId = node.id;
    const panel = viewport.createDiv({
      cls: shouldAnimate ? "mms-inspector is-entering" : "mms-inspector",
    });
    panel.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
    });
    panel.addEventListener(
      "wheel",
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );

    const header = panel.createDiv({ cls: "mms-inspector-header" });
    const inspectorTitleEl = header.createSpan({ cls: "mms-inspector-title" });
    renderInlineMarkdown(inspectorTitleEl, node.title);

    const btnGroup = header.createDiv({ cls: "mms-toolbar-group" });
    if (customAction) {
      const customBtn = btnGroup.createEl("button", {
        cls: "mms-btn mms-btn-primary",
        text: customAction.label,
      });
      customBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        customAction.onClick();
      });
    }
    if (onFocusSubtree && node.children.length > 0) {
      const focusBtn = btnGroup.createEl("button", {
        cls: "mms-btn",
        text: "聚焦分支",
      });
      focusBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        onFocusSubtree(node);
      });
    }
    const closeBtn = btnGroup.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "×",
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.clearInspector(viewport);
    });

    if (node.sourceFilePath || labels.length > 0) {
      const labelRow = panel.createDiv({ cls: "mms-inspector-labels" });
      if (node.sourceFilePath) {
        labelRow.createSpan({
          cls: "mms-meta-tag mms-meta-external",
          text: `外部笔记：${formatExternalSourceName(node.sourceFilePath)}`,
          attr: { title: node.sourceFilePath },
        });
      }
      labels.forEach((lb) =>
        labelRow.createSpan({ cls: "mms-meta-tag", text: lb })
      );
    }
    if (links.length > 0) {
      for (const link of links) {
        const linkWrap = panel.createDiv({ cls: "mms-inspector-link" });
        const displayLabel =
          link.label && link.label !== link.href
            ? `${link.label} (${link.href})`
            : link.href;
        const anchor = linkWrap.createEl("a", {
          text: displayLabel,
          href: link.href,
          attr: { target: "_blank", rel: "noopener" },
        });
        anchor.addEventListener("click", (e) => {
          if (onOpenLink) {
            e.preventDefault();
            e.stopPropagation();
            onOpenLink(link.href, node);
          }
        });
      }
    }
    if (node.notes) {
      const app = this.lastOptions?.app;
      if (app) {
        const notesEl = panel.createDiv({
          cls: "mms-inspector-notes markdown-rendered",
        });
        const comp = new Component();
        comp.load();
        this.inspectorComponent = comp;
        void MarkdownRenderer.render(
          app,
          node.notes,
          notesEl,
          this.lastOptions?.sourcePath ?? "",
          comp
        );
        notesEl.addEventListener("click", (e) => {
          const anchor = (e.target as HTMLElement | null)?.closest("a");
          if (!anchor) return;
          const rawHref =
            anchor.getAttribute("data-href") || anchor.getAttribute("href");
          if (!rawHref) return;
          if (onOpenLink) {
            e.preventDefault();
            e.stopPropagation();
            const resolvedHref = anchor.classList.contains("internal-link")
              ? `[[${rawHref}]]`
              : rawHref;
            onOpenLink(resolvedHref, node);
          }
        });
      } else {
        panel.createDiv({
          cls: "mms-inspector-notes is-plain",
          text: node.notes,
        });
      }
    }
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim() || "mindmap";
}

function wrapStyledLines(
  segments: InlineSegment[],
  maxWidth: number,
  ctx: CanvasRenderingContext2D | null,
  fontSizePx: number,
  baseFontWeight: string,
  fontFamily: string
): InlineSegment[][] {
  if (segments.length === 0) return [[{ text: "", style: {} }]];
  if (!ctx) return [segments];

  const lines: InlineSegment[][] = [];
  let currentLine: InlineSegment[] = [];
  let currentWidth = 0;

  const appendChar = (ch: string, style: InlineStyle, chWidth: number) => {
    const last = currentLine[currentLine.length - 1];
    if (last && inlineStyleEquals(last.style, style)) {
      last.text += ch;
    } else {
      currentLine.push({ text: ch, style });
    }
    currentWidth += chWidth;
  };

  for (const seg of segments) {
    const segWeight = seg.style.bold ? "700" : baseFontWeight;
    const segItalic = seg.style.italic ? "italic " : "";
    const segFamily = seg.style.code ? "monospace" : fontFamily;
    ctx.font = `${segItalic}${segWeight} ${fontSizePx}px ${segFamily}`;

    for (const ch of seg.text) {
      const chW = ctx.measureText(ch).width;
      if (currentWidth + chW > maxWidth && currentLine.length > 0) {
        lines.push(currentLine);
        currentLine = [];
        currentWidth = 0;
      }
      appendChar(ch, seg.style, chW);
    }
  }

  if (currentLine.length > 0) lines.push(currentLine);
  return lines.length > 0 ? lines : [segments];
}
