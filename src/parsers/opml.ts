import { MindNode, MindSheet } from "../types";

/**
 * 解析 OPML (.opml) 或 FreeMind (.mm) XML 文本为标准 MindSheet
 */
export function parseOpmlOrMmToSheet(
  xmlText: string,
  fallbackTitle: string,
  ext: "opml" | "mm"
): MindSheet {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  const parseErr = doc.getElementsByTagName("parsererror");
  if (parseErr && parseErr.length > 0) {
    throw new Error(`无效的 ${ext.toUpperCase()} XML 文件`);
  }

  if (ext === "mm") {
    return parseFreeMindDoc(doc, fallbackTitle);
  }
  return parseOpmlDoc(doc, fallbackTitle);
}

function parseOpmlDoc(doc: Document, fallbackTitle: string): MindSheet {
  const titleEl = doc.getElementsByTagName("title")[0];
  const docTitle = titleEl?.textContent?.trim() || fallbackTitle || "OPML 导图";
  const bodyEl = doc.getElementsByTagName("body")[0];
  if (!bodyEl) {
    throw new Error("OPML 文件中未找到 <body> 节点");
  }

  let seq = 0;
  let topicCount = 0;

  const walkOutline = (
    el: Element,
    depth: number,
    parentId: string | null
  ): MindNode => {
    topicCount++;
    const id = `opml-${seq++}`;
    const text =
      el.getAttribute("text") ||
      el.getAttribute("title") ||
      "（空白节点）";
    const note = el.getAttribute("_note") || el.getAttribute("note") || "";
    const href =
      el.getAttribute("url") ||
      el.getAttribute("htmlUrl") ||
      el.getAttribute("xmlUrl") ||
      "";
    const statusAttr = el.getAttribute("_status");
    const checked =
      statusAttr === "checked"
        ? true
        : statusAttr === "unchecked"
          ? false
          : undefined;

    const node: MindNode = {
      id,
      parentId,
      depth,
      title: text.trim(),
      notes: note.trim() || undefined,
      href: href.trim() || undefined,
      checked,
      children: [],
    };

    const childOutlines = Array.from(el.children).filter(
      (c) => c.tagName.toLowerCase() === "outline"
    );
    for (const child of childOutlines) {
      node.children.push(walkOutline(child, depth + 1, id));
    }
    return node;
  };

  const topOutlines = Array.from(bodyEl.children).filter(
    (c) => c.tagName.toLowerCase() === "outline"
  );
  if (topOutlines.length === 0) {
    throw new Error("OPML <body> 中未包含 <outline> 节点");
  }

  let rootTopic: MindNode;
  if (topOutlines.length === 1) {
    rootTopic = walkOutline(topOutlines[0], 0, null);
  } else {
    topicCount++;
    rootTopic = {
      id: "opml-root",
      parentId: null,
      depth: 0,
      title: docTitle,
      children: [],
    };
    for (const child of topOutlines) {
      rootTopic.children.push(walkOutline(child, 1, rootTopic.id));
    }
  }

  return {
    id: "opml-sheet",
    title: docTitle,
    rootTopic,
    topicCount,
  };
}

function parseFreeMindDoc(doc: Document, fallbackTitle: string): MindSheet {
  const mapEl = doc.getElementsByTagName("map")[0];
  if (!mapEl) {
    throw new Error("FreeMind (.mm) 文件中未找到 <map> 根节点");
  }
  const topNode = Array.from(mapEl.children).find(
    (c) => c.tagName.toLowerCase() === "node"
  );
  if (!topNode) {
    throw new Error("FreeMind <map> 中未找到 <node> 节点");
  }

  let seq = 0;
  let topicCount = 0;

  const walkNode = (
    el: Element,
    depth: number,
    parentId: string | null
  ): MindNode => {
    topicCount++;
    const id = el.getAttribute("ID") || `mm-${seq++}`;
    const text = el.getAttribute("TEXT") || "（空白节点）";
    const href = el.getAttribute("LINK") || "";

    const richContents = Array.from(el.children).filter(
      (c) => c.tagName.toLowerCase() === "richcontent"
    );
    let noteText = "";
    for (const rc of richContents) {
      if (rc.getAttribute("TYPE") === "NOTE") {
        noteText = (rc.textContent || "").trim();
      }
    }

    const node: MindNode = {
      id,
      parentId,
      depth,
      title: text.trim(),
      notes: noteText || undefined,
      href: href.trim() || undefined,
      children: [],
    };

    const childNodes = Array.from(el.children).filter(
      (c) => c.tagName.toLowerCase() === "node"
    );
    for (const child of childNodes) {
      node.children.push(walkNode(child, depth + 1, id));
    }
    return node;
  };

  const rootTopic = walkNode(topNode, 0, null);
  return {
    id: "mm-sheet",
    title: rootTopic.title || fallbackTitle || "FreeMind 导图",
    rootTopic,
    topicCount,
  };
}
