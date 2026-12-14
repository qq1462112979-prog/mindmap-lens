import { Menu, setIcon } from "obsidian";

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: string;
}

export interface SegmentedControlHandle<T extends string> {
  el: HTMLElement;
  setActive: (id: T) => void;
  destroy: () => void;
}

/**
 * 创建带滑动高亮指示器的胶囊分段切换器
 */
export function createSegmentedControl<T extends string>(
  parent: HTMLElement,
  options: Array<SegmentedOption<T>>,
  initialId: T,
  onChange: (id: T) => void
): SegmentedControlHandle<T> {
  const wrap = parent.createDiv({ cls: "mms-segmented" });
  const slider = wrap.createDiv({ cls: "mms-seg-slider" });
  const buttons = new Map<T, HTMLButtonElement>();
  let currentId: T = initialId;
  let initialized = false;

  const syncSlider = (animate: boolean): void => {
    const activeBtn = buttons.get(currentId);
    if (!activeBtn) return;
    const width = activeBtn.offsetWidth;
    const left = activeBtn.offsetLeft;
    if (width <= 0) return;

    if (!animate) {
      slider.addClass("is-no-transition");
    }
    slider.style.width = `${width}px`;
    slider.style.transform = `translateX(${left}px)`;
    slider.addClass("is-visible");

    if (!animate) {
      // 强制一次 reflow 确保首帧定位无滑动残影
      void slider.offsetWidth;
      slider.removeClass("is-no-transition");
    }
    initialized = true;
  };

  for (const opt of options) {
    const btn = wrap.createEl("button", {
      cls: `mms-seg-btn ${opt.id === initialId ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    if (opt.icon) {
      const iconEl = btn.createSpan({ cls: "mms-btn-icon-svg" });
      setIcon(iconEl, opt.icon);
    }
    btn.createSpan({ text: opt.label });
    btn.addEventListener("click", () => {
      if (currentId === opt.id) return;
      currentId = opt.id;
      buttons.forEach((el, k) => el.toggleClass("is-active", k === opt.id));
      syncSlider(initialized);
      onChange(opt.id);
    });
    buttons.set(opt.id, btn);
  }

  let rafId: number | null = requestAnimationFrame(() => {
    rafId = null;
    syncSlider(false);
  });

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      syncSlider(false);
    });
    resizeObserver.observe(wrap);
  }

  return {
    el: wrap,
    setActive: (id: T) => {
      currentId = id;
      buttons.forEach((el, k) => el.toggleClass("is-active", k === id));
      syncSlider(initialized);
    },
    destroy: () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    },
  };
}

export interface SearchCapsuleHandle {
  containerEl: HTMLElement;
  inputEl: HTMLInputElement;
  updateCounter: (query: string, matchIdx: number, totalMatches: number) => void;
}

/**
 * 创建一体化搜索胶囊（内置图标、动态匹配计数、有词才显露的上下跳转与清空按钮）
 */
export function createSearchCapsule(
  parent: HTMLElement,
  options: {
    placeholder: string;
    initialValue?: string;
    onSearch: (query: string, autoJump: boolean) => void;
    onStep: (delta: number) => void;
  }
): SearchCapsuleHandle {
  const box = parent.createDiv({ cls: "mms-search-box" });

  const iconWrap = box.createSpan({ cls: "mms-search-icon" });
  setIcon(iconWrap, "search");

  const inputEl = box.createEl("input", {
    cls: "mms-search-input",
    type: "text",
    placeholder: options.placeholder,
  });
  if (options.initialValue) {
    inputEl.value = options.initialValue;
    box.addClass("has-query");
  }

  const countEl = box.createSpan({ cls: "mms-search-count" });
  const actionsWrap = box.createDiv({ cls: "mms-search-actions" });

  const prevBtn = actionsWrap.createEl("button", {
    cls: "mms-search-action-btn",
    title: "上一个匹配 (Shift+Enter)",
    attr: { type: "button" },
  });
  setIcon(prevBtn, "chevron-up");

  const nextBtn = actionsWrap.createEl("button", {
    cls: "mms-search-action-btn",
    title: "下一个匹配 (Enter)",
    attr: { type: "button" },
  });
  setIcon(nextBtn, "chevron-down");

  const clearBtn = actionsWrap.createEl("button", {
    cls: "mms-search-action-btn",
    title: "清空搜索 (Esc)",
    attr: { type: "button" },
  });
  setIcon(clearBtn, "x");

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerClear = (): void => {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    inputEl.value = "";
    box.removeClass("has-query");
    options.onSearch("", false);
    inputEl.focus();
  };

  inputEl.addEventListener("input", () => {
    const hasText = inputEl.value.trim().length > 0;
    box.toggleClass("has-query", hasText);
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      options.onSearch(inputEl.value, true);
    }, 120);
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      options.onStep(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape" && inputEl.value) {
      e.preventDefault();
      e.stopPropagation();
      triggerClear();
    }
  });

  prevBtn.addEventListener("click", () => options.onStep(-1));
  nextBtn.addEventListener("click", () => options.onStep(1));
  clearBtn.addEventListener("click", triggerClear);

  return {
    containerEl: box,
    inputEl,
    updateCounter: (query: string, matchIdx: number, totalMatches: number) => {
      const hasQuery = Boolean(query.trim());
      box.toggleClass("has-query", hasQuery);
      if (!hasQuery) {
        countEl.setText("");
        countEl.removeClass("is-empty");
        return;
      }
      if (totalMatches === 0) {
        countEl.setText("0/0");
        countEl.addClass("is-empty");
      } else {
        countEl.setText(`${matchIdx + 1}/${totalMatches}`);
        countEl.removeClass("is-empty");
      }
    },
  };
}

/**
 * 创建风格统一的工具栏按钮（支持 Lucide 图标、下拉箭头与状态圆点）
 */
export function createToolbarButton(
  parent: HTMLElement,
  options: {
    label?: string;
    icon?: string;
    chevron?: boolean;
    statusDot?: boolean;
    title?: string;
    cls?: string;
  }
): HTMLButtonElement {
  const btn = parent.createEl("button", {
    cls: `mms-btn ${options.cls ?? ""}`.trim(),
    ...(options.title ? { title: options.title } : {}),
    attr: { type: "button" },
  });

  if (options.icon) {
    const iconEl = btn.createSpan({ cls: "mms-btn-icon-svg" });
    setIcon(iconEl, options.icon);
  }
  if (options.label) {
    btn.createSpan({ cls: "mms-btn-label", text: options.label });
  }
  if (options.chevron) {
    const chevronEl = btn.createSpan({ cls: "mms-btn-chevron" });
    setIcon(chevronEl, "chevron-down");
  }
  if (options.statusDot) {
    btn.createSpan({ cls: "mms-status-dot" });
  }
  return btn;
}

/**
 * 在目标按钮正下方弹出 Obsidian 原生菜单
 */
function showMenuBelowButton(menu: Menu, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect();
  menu.showAtPosition({ x: Math.round(rect.left), y: Math.round(rect.bottom + 4) });
}

/**
 * 打开「层级 ▾」展开深度菜单（替代视觉割裂的原生 <select>）
 */
export function openLevelMenu(
  anchor: HTMLElement,
  onSelectLevel: (maxLevel: number) => void
): void {
  const menu = new Menu();
  const levels: Array<{ label: string; value: number; icon: string }> = [
    { label: "展开到 1 层", value: 1, icon: "list-tree" },
    { label: "展开到 2 层", value: 2, icon: "list-tree" },
    { label: "展开到 3 层", value: 3, icon: "list-tree" },
  ];
  for (const lv of levels) {
    menu.addItem((item) => {
      item
        .setTitle(lv.label)
        .setIcon(lv.icon)
        .onClick(() => onSelectLevel(lv.value));
    });
  }
  menu.addSeparator();
  menu.addItem((item) => {
    item
      .setTitle("全部展开")
      .setIcon("unfold-vertical")
      .onClick(() => onSelectLevel(Infinity));
  });
  showMenuBelowButton(menu, anchor);
}

/**
 * 打开「导出 ▾」聚合菜单（收拢 SVG / PNG 及可选的 Markdown 转存）
 */
export function openExportMenu(
  anchor: HTMLElement,
  handlers: {
    onExportSvg: () => void;
    onExportPng: () => void;
    onExportMdNote?: () => void;
    onCopyMd?: () => void;
  }
): void {
  const menu = new Menu();
  menu.addItem((item) => {
    item
      .setTitle("导出 SVG 矢量图")
      .setIcon("file-code")
      .onClick(() => handlers.onExportSvg());
  });
  menu.addItem((item) => {
    item
      .setTitle("导出 PNG 高清图")
      .setIcon("image")
      .onClick(() => handlers.onExportPng());
  });
  if (handlers.onExportMdNote || handlers.onCopyMd) {
    menu.addSeparator();
    if (handlers.onExportMdNote) {
      const fn = handlers.onExportMdNote;
      menu.addItem((item) => {
        item
          .setTitle("转存为新 Markdown 笔记")
          .setIcon("file-plus")
          .onClick(() => fn());
      });
    }
    if (handlers.onCopyMd) {
      const fn = handlers.onCopyMd;
      menu.addItem((item) => {
        item
          .setTitle("复制为 Markdown")
          .setIcon("copy")
          .onClick(() => fn());
      });
    }
  }
  showMenuBelowButton(menu, anchor);
}

/**
 * 触发视图内容区轻淡入过渡（仅在切换导图/大纲/缩略图模式时调用，避免日常展开闪烁）
 */
export function triggerViewFadeTransition(bodyEl: HTMLElement | null): void {
  if (!bodyEl) return;
  bodyEl.removeClass("mms-view-entering");
  void bodyEl.offsetWidth;
  bodyEl.addClass("mms-view-entering");
}
