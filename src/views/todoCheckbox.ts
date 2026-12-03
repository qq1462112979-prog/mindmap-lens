import { MindNode } from "../types";

/**
 * 创建与 Obsidian Markdown 正文风格一致的任务复选框。
 * 仅当节点映射自当前活动笔记的具体行且非 MOC 外部子笔记时允许点击写回。
 */
export function createTodoCheckbox(
  parentEl: HTMLElement,
  node: MindNode,
  onToggleTodo?: (node: MindNode) => void
): HTMLInputElement {
  const checked = Boolean(node.checked);
  const canToggle = Boolean(
    onToggleTodo && typeof node.sourceLine === "number" && !node.sourceFilePath
  );

  const checkbox = parentEl.createEl("input", {
    type: "checkbox",
    cls: [
      "task-list-item-checkbox",
      "mms-todo-checkbox",
      canToggle ? "is-interactive" : "is-readonly",
    ].join(" "),
    attr: {
      title: canToggle
        ? checked
          ? "点击取消完成待办"
          : "点击标记为已完成"
        : "只读待办项",
    },
  });
  checkbox.checked = checked;
  checkbox.dataset.task = checked ? "x" : " ";

  if (!canToggle) {
    checkbox.disabled = true;
    return checkbox;
  }

  checkbox.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });
  checkbox.addEventListener("dblclick", (e) => {
    e.stopPropagation();
  });
  checkbox.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onToggleTodo?.(node);
  });

  return checkbox;
}

