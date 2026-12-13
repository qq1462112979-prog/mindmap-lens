import { parseMarkdownToSheet } from "../parsers/markdown";
import { MarkdownSplitMode, MindNode, MindSheet } from "../types";
import { stripInlineMarkdown } from "./inlineMarkdown";

export interface ResolvedMocNote {
  path: string;
  title: string;
  markdown: string;
}

export type MocNoteResolver = (
  linkTarget: string,
  sourcePath: string
) => Promise<ResolvedMocNote | null>;

export interface MocAggregateOptions {
  maxLinkedNotes?: number;
  maxSubDepth?: number;
  maxSubNodesPerNote?: number;
  splitMode?: MarkdownSplitMode;
}

export interface MocAggregateResult {
  sheet: MindSheet;
  aggregatedNoteCount: number;
}

/**
 * 从外部子笔记路径提取不含扩展名的简洁显示名称
 */
export function formatExternalSourceName(sourceFilePath: string): string {
  const normalized = sourceFilePath.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  const fileName = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
  return fileName.replace(/\.md$/i, "") || fileName;
}

function cloneSubtree(node: MindNode): MindNode {
  return {
    id: node.id,
    parentId: node.parentId,
    depth: node.depth,
    title: node.title,
    notes: node.notes,
    labels: node.labels ? [...node.labels] : undefined,
    href: node.href,
    links: node.links ? node.links.map((l) => ({ ...l })) : undefined,
    sourceLine: node.sourceLine,
    sourceFilePath: node.sourceFilePath,
    checked: node.checked,
    children: node.children.map(cloneSubtree),
  };
}

const MD_HEADING_LINE_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;

interface ParsedWikilinkTarget {
  linkPath: string;
  headingPath: string[];
  isBlockRef: boolean;
  linkLabel: string;
  rawTarget: string;
}

function normalizeHeadingText(text: string): string {
  return stripInlineMarkdown(text).replace(/\s+/g, " ").trim().toLowerCase();
}

