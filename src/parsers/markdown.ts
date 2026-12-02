import { MarkdownSplitMode, MindLink, MindNode, MindSheet } from "../types";

export interface ParseMarkdownOptions {
  title: string;
  mode: MarkdownSplitMode;
}

interface HeadingFrame {
  level: number;
  node: MindNode;
}

interface ListFrame {
  indent: number;
  node: MindNode;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const LIST_RE = /^(\s*)(?:[-*+]|\d+\.)\s+(.*)$/;
const TASK_RE = /^\[( |x|X)\]\s+(.*)$/;
const DECORATIVE_HEADING_RE = /^#{1,6}\s+(.+)$/;
const HR_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const HTML_COMMENT_RE = /^<!--[\s\S]*-->$/;
const IMAGE_EMBED_RE = /^(?:!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\))$/;
const TAG_RE = /(?:^|\s)#([^\s#.,;:!?()[\]{}"'`]+)/g;
const WIKILINK_G_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
const MDLINK_G_RE = /\[([^\]]+)\]\(([^)]+)\)/g;
const BARE_URL_G_RE = /(https?:\/\/[^\s)]+)/g;

function computeIndentWidth(rawIndent: string): number {
  let width = 0;
  for (let i = 0; i < rawIndent.length; i++) {
    width += rawIndent[i] === "\t" ? 4 : 1;
  }
  return width;
}

export function extractInlineMeta(rawText: string): {
  title: string;
  labels: string[];
  href?: string;
  links?: MindLink[];
} {
  let text = rawText.trim();
  const labels: string[] = [];
  const links: MindLink[] = [];

  // 1. 先提取所有 Markdown 链接、Wiki 双链，再提取裸 URL，避免 URL 内 #anchor 被误识别为标签
  text = text.replace(MDLINK_G_RE, (_full, label: string, url: string) => {
    const cleanUrl = url.trim();
    const cleanLabel = label.trim() || cleanUrl;
    links.push({ label: cleanLabel, href: cleanUrl });
    return cleanLabel;
  });

  text = text.replace(WIKILINK_G_RE, (_full, target: string, alias?: string) => {
    const cleanTarget = target.trim();
    const cleanLabel = (alias || cleanTarget).trim();
    links.push({ label: cleanLabel, href: `[[${cleanTarget}]]` });
    return cleanLabel;
  });

  const bareMatches = text.match(BARE_URL_G_RE);
  if (bareMatches) {
    for (const url of bareMatches) {
      if (!links.some((l) => l.href === url)) {
        links.push({ label: url, href: url });
      }
    }
  }

  // 2. 从剩余可读文本中提取 #tag 标签（保留裸 URL 自身外，先临时遮蔽裸 URL 再提取标签）
  const maskedUrls: string[] = [];
  let textForTags = text.replace(BARE_URL_G_RE, (u) => {
    const idx = maskedUrls.push(u) - 1;
    return `__MMS_URL_${idx}__`;
  });

  textForTags = textForTags.replace(TAG_RE, (full, tag: string) => {
    if (!/^\d+$/.test(tag)) {
      labels.push(`#${tag}`);
      return "";
    }
    return full;
  });

  text = textForTags.replace(/__MMS_URL_(\d+)__/g, (_, idx: string) => {
    return maskedUrls[Number(idx)] ?? "";
  });

  return {
    title: text.replace(/\s{2,}/g, " ").trim() || rawText.trim(),
    labels,
    href: links[0]?.href,
    links: links.length > 0 ? links : undefined,
  };
}

function recalculateDepths(node: MindNode, depth: number): number {
  node.depth = depth;
  let count = 1;
  for (const child of node.children) {
    child.parentId = node.id;
    count += recalculateDepths(child, depth + 1);
  }
  return count;
}

/**
 * 将 Markdown 文本解析为标准 MindSheet（保留 sourceLine 行号映射，兼容混合列表标题 `- ### 标题`）
 */
