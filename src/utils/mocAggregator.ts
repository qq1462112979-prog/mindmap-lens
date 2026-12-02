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

function extractWikilinkTargets(node: MindNode): string[] {
  const targets: string[] = [];
  const candidates =
    node.links && node.links.length > 0
      ? node.links.map((l) => l.href)
      : node.href
        ? [node.href]
        : [];

  for (const raw of candidates) {
    const m = raw.trim().match(/^\[\[([^\]]+)\]\]$/);
    if (!m) continue;
    const clean = m[1].split("|")[0].split("#")[0].split("^")[0].trim();
    if (clean && !targets.includes(clean)) {
      targets.push(clean);
    }
  }
  return targets;
}

function buildSubNoteSkeletonNodes(
  markdown: string,
  noteTitle: string,
  notePath: string,
  mocNoteIdx: number,
  nodeTitle: string,
  maxSubDepth: number,
  maxSubNodesPerNote: number,
  splitMode: MarkdownSplitMode
): MindNode[] {
  const subSheet = parseMarkdownToSheet(markdown, {
    title: noteTitle,
    mode: splitMode,
  });
  const subRoot = subSheet.rootTopic;
  if (!subRoot) return [];

  let entryNodes: MindNode[];
  if (subRoot.id === "md-root") {
    entryNodes = subRoot.children;
  } else {
    const subRootPlain = stripInlineMarkdown(subRoot.title).trim().toLowerCase();
    const noteTitleLower = noteTitle.trim().toLowerCase();
    const nodePlainLower = stripInlineMarkdown(nodeTitle).trim().toLowerCase();
    if (subRootPlain === noteTitleLower || subRootPlain === nodePlainLower) {
      entryNodes = subRoot.children;
    } else {
      entryNodes = [subRoot];
    }
  }

  const makeNode = (src: MindNode): MindNode => ({
    id: `moc-${mocNoteIdx}-${src.id}`,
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
  const visitedPaths = new Set<string>([rootFilePath]);

  const nodesInOrder: MindNode[] = [];
  const collect = (node: MindNode): void => {
    nodesInOrder.push(node);
    for (const c of node.children) collect(c);
  };
  collect(clonedRoot);

  let aggregatedNoteCount = 0;

  for (const node of nodesInOrder) {
    if (aggregatedNoteCount >= maxLinkedNotes) break;
    const targets = extractWikilinkTargets(node);
    if (targets.length === 0) continue;

    for (const target of targets) {
      if (aggregatedNoteCount >= maxLinkedNotes) break;
      const resolved = await resolveNote(target, rootFilePath);
      if (!resolved || visitedPaths.has(resolved.path)) continue;

      visitedPaths.add(resolved.path);
      aggregatedNoteCount++;

      const skeletonNodes = buildSubNoteSkeletonNodes(
        resolved.markdown,
        resolved.title,
        resolved.path,
        aggregatedNoteCount,
        node.title,
        maxSubDepth,
        maxSubNodesPerNote,
        splitMode
      );

      if (skeletonNodes.length > 0) {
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
    aggregatedNoteCount,
  };
}

