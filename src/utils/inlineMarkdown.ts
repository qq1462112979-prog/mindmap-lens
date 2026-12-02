export interface InlineStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  highlight?: boolean;
  code?: boolean;
}

export interface InlineSegment {
  text: string;
  style: InlineStyle;
}

const ESCAPABLE_PUNCT_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const ASCII_ALNUM_RE = /^[A-Za-z0-9]$/;

function isWhitespace(ch: string | undefined): boolean {
  return !ch || /\s/.test(ch);
}

function isAsciiAlnum(ch: string | undefined): boolean {
  return Boolean(ch && ASCII_ALNUM_RE.test(ch));
}

function mergeStyle(base: InlineStyle, extra: InlineStyle): InlineStyle {
  return { ...base, ...extra };
}

export function inlineStyleEquals(a: InlineStyle, b: InlineStyle): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.strike) === Boolean(b.strike) &&
    Boolean(a.highlight) === Boolean(b.highlight) &&
    Boolean(a.code) === Boolean(b.code)
  );
}

function pushSegment(
  out: InlineSegment[],
  text: string,
  style: InlineStyle
): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && inlineStyleEquals(last.style, style)) {
    last.text += text;
  } else {
    out.push({ text, style });
  }
}

/**
 * 跳过行内代码与转义字符，查找匹配的结束定界符起始索引。
 * 对 `*` 与 `**` 在遇到 `***` 时检查内部是否存在未闭合的内层标记，支持 `**a *b***` 与 `*a **b***`。
 */
function findClosingDelimiter(
  text: string,
  from: number,
  delim: string,
  requireWordBoundary: boolean
): number {
  const ch = delim[0];
  let i = from;

  while (i < text.length) {
    // 跳过反斜杠转义
    if (text[i] === "\\" && i + 1 < text.length && ESCAPABLE_PUNCT_RE.test(text[i + 1])) {
      i += 2;
      continue;
    }

    // 跳过行内代码，避免代码内部定界符提前闭合外层样式
    if (text[i] === "`") {
      let ticks = 1;
      while (i + ticks < text.length && text[i + ticks] === "`") ticks++;
      const closeTick = findClosingBackticks(text, i + ticks, ticks);
      if (closeTick !== -1) {
        i = closeTick + ticks;
        continue;
      }
      i += ticks;
      continue;
    }

    if (text.startsWith(delim, i)) {
      // 统计连续相同字符长度
      let runStart = i;
      while (runStart > from && text[runStart - 1] === ch) runStart--;
      let runEnd = i + delim.length;
      while (runEnd < text.length && text[runEnd] === ch) runEnd++;
      const runLen = runEnd - runStart;

      // 只在连续符的起始位置判断闭合
      if (runStart === i) {
        const prev = i > 0 ? text[i - 1] : undefined;
        const next = runEnd < text.length ? text[runEnd] : undefined;

        const validClose =
          !isWhitespace(prev) &&
          (!requireWordBoundary || !isAsciiAlnum(next));

        if (validClose) {
          if (runLen === delim.length) {
            return i;
          }
          // 仅对 * / _ 家族处理 3 连符拆分（例如 **bold *italic*** 或 *italic **bold***）
          if ((ch === "*" || ch === "_") && runLen === 3 && delim.length < 3) {
            const inner = text.slice(from, i);
            const hasUnmatchedInner = hasUnmatchedDelimiter(inner, ch, delim.length === 2 ? 1 : 2);
            if (hasUnmatchedInner) {
              return runEnd - delim.length;
            }
            return i;
          }
        }
        i = runEnd;
        continue;
      }
    }

    i++;
  }

  return -1;
}

function hasUnmatchedDelimiter(text: string, ch: string, targetLen: number): boolean {
  let count = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (text[i] === "`") {
      let ticks = 1;
      while (i + ticks < text.length && text[i + ticks] === "`") ticks++;
      const closeTick = findClosingBackticks(text, i + ticks, ticks);
      if (closeTick !== -1) {
        i = closeTick + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (text[i] === ch) {
      let len = 1;
      while (i + len < text.length && text[i + len] === ch) len++;
      if (len === targetLen) count++;
      i += len;
      continue;
    }
    i++;
  }
  return count % 2 === 1;
}

function findClosingBackticks(text: string, from: number, tickCount: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "`") {
      let len = 1;
      while (i + len < text.length && text[i + len] === "`") len++;
      if (len === tickCount) {
        return i;
      }
      i += len;
      continue;
    }
    i++;
  }
  return -1;
}

