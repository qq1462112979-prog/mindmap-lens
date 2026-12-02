import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MarkdownSplitMode,
  NodeSpacing,
} from "../types";

export interface ControlsBarState {
  showMarkdownOptions: boolean;
  splitMode: MarkdownSplitMode;
  layoutDirection: LayoutDirection;
  lineStyle: LineStyle;
  nodeSpacing: NodeSpacing;
  customHGap: number;
  customVGap: number;
  colorTheme: ColorTheme;
  maxDepth: number | null;
  filterQuery: string;
  onlyUncheckedTodo: boolean;
  mocAggregate: boolean;
  mocMaxLinkedNotes?: number;
  hideNotes: boolean;
}

export interface ControlsBarCallbacks {
  onSplitModeChange?: (mode: MarkdownSplitMode) => void;
  onLayoutDirectionChange: (dir: LayoutDirection) => void;
  onLineStyleChange: (style: LineStyle) => void;
  onNodeSpacingChange: (spacing: NodeSpacing) => void;
  onColorThemeChange: (theme: ColorTheme) => void;
  onMaxDepthChange: (depth: number | null) => void;
  onFilterQueryChange: (query: string) => void;
  onOnlyUncheckedTodoChange?: (checked: boolean) => void;
  onMocAggregateChange?: (enabled: boolean) => void;
  onHideNotesChange: (hide: boolean) => void;
}

function appendSelect<T extends string>(
  parent: HTMLElement,
  label: string,
  options: Array<{ value: T; label: string }>,
  currentValue: T,
  onChange: (value: T) => void
): void {
  const wrap = parent.createDiv({ cls: "mms-control-item" });
  wrap.createSpan({ cls: "mms-control-label", text: label });
  const select = wrap.createEl("select", { cls: "mms-select" });
  for (const opt of options) {
    const el = select.createEl("option", {
      value: opt.value,
      text: opt.label,
    });
    if (opt.value === currentValue) el.selected = true;
  }
  select.addEventListener("change", () => {
    onChange(select.value as T);
  });
}

/**
 * 渲染共享的筛选与样式控制面板（供 Markdown 联动视图与 XMind/OPML 视图复用）
 */
export function renderControlsBar(
  panel: HTMLElement,
  state: ControlsBarState,
  callbacks: ControlsBarCallbacks
): void {
  panel.empty();

  if (state.showMarkdownOptions && callbacks.onSplitModeChange) {
    const onSplit = callbacks.onSplitModeChange;
    appendSelect(
      panel,
      "分层:",
      [
        { value: "mixed", label: "标题+列表混合" },
        { value: "headings-only", label: "仅按标题" },
        { value: "lists-only", label: "仅按列表缩进" },
      ],
      state.splitMode,
      (val) => onSplit(val)
    );
  }

  appendSelect(
    panel,
    "布局:",
    [
      { value: "right", label: "右侧树形" },
      { value: "balanced", label: "左右平衡" },
    ],
    state.layoutDirection,
    callbacks.onLayoutDirectionChange
  );

  appendSelect(
    panel,
    "连线:",
    [
      { value: "bezier", label: "贝塞尔曲线" },
      { value: "orthogonal", label: "直角折线" },
    ],
    state.lineStyle,
    callbacks.onLineStyleChange
  );

  appendSelect(
    panel,
    "间距:",
    [
      { value: "compact", label: "紧凑" },
      { value: "normal", label: "标准" },
      { value: "relaxed", label: "宽松" },
      {
        value: "custom",
        label: `自定义(${state.customHGap}×${state.customVGap})`,
      },
    ],
    state.nodeSpacing,
    callbacks.onNodeSpacingChange
  );

  appendSelect(
    panel,
    "配色:",
    [
      { value: "obsidian", label: "跟随主题" },
      { value: "ocean", label: "深海蓝青" },
      { value: "forest", label: "松林绿意" },
      { value: "sunset", label: "暖阳琥珀" },
    ],
    state.colorTheme,
    callbacks.onColorThemeChange
  );

  appendSelect(
    panel,
    "深度:",
    [
      { value: "", label: "不限" },
      { value: "1", label: "1层" },
      { value: "2", label: "2层" },
      { value: "3", label: "3层" },
      { value: "4", label: "4层" },
    ],
    state.maxDepth === null ? "" : String(state.maxDepth),
    (val) => callbacks.onMaxDepthChange(val ? Number(val) : null)
  );

  const filterWrap = panel.createDiv({ cls: "mms-control-item" });
  filterWrap.createSpan({ cls: "mms-control-label", text: "筛选:" });
  const filterInput = filterWrap.createEl("input", {
    cls: "mms-search-input mms-filter-input",
    type: "text",
    placeholder: "关键词或 #标签...",
  });
  filterInput.value = state.filterQuery;
  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  filterInput.addEventListener("input", () => {
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      callbacks.onFilterQueryChange(filterInput.value);
    }, 150);
  });

  if (state.showMarkdownOptions && callbacks.onOnlyUncheckedTodoChange) {
    const onTodo = callbacks.onOnlyUncheckedTodoChange;
    const todoLabel = panel.createEl("label", { cls: "mms-control-check" });
    const todoCheck = todoLabel.createEl("input", { type: "checkbox" });
    todoCheck.checked = state.onlyUncheckedTodo;
    todoLabel.createSpan({ text: "仅未完成待办" });
    todoCheck.addEventListener("change", () => onTodo(todoCheck.checked));
  }

  if (state.showMarkdownOptions && callbacks.onMocAggregateChange) {
    const onMoc = callbacks.onMocAggregateChange;
    const maxNotes = state.mocMaxLinkedNotes ?? 20;
    const mocLabel = panel.createEl("label", {
      cls: "mms-control-check",
      title: `将当前笔记中一层 [[双链]] 子笔记的标题骨架聚合到导图中（最多 ${maxNotes} 篇）`,
    });
    const mocCheck = mocLabel.createEl("input", { type: "checkbox" });
    mocCheck.checked = state.mocAggregate;
    mocLabel.createSpan({ text: "聚合双链 (MOC)" });
    mocCheck.addEventListener("change", () => onMoc(mocCheck.checked));
  }

  const noteLabel = panel.createEl("label", { cls: "mms-control-check" });
  const noteCheck = noteLabel.createEl("input", { type: "checkbox" });
  noteCheck.checked = state.hideNotes;
  noteLabel.createSpan({ text: "隐藏备注" });
  noteCheck.addEventListener("change", () =>
    callbacks.onHideNotesChange(noteCheck.checked)
  );
}
