import { App, Notice, TFile } from "obsidian";
import { MindNode } from "../types";

export interface OpenLinkContext {
  app: App;
  sourcePath: string;
  onFocusTopicId?: (topicId: string) => void;
}

/**
 * 统一处理导图/大纲节点内的各类链接跳转：
 * 1. xmind:#<topicId> -> 导图内部节点定位
 * 2. [[wikilink]] / obsidian://open -> Obsidian 库内笔记或附件打开
 * 3. http(s):// -> 系统浏览器打开
 * 4. 库内相对路径或 file:// 本地路径 -> 优先用 Vault / 系统默认程序打开
 */
export async function openMindNodeLink(
  rawHref: string,
  _node: MindNode,
  ctx: OpenLinkContext
): Promise<void> {
  const href = rawHref.trim();
  if (!href) return;

  // 1. XMind 画布内主题跳转
  if (href.startsWith("xmind:#")) {
    const topicId = href.slice("xmind:#".length).trim();
    if (topicId && ctx.onFocusTopicId) {
      ctx.onFocusTopicId(topicId);
    } else {
      new Notice(`未找到画布内目标节点：${topicId}`);
    }
    return;
  }

  // 2. Obsidian 双链 [[target]] 或 [[target|alias]]
  if (href.startsWith("[[") && href.endsWith("]]")) {
    const inner = href.slice(2, -2);
    const target = inner.split("|")[0].trim();
    await openVaultLink(ctx.app, target, ctx.sourcePath);
    return;
  }

  // 3. obsidian://open?file=...
  if (href.startsWith("obsidian://")) {
    try {
      const url = new URL(href);
      const fileParam = url.searchParams.get("file");
      if (fileParam) {
        await openVaultLink(ctx.app, decodeURIComponent(fileParam), ctx.sourcePath);
        return;
      }
    } catch {
      // 回落给系统协议处理
    }
    window.open(href, "_blank", "noopener");
    return;
  }

  // 4. Web 外部链接
  if (/^https?:\/\//i.test(href)) {
    window.open(href, "_blank", "noopener");
    return;
  }

  // 5. 本地 file:// 链接
  if (/^file:\/\//i.test(href)) {
    const opened = tryOpenLocalPath(href);
    if (!opened) {
      window.open(href, "_blank", "noopener");
    }
    return;
  }

  // 6. 库内相对路径 / 附件名（如 法规校核项清单.xlsx 或 ./notes/a.md）
  const decoded = decodeURIComponent(href).replace(/^\.\//, "");
  await openVaultLink(ctx.app, decoded, ctx.sourcePath);
}

async function openVaultLink(
  app: App,
  linkTarget: string,
  sourcePath: string
): Promise<void> {
  const cleanTarget = linkTarget.split("#")[0].trim();
  const dest: TFile | null = cleanTarget
    ? app.metadataCache.getFirstLinkpathDest(cleanTarget, sourcePath)
    : null;

  // 非 Markdown/Canvas/XMind 的二进制附件（如 .xlsx / .pdf / .docx），优先调用系统默认程序打开
  if (
    dest &&
    !["md", "canvas", "xmind"].includes(dest.extension.toLowerCase())
  ) {
    const appWithExt = app as unknown as {
      openWithDefaultApp?: (path: string) => void;
    };
    if (typeof appWithExt.openWithDefaultApp === "function") {
      appWithExt.openWithDefaultApp(dest.path);
      return;
    }
  }

  try {
    await app.workspace.openLinkText(linkTarget, sourcePath, false);
  } catch (err) {
    new Notice(
      `无法打开链接 "${linkTarget}"：${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function tryOpenLocalPath(fileUrl: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electron = require("electron") as {
      shell?: { openExternal?: (u: string) => Promise<void> };
    };
    if (electron?.shell?.openExternal) {
      void electron.shell.openExternal(fileUrl);
      return true;
    }
  } catch {
    // 非桌面端忽略
  }
  return false;
}

