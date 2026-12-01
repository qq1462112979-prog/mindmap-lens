import { MindNode, MindSheet, ParsedXMindResult } from "../types";
import { MiniZipReader } from "./zip";

interface RawJsonAttributedSegment {
  text?: string;
}

interface RawJsonNotes {
  plain?: {
    content?: string;
  };
}

interface RawJsonTopic {
  id?: string;
  title?: string;
  attributedTitle?: RawJsonAttributedSegment[];
  notes?: RawJsonNotes | string;
  labels?: string[];
  href?: string;
  children?: {
    attached?: RawJsonTopic[];
    detached?: RawJsonTopic[];
  };
}

interface RawJsonSheet {
  id?: string;
  title?: string;
  rootTopic?: RawJsonTopic;
}

/**
 * 解析 XMind 文件（支持 XMind Zen/2020+ content.json 与 XMind 8 content.xml）
 */
export async function parseXMindBuffer(
  arrayBuffer: ArrayBuffer
): Promise<ParsedXMindResult> {
  const zip = new MiniZipReader(arrayBuffer);

  let thumbnailBytes: Uint8Array | null = null;
  let thumbnailMimeType = "image/png";
  if (zip.has("Thumbnails/thumbnail.png")) {
    thumbnailBytes = await zip.readBytes("Thumbnails/thumbnail.png");
    thumbnailMimeType = "image/png";
  } else if (zip.has("Thumbnails/thumbnail.jpg")) {
    thumbnailBytes = await zip.readBytes("Thumbnails/thumbnail.jpg");
    thumbnailMimeType = "image/jpeg";
  }

  let sheets: MindSheet[] = [];
  const jsonText = await zip.readText("content.json");
  if (jsonText) {
    const rawSheets = JSON.parse(jsonText) as RawJsonSheet[];
    if (!Array.isArray(rawSheets) || rawSheets.length === 0) {
      throw new Error("content.json 中未包含有效的画布数据");
    }
    sheets = rawSheets.map((s, idx) => normalizeJsonSheet(s, idx));
  } else {
    const xmlText = await zip.readText("content.xml");
    if (!xmlText) {
      throw new Error("未在 .xmind 文件中找到 content.json 或 content.xml");
    }
    sheets = parseXmlSheets(xmlText);
  }

  return { sheets, thumbnailBytes, thumbnailMimeType };
}

function extractTitle(topic: RawJsonTopic | undefined): string {
  if (!topic) return "未命名节点";
  if (typeof topic.title === "string" && topic.title.length > 0) {
    return topic.title;
  }
  if (Array.isArray(topic.attributedTitle)) {
    const combined = topic.attributedTitle
      .map((seg) => seg.text || "")
      .join("");
    if (combined) return combined;
  }
  return "（空白节点）";
}

function extractNotes(topic: RawJsonTopic | undefined): string {
  if (!topic || !topic.notes) return "";
  if (typeof topic.notes === "string") return topic.notes;
  if (topic.notes.plain && typeof topic.notes.plain.content === "string") {
    return topic.notes.plain.content;
  }
  return "";
}

function normalizeJsonSheet(rawSheet: RawJsonSheet, index: number): MindSheet {
  let topicCount = 0;
  let fallbackId = 0;

  function walk(
    rawTopic: RawJsonTopic | undefined,
    depth: number,
    parentId: string | null
  ): MindNode | null {
    if (!rawTopic) return null;
    topicCount++;
    const id = rawTopic.id || `node-${index}-${fallbackId++}`;
    const notes = extractNotes(rawTopic);
    const labels = Array.isArray(rawTopic.labels) ? rawTopic.labels : [];
    const href = typeof rawTopic.href === "string" ? rawTopic.href : "";

    const node: MindNode = {
      id,
      parentId,
      depth,
      title: extractTitle(rawTopic),
      notes: notes || undefined,
      labels: labels.length > 0 ? labels : undefined,
      href: href || undefined,
      children: [],
    };

    const rawChildren = rawTopic.children;
    if (rawChildren && typeof rawChildren === "object") {
      const attached = Array.isArray(rawChildren.attached)
        ? rawChildren.attached
        : [];
      const detached = Array.isArray(rawChildren.detached)
        ? rawChildren.detached
        : [];
      for (const child of attached) {
        const normalized = walk(child, depth + 1, id);
        if (normalized) node.children.push(normalized);
      }
      for (const child of detached) {
        const normalized = walk(child, depth + 1, id);
        if (normalized) node.children.push(normalized);
      }
    }
    return node;
  }

  const rootTopic = walk(rawSheet.rootTopic, 0, null);
  return {
    id: rawSheet.id || `sheet-${index}`,
    title: rawSheet.title || `画布 ${index + 1}`,
    rootTopic,
    topicCount,
  };
}

function parseXmlSheets(xmlText: string): MindSheet[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  const sheetEls = Array.from(doc.getElementsByTagName("sheet"));
  if (sheetEls.length === 0) {
    throw new Error("content.xml 中未找到 sheet 节点");
  }

  return sheetEls.map((sheetEl, index) => {
    let topicCount = 0;
    let fallbackId = 0;
    const titleEl = Array.from(sheetEl.children).find(
      (el) => el.tagName === "title"
    );
    const sheetTitle = titleEl?.textContent || `画布 ${index + 1}`;
    const rootEl = Array.from(sheetEl.children).find(
      (el) => el.tagName === "topic"
    );

    function walkXml(
      el: Element | undefined,
      depth: number,
      parentId: string | null
    ): MindNode | null {
      if (!el) return null;
      topicCount++;
      const id = el.getAttribute("id") || `xml-${index}-${fallbackId++}`;
      const tEl = Array.from(el.children).find((c) => c.tagName === "title");
      const nEl = Array.from(el.children).find((c) => c.tagName === "notes");
      const href = el.getAttribute("xlink:href") || "";
      const notes = nEl ? nEl.textContent?.trim() || "" : "";

      const node: MindNode = {
        id,
        parentId,
        depth,
        title: tEl?.textContent || "（空白节点）",
        notes: notes || undefined,
        href: href || undefined,
        children: [],
      };

      const childrenContainer = Array.from(el.children).find(
        (c) => c.tagName === "children"
      );
      if (childrenContainer) {
        const topicsBlocks = Array.from(childrenContainer.children).filter(
          (c) => c.tagName === "topics"
        );
        for (const block of topicsBlocks) {
          const childTopics = Array.from(block.children).filter(
            (c) => c.tagName === "topic"
          );
          for (const childEl of childTopics) {
            const normalized = walkXml(childEl, depth + 1, id);
            if (normalized) node.children.push(normalized);
          }
        }
      }
      return node;
    }

    const rootTopic = walkXml(rootEl, 0, null);
    return {
      id: sheetEl.getAttribute("id") || `xml-sheet-${index}`,
      title: sheetTitle,
      rootTopic,
      topicCount,
    };
  });
}

