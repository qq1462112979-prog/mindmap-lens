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

