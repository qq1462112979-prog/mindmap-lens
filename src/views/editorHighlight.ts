import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { MarkdownView } from "obsidian";

export const setHighlightedLineEffect = StateEffect.define<number | null>();

export const highlightedLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    if (tr.docChanged) {
      decorations = Decoration.none;
    } else {
      decorations = decorations.map(tr.changes);
    }

    for (const effect of tr.effects) {
      if (effect.is(setHighlightedLineEffect)) {
        const lineIdx = effect.value;
        if (lineIdx === null || lineIdx < 0) {
          return Decoration.none;
        }
        const lineNum = lineIdx + 1;
        if (lineNum <= tr.state.doc.lines) {
          const line = tr.state.doc.line(lineNum);
          return Decoration.set([
            Decoration.line({ class: "mms-editor-line-highlight" }).range(
              line.from
            ),
          ]);
        }
        return Decoration.none;
      }
    }
    return decorations;
  },
  provide: (f) => EditorView.decorations.from(f),
});

let clearHighlightTimer: ReturnType<typeof setTimeout> | null = null;
let previewLocateTimer: ReturnType<typeof setTimeout> | null = null;
let previewClearTimer: ReturnType<typeof setTimeout> | null = null;
let lastPreviewHighlightEl: HTMLElement | null = null;
let previewHighlightSeq = 0;

interface PreviewSectionLike {
  lineStart?: number;
  lineEnd?: number;
  el?: HTMLElement;
}

interface PreviewRendererLike {
  sections?: PreviewSectionLike[];
  previewEl?: HTMLElement;
}

function clearPreviewHighlight(): void {
  if (previewLocateTimer) {
    clearTimeout(previewLocateTimer);
    previewLocateTimer = null;
  }
  if (previewClearTimer) {
    clearTimeout(previewClearTimer);
    previewClearTimer = null;
  }
  if (lastPreviewHighlightEl) {
    lastPreviewHighlightEl.classList.remove("mms-preview-line-highlight");
    lastPreviewHighlightEl = null;
  }
}

function findBestLineElement(container: HTMLElement, targetLine: number): HTMLElement {
  const exact = container.querySelector<HTMLElement>(`[data-line="${targetLine}"]`);
  if (exact) return exact;

  const lineNodes = container.querySelectorAll<HTMLElement>("[data-line]");
  let bestEl: HTMLElement | null = null;
  let bestLine = -1;
  lineNodes.forEach((el) => {
    const raw = el.getAttribute("data-line");
    if (raw === null) return;
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    if (num <= targetLine && num >= bestLine) {
      bestLine = num;
      bestEl = el;
    }
  });
  return bestEl ?? container;
}

function locatePreviewTargetElement(
  view: MarkdownView,
  line: number
): HTMLElement | null {
  const preview = view.previewMode as unknown as {
    renderer?: PreviewRendererLike;
    containerEl?: HTMLElement;
  };
  const sections = preview?.renderer?.sections;

  if (Array.isArray(sections) && sections.length > 0) {
    let matched: PreviewSectionLike | null = null;
    let fallbackBefore: PreviewSectionLike | null = null;

    for (const sec of sections) {
      if (typeof sec.lineStart !== "number") continue;
      const start = sec.lineStart;
      const end = typeof sec.lineEnd === "number" ? sec.lineEnd : start;
      if (line >= start && line <= end) {
        matched = sec;
        break;
      }
      if (start <= line) {
        fallbackBefore = sec;
      }
    }

    const chosen = matched ?? fallbackBefore;
    if (chosen?.el && chosen.el.isConnected) {
      return findBestLineElement(chosen.el, line);
    }
  }

  // 兜底：直接从预览容器按 data-line 匹配
  const rootEl = preview?.renderer?.previewEl ?? preview?.containerEl;
  if (rootEl) {
    const direct = rootEl.querySelector<HTMLElement>(`[data-line="${line}"]`);
    if (direct && direct.isConnected) return direct;
  }

  return null;
}

