import { MindLink, MindNode, MindSheet } from "../types";

export interface ExportMarkdownOptions {
  /** 最多使用几级 # 标题（1~6，默认 3，即 # / ## / ###，更深层级转为缩进列表） */
  maxHeadingLevel?: number;
  /** 是否导出节点备注（默认 true） */
  includeNotes?: boolean;
}

const MD_STRUCTURAL_LINE_RE =
  /^(?:#{1,6}\s+|(?:[-*+]|\d+\.)\s+|-{3,}|\*{3,}|_{3,}|<!--|!\[\[|!\[[^\]]*\]\()/;

function sanitizeInlineTitle(title: string): string {
  const singleLine = title.replace(/\r?\n+/g, " ").replace(/\s{2,}/g, " ").trim();
  return singleLine || "未命名节点";
}

function formatLinkToken(link: MindLink): string {
  const href = link.href.trim();
  if (!href) return "";
  if (href.startsWith("[[") && href.endsWith("]]")) {
    const inner = href.slice(2, -2).trim();
    const label = link.label.trim();
    if (label && label !== inner && !inner.includes("|")) {
      return `[[${inner}|${label}]]`;
    }
    return `[[${inner}]]`;
  }
  const label = link.label.trim();
  const safeLabel =
    label && label !== href ? label.replace(/[[\]]/g, "") : "链接";
  return `[${safeLabel}](${href})`;
}

function formatTagToken(rawLabel: string): string | null {
  const cleaned = rawLabel
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "_")
    .replace(/[.,;:!?()[\]{}"'`]+$/g, "");
  if (!cleaned || /^\d+$/.test(cleaned)) return null;
  return `#${cleaned}`;
}

function formatNodeLineContent(node: MindNode): string {
  const parts: string[] = [sanitizeInlineTitle(node.title)];
  const baseLower = parts[0].toLowerCase();

  const links: MindLink[] =
    node.links && node.links.length > 0
      ? node.links
      : node.href
        ? [{ label: node.href, href: node.href }]
        : [];

  for (const link of links) {
    const href = link.href.trim();
    if (!href) continue;
    if (href.startsWith("[[") && href.endsWith("]]")) {
      const inner = href.slice(2, -2).split("|")[0].trim().toLowerCase();
      if (baseLower.includes(`[[${inner}`)) continue;
    } else if (baseLower.includes(href.toLowerCase())) {
      continue;
    }
    const token = formatLinkToken(link);
    if (token) parts.push(token);
  }

  for (const rawLabel of node.labels ?? []) {
    const tag = formatTagToken(rawLabel);
    if (!tag) continue;
    if (baseLower.includes(tag.toLowerCase())) continue;
    parts.push(tag);
  }

  return parts.join(" ");
}

function formatNotesLines(notes: string, indent: string): string[] {
  const rawLines = notes.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCodeFence = false;
  let fenceChar = "";
  let prevBlank = true;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (!inCodeFence) {
        inCodeFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inCodeFence = false;
        fenceChar = "";
      }
      out.push(`${indent}${trimmed}`);
      prevBlank = false;
      continue;
    }

    if (inCodeFence) {
      out.push(`${indent}${rawLine}`);
      prevBlank = false;
      continue;
    }

    if (!trimmed) {
      if (!prevBlank) {
        out.push("");
        prevBlank = true;
      }
      continue;
    }

    prevBlank = false;
    if (trimmed.startsWith(">")) {
      out.push(`${indent}${trimmed}`);
    } else if (MD_STRUCTURAL_LINE_RE.test(trimmed)) {
      out.push(`${indent}> ${trimmed}`);
    } else {
      out.push(`${indent}${trimmed}`);
    }
  }

  while (out.length > 0 && out[out.length - 1] === "") {
    out.pop();
  }
  return out;
}

/**
 * 将 MindSheet（或聚焦子树）单向导出为可被 parseMarkdownToSheet 无损回读的「标题 + 缩进列表」Markdown 文本
 */
export function exportSheetToMarkdown(
  sheet: MindSheet,
  options: ExportMarkdownOptions = {}
): string {
  const root = sheet.rootTopic;
  if (!root) return "";

  const maxHeadingLevel = Math.max(
    1,
    Math.min(6, Math.round(options.maxHeadingLevel ?? 3))
  );
  const includeNotes = options.includeNotes ?? true;
  const lines: string[] = [];

  const emitNode = (node: MindNode, depth: number): void => {
    const content = formatNodeLineContent(node);

    if (depth < maxHeadingLevel) {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
      }
      const hashes = "#".repeat(depth + 1);
      const taskPrefix =
        typeof node.checked === "boolean"
          ? node.checked
            ? "[已完成] "
            : "[待办] "
          : "";
      lines.push(`${hashes} ${taskPrefix}${content}`);

      if (includeNotes && node.notes?.trim()) {
        const noteLines = formatNotesLines(node.notes, "");
        if (noteLines.length > 0) {
          lines.push(...noteLines);
        }
      }
    } else {
      const indent = "  ".repeat(depth - maxHeadingLevel);
      const taskPrefix =
        typeof node.checked === "boolean"
          ? node.checked
            ? "[x] "
            : "[ ] "
          : "";
      lines.push(`${indent}- ${taskPrefix}${content}`);

      if (includeNotes && node.notes?.trim()) {
        const noteLines = formatNotesLines(node.notes, `${indent}  `);
        if (noteLines.length > 0) {
          lines.push(...noteLines);
        }
      }
    }

    for (const child of node.children) {
      emitNode(child, depth + 1);
    }
  };

  emitNode(root, 0);
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

export function sanitizeMarkdownFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim() || "mindmap";
}

