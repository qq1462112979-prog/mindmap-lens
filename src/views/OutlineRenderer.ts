import { Notice } from "obsidian";
import { MindNode } from "../types";
import { stripInlineMarkdown } from "../utils/inlineMarkdown";
import { formatExternalSourceName } from "../utils/mocAggregator";
import { renderInlineMarkdown } from "./inlineRenderer";
import { createTodoCheckbox } from "./todoCheckbox";

export interface OutlineRenderOptions {
  rootTopic: MindNode;
  expandedIds: Set<string>;
  searchMatches: string[];
  searchMatchIdx: number;
  centerOnNodeId?: string | null;
  onToggleExpand: (nodeId: string) => void;
  onSelectNode?: (node: MindNode) => void;
  onOpenLink?: (href: string, node: MindNode) => void;
  onToggleTodo?: (node: MindNode) => void;
}

/**
 * 树形大纲视图渲染器：支持按需折叠展开、待办标记、点击跳转或复制文本、搜索高亮与平滑滚动定位。
 */
export class OutlineRenderer {
  render(container: HTMLElement, options: OutlineRenderOptions): void {
    const {
      rootTopic,
      expandedIds,
      searchMatches,
      searchMatchIdx,
      centerOnNodeId,
      onToggleExpand,
      onSelectNode,
      onOpenLink,
      onToggleTodo,
    } = options;

    const wrap = container.createDiv({ cls: "mms-outline-container" });
    const matchSet = new Set(searchMatches);
    const activeMatchId =
      searchMatchIdx >= 0 ? searchMatches[searchMatchIdx] : null;
    let scrollTarget: HTMLElement | null = null;

    const renderRow = (node: MindNode, parentEl: HTMLElement): void => {
      const isExpanded = expandedIds.has(node.id);
      const hasChildren = node.children.length > 0;
      const isMatch = matchSet.has(node.id);
      const isActiveMatch = node.id === activeMatchId;

      const row = parentEl.createDiv({
        cls: [
          "mms-outline-item",
          `depth-${Math.min(node.depth, 4)}`,
          isMatch ? "is-match" : "",
          isActiveMatch ? "is-active-match" : "",
        ]
          .filter(Boolean)
          .join(" "),
      });

      const line = row.createDiv({
        cls: node.sourceFilePath
          ? "mms-outline-line is-external"
          : "mms-outline-line",
      });
      if (centerOnNodeId && node.id === centerOnNodeId) {
        scrollTarget = line;
      }

      if (hasChildren) {
        const arrow = line.createEl("button", {
          cls: "mms-outline-arrow",
          text: isExpanded ? "▼" : "▶",
        });
        arrow.addEventListener("click", () => {
          onToggleExpand(node.id);
        });
      } else {
        line.createSpan({ cls: "mms-outline-dot", text: "•" });
      }

      const hasTodo = typeof node.checked === "boolean";
      if (hasTodo) {
        createTodoCheckbox(line, node, onToggleTodo);
      }

      const textSpan = line.createSpan({
        cls:
          hasTodo && node.checked
            ? "mms-outline-text mms-todo-text is-checked"
            : "mms-outline-text",
      });
      renderInlineMarkdown(textSpan, node.title);
      textSpan.addEventListener("click", () => {
        if (onSelectNode) {
          onSelectNode(node);
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(stripInlineMarkdown(node.title)).then(() => {
            new Notice("已复制节点文本");
          });
        }
      });

      if (hasChildren && !isExpanded) {
        line.createSpan({
          cls: "mms-outline-count",
          text: `${node.children.length}`,
        });
      }

      if (node.sourceFilePath) {
        line.createSpan({
          cls: "mms-meta-tag mms-meta-external",
          text: `↗ ${formatExternalSourceName(node.sourceFilePath)}`,
          attr: { title: `来自外部笔记：${node.sourceFilePath}` },
        });
      }

      if (node.href) {
        const linkBtn = line.createEl("button", {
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

      if (node.notes) {
        row.createDiv({ cls: "mms-outline-notes", text: node.notes });
      }

      if (hasChildren && isExpanded) {
        const childrenWrap = row.createDiv({ cls: "mms-outline-children" });
        for (const c of node.children) {
          renderRow(c, childrenWrap);
        }
      }
    };

    renderRow(rootTopic, wrap);

    const target = scrollTarget as HTMLElement | null;
    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }
  }
}