export function parseMarkdownToSheet(
  markdown: string,
  options: ParseMarkdownOptions
): MindSheet {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const mode = options.mode;

  let lineStart = 0;
  // 跳过开头 YAML Frontmatter
  if (lines.length > 0 && lines[0].trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---" || lines[i].trim() === "...") {
        lineStart = i + 1;
        break;
      }
    }
  }

  const virtualRoot: MindNode = {
    id: "md-root",
    parentId: null,
    depth: 0,
    title: options.title || "未命名笔记",
    sourceLine: 0,
    children: [],
  };

  let headingStack: HeadingFrame[] = [];
  let listStack: ListFrame[] = [];
  let lastCreatedNode: MindNode | null = null;
  let pendingNoteBlank = false;
  let inCodeFence = false;
  let codeFenceMarker = "";
  let codeFenceIndent = "";
  let nodeSeq = 0;

  const nextId = (lineIdx: number): string => `md-L${lineIdx}-${nodeSeq++}`;

  const getActiveHeadingParent = (): MindNode => {
    return headingStack.length > 0
      ? headingStack[headingStack.length - 1].node
      : virtualRoot;
  };

  for (let i = lineStart; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // 围栏代码块处理：把代码块作为最近节点的备注（剥离列表外层缩进以保持代码块内部缩进干净）
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      let fenceOutLine = trimmed;
      if (!inCodeFence) {
        inCodeFence = true;
        codeFenceMarker = fenceMatch[1][0];
        codeFenceIndent = (rawLine.match(/^(\s*)/)?.[1] ?? "");
      } else if (trimmed.startsWith(codeFenceMarker.repeat(3))) {
        inCodeFence = false;
        codeFenceMarker = "";
        codeFenceIndent = "";
      } else {
        fenceOutLine =
          codeFenceIndent && rawLine.startsWith(codeFenceIndent)
            ? rawLine.slice(codeFenceIndent.length)
            : rawLine;
      }
      if (lastCreatedNode) {
        const sep = pendingNoteBlank ? "\n\n" : "\n";
        lastCreatedNode.notes = lastCreatedNode.notes
          ? `${lastCreatedNode.notes}${sep}${fenceOutLine}`
          : fenceOutLine;
        pendingNoteBlank = false;
      }
      continue;
    }

    if (inCodeFence) {
      if (lastCreatedNode) {
        const bodyLine =
          codeFenceIndent && rawLine.startsWith(codeFenceIndent)
            ? rawLine.slice(codeFenceIndent.length)
            : rawLine;
        lastCreatedNode.notes = lastCreatedNode.notes
          ? `${lastCreatedNode.notes}\n${bodyLine}`
          : bodyLine;
      }
      continue;
    }

    if (!trimmed) {
      if (lastCreatedNode?.notes) {
        pendingNoteBlank = true;
      }
      continue;
    }

    if (
      HR_RE.test(trimmed) ||
      HTML_COMMENT_RE.test(trimmed) ||
      IMAGE_EMBED_RE.test(trimmed)
    ) {
      continue;
    }

    // 1. 纯标题行（headings-only / mixed 模式）
    const headingMatch = mode !== "lists-only" ? rawLine.match(HEADING_RE) : null;
    if (headingMatch) {
      const level = headingMatch[1].length;
      const meta = extractInlineMeta(headingMatch[2]);
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1].level >= level
      ) {
        headingStack.pop();
      }
      const parent = getActiveHeadingParent();
      const node: MindNode = {
        id: nextId(i),
        parentId: parent.id,
        depth: parent.depth + 1,
        title: meta.title,
        labels: meta.labels.length > 0 ? meta.labels : undefined,
        href: meta.href,
        links: meta.links,
        sourceLine: i,
        children: [],
      };
      parent.children.push(node);
      headingStack.push({ level, node });
      listStack = [];
      lastCreatedNode = node;
      pendingNoteBlank = false;
      continue;
    }

    // 2. 列表行（lists-only / mixed 模式）
    const listMatch = mode !== "headings-only" ? rawLine.match(LIST_RE) : null;
    if (listMatch) {
      const indent = computeIndentWidth(listMatch[1]);
      let itemBody = listMatch[2].trim();

      let checked: boolean | undefined;
      const taskMatch = itemBody.match(TASK_RE);
      if (taskMatch) {
        checked = taskMatch[1].toLowerCase() === "x";
        itemBody = taskMatch[2].trim();
      }

      // 兼容 `- ### 发动机系统` 这类混合装饰写法：剥离前缀但仍按列表缩进分层
      const decoMatch = itemBody.match(DECORATIVE_HEADING_RE);
      if (decoMatch) {
        itemBody = decoMatch[1].trim();
      }

      const meta = extractInlineMeta(itemBody);

      while (
        listStack.length > 0 &&
        listStack[listStack.length - 1].indent >= indent
      ) {
        listStack.pop();
      }

      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : getActiveHeadingParent();

      const node: MindNode = {
        id: nextId(i),
        parentId: parent.id,
        depth: parent.depth + 1,
        title: meta.title,
        labels: meta.labels.length > 0 ? meta.labels : undefined,
        href: meta.href,
        links: meta.links,
        sourceLine: i,
        checked,
        children: [],
      };
      parent.children.push(node);
      listStack.push({ indent, node });
      lastCreatedNode = node;
      pendingNoteBlank = false;
      continue;
    }

    // 3. 普通正文 / 引用 / 表格行：保留原始 Markdown 结构供详情浮窗富文本渲染
    if (lastCreatedNode) {
      const noteLine = trimmed;
      if (noteLine) {
        const sep = pendingNoteBlank ? "\n\n" : "\n";
        lastCreatedNode.notes = lastCreatedNode.notes
          ? `${lastCreatedNode.notes}${sep}${noteLine}`
          : noteLine;
        pendingNoteBlank = false;
      }
    }
  }

  // 若虚拟根节点下只有一个顶级节点，直接提升它为根节点，避免多出一层冗余包装
  let rootTopic: MindNode = virtualRoot;
  if (virtualRoot.children.length === 1) {
    rootTopic = virtualRoot.children[0];
    rootTopic.parentId = null;
  }

  const topicCount = recalculateDepths(rootTopic, 0);

  return {
    id: "markdown-sheet",
    title: options.title || "Markdown 导图",
    rootTopic,
    topicCount,
  };
}

