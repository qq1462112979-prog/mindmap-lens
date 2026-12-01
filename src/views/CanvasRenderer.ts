import { LayoutDirection, LineStyle, MindNode } from "../types";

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
  onSelectNode: (node: MindNode) => void;
  onToggleExpand: (nodeId: string) => void;
  onFocusSubtree?: (node: MindNode) => void;
  onOpenLink?: (href: string, node: MindNode) => void;
}

interface VisibleDomEntry {
  node: MindNode;
  el: HTMLElement;
  toggleBtn: HTMLButtonElement | null;
}

/**
 * 懒加载树形/平衡导图画布渲染器：
 * 先批量渲染可见节点 DOM 并测量真实宽高，再进行树形排版与 SVG 连线绘制，
 * 从根本上杜绝折行导致的节点框重叠与连线未居中问题。
 */
export class CanvasRenderer {
  private scale = 1;
  private panX = 40;
  private panY = 40;
  private isDragging = false;
  private dragMoved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartPanX = 0;
  private dragStartPanY = 0;

  private lastLayout: TreeLayoutResult | null = null;
  private lastViewport: HTMLElement | null = null;
  private applyTransformFn: (() => void) | null = null;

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
    this.lastLayout = null;
    this.lastViewport = null;
    this.applyTransformFn = null;
  }

  resetViewport(): void {
    this.scale = 1;
    this.panX = 40;
    this.panY = 40;
  }

  fitToScreen(): void {
    if (!this.lastLayout || !this.lastViewport) return;
    const rect = this.lastViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const scaleX = (rect.width - 60) / Math.max(this.lastLayout.width, 1);
    const scaleY = (rect.height - 60) / Math.max(this.lastLayout.height, 1);
    this.scale = Math.min(1, Math.max(0.25, Math.min(scaleX, scaleY)));
    this.panX = Math.max(
      20,
      (rect.width - this.lastLayout.width * this.scale) / 2
    );
    this.panY = Math.max(
      20,
      (rect.height - this.lastLayout.height * this.scale) / 2
    );
    if (this.applyTransformFn) this.applyTransformFn();
  }

  render(container: HTMLElement, options: CanvasRenderOptions): void {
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
      onSelectNode,
      onToggleExpand,
      onFocusSubtree,
      onOpenLink,
    } = options;

    const viewport = container.createDiv({ cls: "mms-canvas-viewport" });
    const stage = viewport.createDiv({ cls: "mms-canvas-stage" });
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

      const el = stage.createDiv({
        cls: [
          "mms-node",
          `depth-${Math.min(node.depth, 4)}`,
          isSelected ? "is-selected" : "",
          isMatch ? "is-match" : "",
          isActiveMatch ? "is-active-match" : "",
        ]
          .filter(Boolean)
          .join(" "),
      });

      const titleRow = el.createDiv({ cls: "mms-node-title" });
      if (typeof node.checked === "boolean") {
        titleRow.createSpan({
          cls: `mms-todo-badge ${node.checked ? "is-checked" : ""}`,
          text: node.checked ? "☑ " : "☐ ",
        });
      }
      titleRow.createSpan({ text: node.title });

      if (node.notes || node.href || labels.length > 0) {
        const metaEl = el.createDiv({ cls: "mms-node-meta" });
        if (node.notes) metaEl.createSpan({ cls: "mms-meta-tag", text: "备注" });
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
        onSelectNode(node);
        stage
          .querySelectorAll(".mms-node.is-selected")
          .forEach((n) => n.removeClass("is-selected"));
        el.addClass("is-selected");
        this.renderInspector(viewport, node, onFocusSubtree, onOpenLink);
      });

      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (!hasChildren) return;
        onToggleExpand(node.id);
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
          onToggleExpand(node.id);
        });
      }

      const entry: VisibleDomEntry = { node, el, toggleBtn };
      domEntries.push(entry);
      domEntryMap.set(node.id, entry);

      if (isExpanded) {
        for (const child of node.children) {
          collectAndCreate(child);
        }
      }
    };

    collectAndCreate(rootTopic);

    // 2. 单次批量读取所有可见节点的真实渲染尺寸（使用 getBoundingClientRect 精确浮点尺寸向上取整，避免 offsetWidth 整数舍入引发二次折行）
    const sizeMap = new Map<string, NodeSize>();
    for (const entry of domEntries) {
      const rect = entry.el.getBoundingClientRect();
      sizeMap.set(entry.node.id, {
        w: Math.max(Math.ceil(rect.width), 64),
        h: Math.max(Math.ceil(rect.height), 32),
      });
    }

    // 3. 基于真实尺寸计算树形布局
    const layout = this.computeTreeLayout(
      rootTopic,
      expandedIds,
      sizeMap,
      layoutDirection
    );

    // 4. 批量写入坐标（保留 CSS max-content 自适应宽度，绝不覆盖写回截断宽度）并更新折叠按钮左右侧定位
    let centerTargetItem: LayoutItem | null = null;
    for (const item of layout.items) {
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
    }

    const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;
    if (
      selectedNode &&
      (selectedNode.notes ||
        selectedNode.href ||
        (selectedNode.labels && selectedNode.labels.length > 0))
    ) {
      this.renderInspector(viewport, selectedNode, onFocusSubtree, onOpenLink);
    }

    // 左下角缩放栏
    const zoomBar = viewport.createDiv({ cls: "mms-zoom-bar" });
    const zoomOutBtn = zoomBar.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "−",
    });
    const zoomLabel = zoomBar.createSpan({
      cls: "mms-zoom-label",
      text: `${Math.round(this.scale * 100)}%`,
    });
    const zoomInBtn = zoomBar.createEl("button", {
      cls: "mms-btn mms-btn-icon",
      text: "+",
    });

    const applyTransform = () => {
      stage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
      zoomLabel.setText(`${Math.round(this.scale * 100)}%`);
    };

    zoomOutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.scale = Math.max(0.2, this.scale - 0.15);
      applyTransform();
    });
    zoomInBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.scale = Math.min(2.5, this.scale + 0.15);
      applyTransform();
    });

    viewport.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest("button, a, .mms-inspector")) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragStartPanX = this.panX;
      this.dragStartPanY = this.panY;
      viewport.addClass("is-dragging");
    });

    viewport.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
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
      },
      { passive: false }
    );

    if (centerTargetItem) {
      const targetItem = centerTargetItem;
      requestAnimationFrame(() => {
        const rect = viewport.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          this.panX =
            rect.width / 2 - (targetItem.x + targetItem.w / 2) * this.scale;
          this.panY =
            rect.height / 2 - (targetItem.y + targetItem.h / 2) * this.scale;
        }
        applyTransform();
      });
    } else {
      applyTransform();
    }

    this.lastLayout = layout;
    this.lastViewport = viewport;
    this.applyTransformFn = applyTransform;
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
    setTimeout(() => {
      this.dragMoved = false;
    }, 0);
  }

  private computeTreeLayout(
    rootTopic: MindNode,
    expandedIds: Set<string>,
    sizeMap: Map<string, NodeSize>,
    layoutDirection: LayoutDirection
  ): TreeLayoutResult {
    const hGap = 60;
    const vGap = 18;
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

  private renderInspector(
    viewport: HTMLElement,
    node: MindNode,
    onFocusSubtree?: (node: MindNode) => void,
    onOpenLink?: (href: string, node: MindNode) => void
  ): void {
    viewport.querySelectorAll(".mms-inspector").forEach((el) => el.remove());
    const labels = node.labels ?? [];
    const hasMeta = Boolean(node.notes || node.href || labels.length > 0);
    if (!hasMeta && !onFocusSubtree) return;

    const panel = viewport.createDiv({ cls: "mms-inspector" });
    const header = panel.createDiv({ cls: "mms-inspector-header" });
    header.createSpan({ cls: "mms-inspector-title", text: node.title });

    const btnGroup = header.createDiv({ cls: "mms-toolbar-group" });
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
      panel.remove();
    });

    if (labels.length > 0) {
      const labelRow = panel.createDiv({ cls: "mms-inspector-labels" });
      labels.forEach((lb) =>
        labelRow.createSpan({ cls: "mms-meta-tag", text: lb })
      );
    }
    if (node.href) {
      const linkWrap = panel.createDiv({ cls: "mms-inspector-link" });
      const anchor = linkWrap.createEl("a", {
        text: node.href,
        href: node.href,
        attr: { target: "_blank", rel: "noopener" },
      });
      anchor.addEventListener("click", (e) => {
        if (onOpenLink && node.href) {
          e.preventDefault();
          e.stopPropagation();
          onOpenLink(node.href, node);
        }
      });
    }
    if (node.notes) {
      panel.createDiv({ cls: "mms-inspector-notes", text: node.notes });
    }
  }
}