function applyPreviewHighlight(el: HTMLElement): void {
  el.classList.remove("mms-preview-line-highlight");
  // 强制重排以允许连续点击同一节点时重新播放闪烁动画
  void el.offsetWidth;
  el.classList.add("mms-preview-line-highlight");
  lastPreviewHighlightEl = el;

  previewClearTimer = setTimeout(() => {
    el.classList.remove("mms-preview-line-highlight");
    if (lastPreviewHighlightEl === el) {
      lastPreviewHighlightEl = null;
    }
    previewClearTimer = null;
  }, 2400);
}

/**
 * 定位并高亮 Markdown 阅读视图（Preview Mode）中的目标段落/列表项。
 * 滚动使用 Obsidian 公开接口（setEphemeralState + previewMode.applyScroll），
 * 高亮则采用优雅降级，确保虚拟渲染或未来 DOM 变化下核心滚动始终可靠。
 */
export function highlightPreviewLine(view: MarkdownView, line: number): void {
  const safeLine = Math.max(0, Math.floor(line));
  const seq = ++previewHighlightSeq;
  clearPreviewHighlight();

  // 1. 通过公开 API 触发阅读视图定位与滚动
  try {
    view.setEphemeralState({ line: safeLine });
  } catch {
    // 忽略视图临时状态异常，继续走 applyScroll 兜底
  }

  if (view.previewMode && typeof view.previewMode.applyScroll === "function") {
    view.previewMode.applyScroll(safeLine);
  }

  // 2. 等待阅读视图虚拟列表挂载目标 section 后执行段落闪烁与精细滚动微调
  const tryHighlight = (attempt: number): void => {
    if (seq !== previewHighlightSeq) return;
    if (view.getMode() !== "preview") return;

    const targetEl = locatePreviewTargetElement(view, safeLine);
    if (targetEl && targetEl.isConnected) {
      // 若命中更细粒度的子元素（如长列表中的某个 li）或目标不在可视区，补充平滑居中滚动
      const container = view.previewMode?.containerEl;
      if (container) {
        const cRect = container.getBoundingClientRect();
        const tRect = targetEl.getBoundingClientRect();
        const outOfView = tRect.top < cRect.top + 24 || tRect.bottom > cRect.bottom - 24;
        if (outOfView || targetEl.hasAttribute("data-line")) {
          targetEl.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }
      applyPreviewHighlight(targetEl);
      return;
    }

    if (attempt < 3) {
      previewLocateTimer = setTimeout(() => {
        previewLocateTimer = null;
        tryHighlight(attempt + 1);
      }, attempt === 0 ? 60 : 120);
    }
  };

  requestAnimationFrame(() => tryHighlight(0));
}

/**
 * 定位并高亮 Markdown 编辑器中的目标行（选中整行文本 + CodeMirror 整行闪烁高亮）。
 */
export function highlightEditorLine(view: MarkdownView, line: number): void {
  const editor = view.editor;
  if (!editor) return;

  const lineCount = editor.lineCount();
  const clampedLine = Math.max(0, Math.min(line, lineCount - 1));
  const lineText = editor.getLine(clampedLine) ?? "";
  const from = { line: clampedLine, ch: 0 };
  const to = { line: clampedLine, ch: lineText.length };

  // 1. 选中整行文本并滚动居中
  editor.setSelection(from, to);
  editor.scrollIntoView({ from, to }, true);

  // 2. 通过 CM6 Decoration.line 注入跨焦点整行高亮
  const cm = (editor as unknown as { cm?: EditorView }).cm;
  if (cm && typeof cm.dispatch === "function") {
    cm.dispatch({
      effects: setHighlightedLineEffect.of(clampedLine),
    });

    if (clearHighlightTimer) {
      clearTimeout(clearHighlightTimer);
    }
    clearHighlightTimer = setTimeout(() => {
      try {
        cm.dispatch({ effects: setHighlightedLineEffect.of(null) });
      } catch {
        // 视图可能已销毁，忽略
      }
      clearHighlightTimer = null;
    }, 2400);
  }
}

