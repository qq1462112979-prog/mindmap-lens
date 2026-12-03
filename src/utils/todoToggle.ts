import { extractInlineMeta } from "../parsers/markdown";
import { stripInlineMarkdown } from "./inlineMarkdown";

export type TodoToggleResult =
  | {
      ok: true;
      updatedText: string;
      nextChecked: boolean;
    }
  | {
      ok: false;
      reason: string;
    };

const TODO_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)( |x|X)(\]\s+)(.*)$/;
const DECORATIVE_HEADING_RE = /^#{1,6}\s+(.+)$/;

function normalizeTodoTitleForCompare(raw: string): string {
  return stripInlineMarkdown(raw).replace(/\s+/g, " ").trim();
}

function findLineBounds(
  text: string,
  targetLine: number
): { start: number; end: number } | null {
  if (!Number.isInteger(targetLine) || targetLine < 0) {
    return null;
  }

  let currentLine = 0;
  let lineStart = 0;

  for (let i = 0; i <= text.length; i++) {
    const ch = i < text.length ? text[i] : "\n";
    if (ch === "\n") {
      if (currentLine === targetLine) {
        const lineEnd = i > lineStart && text[i - 1] === "\r" ? i - 1 : i;
        return { start: lineStart, end: lineEnd };
      }
      currentLine++;
      lineStart = i + 1;
    }
  }

  return null;
}

/**
 * 原地切换 Markdown 指定行号的任务复选框状态（[ ] ↔ [x]）：
 * 1. 保留原文本换行符风格（\r\n / \n）与前后其他全部内容；
 * 2. 写前校验行号边界、任务语法、预期选中状态与标题一致性，防止异步漂移误改正文。
 */
export function toggleMarkdownTodoLine(
  markdownText: string,
  sourceLine: number,
  expectedChecked: boolean,
  expectedTitle?: string
): TodoToggleResult {
  const bounds = findLineBounds(markdownText, sourceLine);
  if (!bounds) {
    return {
      ok: false,
      reason: `定位失败：第 ${sourceLine + 1} 行已超出当前文档范围，请刷新后重试`,
    };
  }

  const lineText = markdownText.slice(bounds.start, bounds.end);
  const match = lineText.match(TODO_LINE_RE);
  if (!match) {
    return {
      ok: false,
      reason: `第 ${sourceLine + 1} 行已不再是 Markdown 待办任务项，未执行写回`,
    };
  }

  const [, prefix, mark, middle, rawBody] = match;
  const currentChecked = mark.toLowerCase() === "x";
  if (currentChecked !== expectedChecked) {
    return {
      ok: false,
      reason: `第 ${sourceLine + 1} 行待办状态已变更，请先刷新导图`,
    };
  }

  if (expectedTitle !== undefined) {
    let body = rawBody.trim();
    const decoMatch = body.match(DECORATIVE_HEADING_RE);
    if (decoMatch) {
      body = decoMatch[1].trim();
    }
    const actualTitle = normalizeTodoTitleForCompare(extractInlineMeta(body).title);
    const targetTitle = normalizeTodoTitleForCompare(expectedTitle);
    if (actualTitle !== targetTitle) {
      return {
        ok: false,
        reason: `第 ${sourceLine + 1} 行内容已与导图节点不一致，请刷新后再试`,
      };
    }
  }

  const nextChecked = !currentChecked;
  const nextMark = nextChecked ? "x" : " ";
  const updatedLine = `${prefix}${nextMark}${middle}${rawBody}`;
  const updatedText =
    markdownText.slice(0, bounds.start) +
    updatedLine +
    markdownText.slice(bounds.end);

  return {
    ok: true,
    updatedText,
    nextChecked,
  };
}