const DELIMITER_RULES: Array<{
  delim: string;
  style: InlineStyle;
  wordBoundary: boolean;
}> = [
  { delim: "***", style: { bold: true, italic: true }, wordBoundary: false },
  { delim: "___", style: { bold: true, italic: true }, wordBoundary: true },
  { delim: "**", style: { bold: true }, wordBoundary: false },
  { delim: "__", style: { bold: true }, wordBoundary: true },
  { delim: "~~", style: { strike: true }, wordBoundary: false },
  { delim: "==", style: { highlight: true }, wordBoundary: false },
  { delim: "*", style: { italic: true }, wordBoundary: false },
  { delim: "_", style: { italic: true }, wordBoundary: true },
];

function parseInto(
  text: string,
  baseStyle: InlineStyle,
  out: InlineSegment[]
): void {
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // 1. 反斜杠转义（仅转义标点符号，保留 Windows 路径等反斜杠）
    if (ch === "\\" && i + 1 < text.length && ESCAPABLE_PUNCT_RE.test(text[i + 1])) {
      pushSegment(out, text[i + 1], baseStyle);
      i += 2;
      continue;
    }

    // 2. 行内代码（内部不再解析格式标记）
    if (ch === "`") {
      let tickCount = 1;
      while (i + tickCount < text.length && text[i + tickCount] === "`") {
        tickCount++;
      }
      const closeIdx = findClosingBackticks(text, i + tickCount, tickCount);
      if (closeIdx !== -1) {
        let codeContent = text.slice(i + tickCount, closeIdx);
        // CommonMark 规则：首尾均有空格且不全为空格时剥离一对空格
        if (
          codeContent.length >= 2 &&
          codeContent.startsWith(" ") &&
          codeContent.endsWith(" ") &&
          codeContent.trim().length > 0
        ) {
          codeContent = codeContent.slice(1, -1);
        }
        if (codeContent.length > 0) {
          pushSegment(out, codeContent, mergeStyle(baseStyle, { code: true }));
          i = closeIdx + tickCount;
          continue;
        }
      }
      pushSegment(out, text.slice(i, i + tickCount), baseStyle);
      i += tickCount;
      continue;
    }

    // 3. 强调 / 删除线 / 高亮定界符
    let matchedRule = false;
    for (const rule of DELIMITER_RULES) {
      if (!text.startsWith(rule.delim, i)) continue;

      const prev = i > 0 ? text[i - 1] : undefined;
      const afterOpen = i + rule.delim.length;
      const next = afterOpen < text.length ? text[afterOpen] : undefined;

      // 对同字符超长连续符（如 ****）不做错误拆解
      const sameBefore = prev === rule.delim[0];
      const sameAfter = next === rule.delim[0];
      if (sameBefore || sameAfter) continue;

      const validOpen =
        !isWhitespace(next) &&
        (!rule.wordBoundary || !isAsciiAlnum(prev));

      if (!validOpen) continue;

      const closeIdx = findClosingDelimiter(
        text,
        afterOpen,
        rule.delim,
        rule.wordBoundary
      );
      if (closeIdx !== -1 && closeIdx > afterOpen) {
        const innerText = text.slice(afterOpen, closeIdx);
        parseInto(innerText, mergeStyle(baseStyle, rule.style), out);
        i = closeIdx + rule.delim.length;
        matchedRule = true;
        break;
      }
    }

    if (matchedRule) continue;

    // 4. 普通字符
    pushSegment(out, ch, baseStyle);
    i++;
  }
}

/**
 * 将含行内 Markdown 语法的文本解析为扁平样式片段列表（纯同步、无 DOM 依赖）。
 */
export function tokenizeInlineMarkdown(text: string): InlineSegment[] {
  if (!text) return [];
  const segments: InlineSegment[] = [];
  parseInto(text, {}, segments);
  return segments;
}

/**
 * 剥离行内 Markdown 语法标记，返回可读纯文本（用于搜索匹配、剪贴板复制等）。
 */
export function stripInlineMarkdown(text: string): string {
  if (!text) return "";
  return tokenizeInlineMarkdown(text)
    .map((seg) => seg.text)
    .join("");
}
