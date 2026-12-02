import { MindNode, SheetReadingState, ViewportState } from "../types";
import { stripInlineMarkdown } from "./inlineMarkdown";

export const MAX_SAVED_EXPANDED_KEYS = 2000;

/**
 * 校验并规范化视口缩放与偏移状态
 */
export function normalizeViewportState(
  raw?: Partial<ViewportState> | null
): ViewportState | undefined {
  if (!raw) return undefined;
  if (
    typeof raw.scale !== "number" ||
    !Number.isFinite(raw.scale) ||
    typeof raw.panX !== "number" ||
    !Number.isFinite(raw.panX) ||
    typeof raw.panY !== "number" ||
    !Number.isFinite(raw.panY)
  ) {
    return undefined;
  }
  return {
    scale: Math.min(2.5, Math.max(0.2, Math.round(raw.scale * 1000) / 1000)),
    panX: Math.round(raw.panX * 10) / 10,
    panY: Math.round(raw.panY * 10) / 10,
  };
}

function normalizeTitleSegment(title: string): string {
  const plain = stripInlineMarkdown(title).replace(/\s+/g, " ").trim();
  return encodeURIComponent(plain || "(empty)");
}

/**
 * 为整棵树生成稳定的“标题路径签名”映射（同父级同名兄弟按出现序号 #0/#1 消歧），
 * 用于 Markdown / OPML / MM 等无稳定 node.id 的文件跨次打开恢复展开态。
 */
export function buildNodePathKeyMap(root: MindNode): {
  idToPath: Map<string, string>;
  pathToId: Map<string, string>;
} {
  const idToPath = new Map<string, string>();
  const pathToId = new Map<string, string>();

  const walk = (node: MindNode, key: string): void => {
    idToPath.set(node.id, key);
    if (!pathToId.has(key)) {
      pathToId.set(key, node.id);
    }
    const siblingCounts = new Map<string, number>();
    for (const child of node.children) {
      const seg = normalizeTitleSegment(child.title);
      const occ = siblingCounts.get(seg) ?? 0;
      siblingCounts.set(seg, occ + 1);
      walk(child, `${key}/${seg}#${occ}`);
    }
  };

  walk(root, "$root");
  return { idToPath, pathToId };
}

/**
 * 采集当前画布的折叠展开集合、选中节点与视口状态（按广度优先截断超大规模展开列表）
 */
export function captureSheetReadingState(
  root: MindNode,
  expandedIds: Set<string>,
  selectedNodeId: string | null,
  keyMode: "id" | "path",
  viewport?: ViewportState,
  maxKeys = MAX_SAVED_EXPANDED_KEYS
): SheetReadingState {
  const pathMaps = keyMode === "path" ? buildNodePathKeyMap(root) : null;
  const expandedKeys: string[] = [];

  const queue: MindNode[] = [root];
  let head = 0;
  while (head < queue.length && expandedKeys.length < maxKeys) {
    const node = queue[head++];
    if (node.children.length > 0 && expandedIds.has(node.id)) {
      const key =
        keyMode === "id" ? node.id : pathMaps?.idToPath.get(node.id);
      if (key) expandedKeys.push(key);
    }
    for (const child of node.children) {
      queue.push(child);
    }
  }

  let selectedKey: string | null = null;
  if (selectedNodeId) {
    selectedKey =
      keyMode === "id"
        ? selectedNodeId
        : (pathMaps?.idToPath.get(selectedNodeId) ?? null);
  }

  return {
    expandedKeys,
    keyMode,
    selectedKey,
    viewport: normalizeViewportState(viewport),
  };
}

export interface RestoredSheetState {
  expandedIds: Set<string>;
  selectedNodeId: string | null;
  viewport?: ViewportState;
  /** 当历史记录非空但完全无法匹配新树时置为 true，提示调用方回退到默认展开深度 */
  fallbackToDefault: boolean;
}

/**
 * 将持久化阅读态恢复为当前树的 expandedIds 与 selectedNodeId
 */
export function restoreSheetReadingState(
  root: MindNode,
  saved: SheetReadingState
): RestoredSheetState {
  const expandedIds = new Set<string>();
  const validNodeIds = new Set<string>();
  const expandableIds = new Set<string>();

  const walk = (node: MindNode): void => {
    validNodeIds.add(node.id);
    if (node.children.length > 0) expandableIds.add(node.id);
    for (const child of node.children) walk(child);
  };
  walk(root);

  const pathMaps =
    saved.keyMode === "path" ? buildNodePathKeyMap(root) : null;

  for (const key of saved.expandedKeys) {
    const targetId =
      saved.keyMode === "id" ? key : pathMaps?.pathToId.get(key);
    if (targetId && expandableIds.has(targetId)) {
      expandedIds.add(targetId);
    }
  }

  let selectedNodeId: string | null = null;
  if (saved.selectedKey) {
    const candidate =
      saved.keyMode === "id"
        ? saved.selectedKey
        : pathMaps?.pathToId.get(saved.selectedKey);
    if (candidate && validNodeIds.has(candidate)) {
      selectedNodeId = candidate;
    }
  }

  const fallbackToDefault =
    saved.expandedKeys.length > 0 && expandedIds.size === 0;

  return {
    expandedIds,
    selectedNodeId,
    viewport: normalizeViewportState(saved.viewport),
    fallbackToDefault,
  };
}

