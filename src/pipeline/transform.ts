import { MindNode, MindSheet, TransformOptions } from "../types";
import { stripInlineMarkdown } from "../utils/inlineMarkdown";

function findNodeById(node: MindNode, targetId: string): MindNode | null {
  if (node.id === targetId) return node;
  for (const child of node.children) {
    const found = findNodeById(child, targetId);
    if (found) return found;
  }
  return null;
}

function cloneNode(
  node: MindNode,
  children: MindNode[],
  hideNotes: boolean
): MindNode {
  return {
    id: node.id,
    parentId: node.parentId,
    depth: node.depth,
    title: node.title,
    notes: hideNotes ? undefined : node.notes,
    labels: node.labels ? [...node.labels] : undefined,
    href: node.href,
    links: node.links ? node.links.map((l) => ({ ...l })) : undefined,
    sourceLine: node.sourceLine,
    sourceFilePath: node.sourceFilePath,
    checked: node.checked,
    children,
  };
}

function matchesFilter(
  node: MindNode,
  queryLower: string,
  onlyUncheckedTodo: boolean
): boolean {
  if (onlyUncheckedTodo && node.checked !== false) {
    return false;
  }
  if (!queryLower) {
    return true;
  }
  const titleLower = node.title.toLowerCase();
  const plainTitleLower = stripInlineMarkdown(node.title).toLowerCase();
  if (titleLower.includes(queryLower) || plainTitleLower.includes(queryLower)) {
    return true;
  }
  if (node.notes && node.notes.toLowerCase().includes(queryLower)) {
    return true;
  }
  if (
    node.labels &&
    node.labels.some((lb) => lb.toLowerCase().includes(queryLower))
  ) {
    return true;
  }
  return false;
}

function recalcTree(
  node: MindNode,
  depth: number,
  parentId: string | null
): number {
  node.depth = depth;
  node.parentId = parentId;
  let count = 1;
  for (const c of node.children) {
    count += recalcTree(c, depth + 1, node.id);
  }
  return count;
}

/**
 * 对 MindSheet 执行纯函数式筛选、深度截断与局部聚焦管线
 */
export function transformSheet(
  sheet: MindSheet,
  options: TransformOptions
): MindSheet {
  if (!sheet.rootTopic) return sheet;

  const focusRoot = options.focusNodeId
    ? findNodeById(sheet.rootTopic, options.focusNodeId) ?? sheet.rootTopic
    : sheet.rootTopic;

  const queryLower = (options.searchQuery ?? "").trim().toLowerCase();
  const onlyUnchecked = Boolean(options.onlyUncheckedTodo);
  const hideNotes = Boolean(options.hideNotes);
  const maxDepth =
    typeof options.maxDepth === "number" && options.maxDepth >= 0
      ? options.maxDepth
      : null;

  const hasContentFilter = queryLower.length > 0 || onlyUnchecked;

  const filterWalk = (
    node: MindNode,
    relativeDepth: number,
    isRoot: boolean
  ): MindNode | null => {
    if (maxDepth !== null && relativeDepth > maxDepth) {
      return null;
    }

    const filteredChildren: MindNode[] = [];
    if (maxDepth === null || relativeDepth < maxDepth) {
      for (const child of node.children) {
        const res = filterWalk(child, relativeDepth + 1, false);
        if (res) filteredChildren.push(res);
      }
    }

    if (!hasContentFilter) {
      return cloneNode(node, filteredChildren, hideNotes);
    }

    const selfMatched = matchesFilter(node, queryLower, onlyUnchecked);
    if (selfMatched || filteredChildren.length > 0 || isRoot) {
      return cloneNode(node, filteredChildren, hideNotes);
    }
    return null;
  };

  const transformedRoot = filterWalk(focusRoot, 0, true);
  if (!transformedRoot) {
    return {
      id: sheet.id,
      title: sheet.title,
      rootTopic: null,
      topicCount: 0,
    };
  }

  const topicCount = recalcTree(transformedRoot, 0, null);
  return {
    id: sheet.id,
    title: sheet.title,
    rootTopic: transformedRoot,
    topicCount,
  };
}