function normalizeRawHeadingText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function extractWikilinkTargets(node: MindNode): ParsedWikilinkTarget[] {
  const targets: ParsedWikilinkTarget[] = [];
  const seenKeys = new Set<string>();
  const candidates: Array<{ href: string; label: string }> =
    node.links && node.links.length > 0
      ? node.links.map((l) => ({ href: l.href, label: l.label }))
      : node.href
        ? [{ href: node.href, label: node.title }]
        : [];

  for (const item of candidates) {
    const m = item.href.trim().match(/^\[\[([^\]]+)\]\]$/);
    if (!m) continue;
    const beforeAlias = m[1].split("|")[0].trim();
    if (!beforeAlias) continue;

    const hashIdx = beforeAlias.indexOf("#");
    let linkPath: string;
    let headingPath: string[] = [];
    let isBlockRef = false;

    if (hashIdx === -1) {
      linkPath = beforeAlias.trim();
    } else {
      linkPath = beforeAlias.slice(0, hashIdx).trim();
      const subpath = beforeAlias.slice(hashIdx + 1).trim();
      if (subpath.startsWith("^")) {
        isBlockRef = true;
      } else if (subpath.length > 0) {
        headingPath = subpath
          .split("#")
          .map((seg) => seg.trim())
          .filter((seg) => seg.length > 0 && !seg.startsWith("^"));
      }
    }

    // 跳过空文件名（如 [[#本页标题]] 内部锚点）
    if (!linkPath) continue;

    const dedupKey = `${linkPath.toLowerCase()}#${headingPath.map(normalizeHeadingText).join("#")}${isBlockRef ? "#^" : ""}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    targets.push({
      linkPath,
      headingPath,
      isBlockRef,
      linkLabel: item.label,
      rawTarget: beforeAlias,
    });
  }
  return targets;
}

function getHeadingRawText(node: MindNode, markdownLines: string[]): string | null {
  if (node.id === "md-root" || typeof node.sourceLine !== "number") return null;
  const rawLine = markdownLines[node.sourceLine];
  if (typeof rawLine !== "string") return null;
  const match = rawLine.trim().match(MD_HEADING_LINE_RE);
  return match ? match[1].trim() : null;
}

function isHeadingNodeMatching(
  node: MindNode,
  expectedSegment: string,
  markdownLines: string[]
): boolean {
  const rawHeadingText = getHeadingRawText(node, markdownLines);
  if (rawHeadingText === null) return false;

  const expectedNorm = normalizeHeadingText(expectedSegment);
  const expectedRawNorm = normalizeRawHeadingText(expectedSegment);
  if (!expectedNorm && !expectedRawNorm) return false;

  if (normalizeHeadingText(node.title) === expectedNorm) return true;
  if (normalizeHeadingText(rawHeadingText) === expectedNorm) return true;
  if (normalizeRawHeadingText(rawHeadingText) === expectedRawNorm) return true;

  return false;
}

/**
 * 按文档顺序（前序 DFS）在解析树中查找匹配 `#标题` 或 `#父标题#子标题` 的真实 Markdown 标题节点。
 */
function findHeadingByPath(
  candidates: MindNode[],
  headingPath: string[],
  markdownLines: string[]
): MindNode | null {
  if (headingPath.length === 0) return null;
  const [head, ...rest] = headingPath;

  const search = (nodes: MindNode[]): MindNode | null => {
    for (const n of nodes) {
      if (isHeadingNodeMatching(n, head, markdownLines)) {
        if (rest.length === 0) return n;
        const nested = findHeadingByPath(n.children, rest, markdownLines);
        if (nested) return nested;
      }
      const deeper = search(n.children);
      if (deeper) return deeper;
    }
    return null;
  };

  return search(candidates);
}

function shouldExpandHeadingChildrenDirectly(
  targetHeading: MindNode,
  target: ParsedWikilinkTarget,
  nodeTitle: string,
  totalTargetsInNode: number
): boolean {
  if (totalTargetsInNode !== 1) return false;

  const nodePlain = normalizeHeadingText(nodeTitle);
  const headingPlain = normalizeHeadingText(targetHeading.title);
  const labelPlain = normalizeHeadingText(target.linkLabel);
  const rawTargetPlain = normalizeHeadingText(target.rawTarget);

  return (
    nodePlain === headingPlain ||
    nodePlain === labelPlain ||
    nodePlain === rawTargetPlain
  );
}

function buildSubNoteSkeletonNodes(
  subSheet: MindSheet,
  markdownLines: string[],
  noteTitle: string,
  notePath: string,
  mocSliceIdx: number,
  nodeTitle: string,
  target: ParsedWikilinkTarget,
  totalTargetsInNode: number,
  maxSubDepth: number,
  maxSubNodesPerNote: number
): MindNode[] {
  const subRoot = subSheet.rootTopic;
  if (!subRoot) return [];

  let entryNodes: MindNode[];

  if (target.headingPath.length > 0) {
    const searchRoots =
      subRoot.id === "md-root" ? subRoot.children : [subRoot];
    const matchedHeading = findHeadingByPath(
      searchRoots,
      target.headingPath,
      markdownLines
    );
    // 找不到指定 #标题 时直接跳过不挂载，避免误回退到整篇笔记的大标题
    if (!matchedHeading) return [];

    if (
      shouldExpandHeadingChildrenDirectly(
        matchedHeading,
        target,
        nodeTitle,
        totalTargetsInNode
      )
    ) {
      entryNodes = matchedHeading.children;
    } else {
      entryNodes = [matchedHeading];
    }
  } else if (subRoot.id === "md-root") {
    entryNodes = subRoot.children;
  } else {
    const subRootPlain = normalizeHeadingText(subRoot.title);
    const noteTitleLower = noteTitle.trim().toLowerCase();
    const nodePlainLower = normalizeHeadingText(nodeTitle);
    if (subRootPlain === noteTitleLower || subRootPlain === nodePlainLower) {
      entryNodes = subRoot.children;
    } else {
      entryNodes = [subRoot];
    }
  }

  const makeNode = (src: MindNode): MindNode => ({
    id: `moc-${mocSliceIdx}-${src.id}`,
    parentId: null,
    depth: 0,
    title: src.title,
    labels: src.labels ? [...src.labels] : undefined,
    href: src.href,
    links: src.links ? src.links.map((l) => ({ ...l })) : undefined,
    sourceLine: src.sourceLine,
    sourceFilePath: notePath,
    checked: src.checked,
    children: [],
  });

  // 按层广度优先（BFS）截取，确保浅层同级分支全部保留后再向下分配节点预算
  const result: MindNode[] = [];
  const queue: Array<{ src: MindNode; out: MindNode; relDepth: number }> = [];
  let count = 0;

  for (const n of entryNodes) {
    if (count >= maxSubNodesPerNote) break;
    const out = makeNode(n);
    result.push(out);
    count++;
    if (1 < maxSubDepth) {
      queue.push({ src: n, out, relDepth: 1 });
    }
  }

  for (let head = 0; head < queue.length && count < maxSubNodesPerNote; head++) {
    const item = queue[head];
    const nextDepth = item.relDepth + 1;
    if (nextDepth > maxSubDepth) continue;
    for (const c of item.src.children) {
      if (count >= maxSubNodesPerNote) break;
      const childOut = makeNode(c);
      item.out.children.push(childOut);
      count++;
      if (nextDepth < maxSubDepth) {
        queue.push({ src: c, out: childOut, relDepth: nextDepth });
      }
    }
  }

  return result;
}

function recalcHierarchy(
  node: MindNode,
  depth: number,
  parentId: string | null
): number {
  node.depth = depth;
  node.parentId = parentId;
  let total = 1;
  for (const c of node.children) {
    total += recalcHierarchy(c, depth + 1, node.id);
  }
  return total;
}

/**
 * MOC 多笔记聚合器：围绕当前笔记及其一层 [[双链]] 子笔记的标题骨架拼接跨笔记概览导图，
 * 支持 `[[文件名#标题]]` 与 `[[文件名#父标题#子标题]]` 局部子树聚合，
 * 内置已访问去重（防自引用与环路）与篇数/节点数上限保护。
 */
export async function aggregateMocSheet(
  baseSheet: MindSheet,
  rootFilePath: string,
  resolveNote: MocNoteResolver,
  options: MocAggregateOptions = {}
): Promise<MocAggregateResult> {
  if (!baseSheet.rootTopic) {
    return { sheet: baseSheet, aggregatedNoteCount: 0 };
  }

  const maxLinkedNotes = Math.max(1, options.maxLinkedNotes ?? 20);
  const maxSubDepth = Math.max(1, options.maxSubDepth ?? 2);
  const maxSubNodesPerNote = Math.max(5, options.maxSubNodesPerNote ?? 40);
  const splitMode = options.splitMode ?? "mixed";

  const clonedRoot = cloneSubtree(baseSheet.rootTopic);
  const visitedKeys = new Set<string>([rootFilePath]);
  const aggregatedFilePaths = new Set<string>();
  const resolvedCache = new Map<string, ResolvedMocNote | null>();
  const parsedCache = new Map<string, { sheet: MindSheet; lines: string[] }>();

  const nodesInOrder: MindNode[] = [];
  const collect = (node: MindNode): void => {
    nodesInOrder.push(node);
    for (const c of node.children) collect(c);
  };
  collect(clonedRoot);

  let aggregatedSliceCount = 0;

  for (const node of nodesInOrder) {
    if (aggregatedSliceCount >= maxLinkedNotes) break;
    const targets = extractWikilinkTargets(node);
    if (targets.length === 0) continue;

    for (const target of targets) {
      if (aggregatedSliceCount >= maxLinkedNotes) break;

      let resolved = resolvedCache.get(target.linkPath);
      if (resolved === undefined) {
        resolved = await resolveNote(target.linkPath, rootFilePath);
        resolvedCache.set(target.linkPath, resolved);
      }
      if (!resolved || resolved.path === rootFilePath) continue;

      const headingKey = target.headingPath.map(normalizeHeadingText).join("#");
      const visitKey = headingKey ? `${resolved.path}#${headingKey}` : resolved.path;
      if (visitedKeys.has(visitKey)) continue;

      let parsed = parsedCache.get(resolved.path);
      if (!parsed) {
        parsed = {
          sheet: parseMarkdownToSheet(resolved.markdown, {
            title: resolved.title,
            mode: splitMode,
          }),
          lines: resolved.markdown.split(/\r?\n/),
        };
        parsedCache.set(resolved.path, parsed);
      }

      const nextSliceIdx = aggregatedSliceCount + 1;
      const skeletonNodes = buildSubNoteSkeletonNodes(
        parsed.sheet,
        parsed.lines,
        resolved.title,
        resolved.path,
        nextSliceIdx,
        node.title,
        target,
        targets.length,
        maxSubDepth,
        maxSubNodesPerNote
      );

      visitedKeys.add(visitKey);

      if (skeletonNodes.length > 0) {
        aggregatedSliceCount = nextSliceIdx;
        aggregatedFilePaths.add(resolved.path);
        node.children.push(...skeletonNodes);
      }
    }
  }

  const topicCount = recalcHierarchy(clonedRoot, 0, null);
  return {
    sheet: {
      id: baseSheet.id,
      title: baseSheet.title,
      rootTopic: clonedRoot,
      topicCount,
    },
    aggregatedNoteCount: aggregatedFilePaths.size,
  };
}

