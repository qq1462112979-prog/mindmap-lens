import { InlineStyle, tokenizeInlineMarkdown } from "../utils/inlineMarkdown";

function createStyledNode(text: string, style: InlineStyle): Node {
  let node: Node = document.createTextNode(text);

  if (style.code) {
    const codeEl = document.createElement("code");
    codeEl.appendChild(node);
    node = codeEl;
  }
  if (style.italic) {
    const emEl = document.createElement("em");
    emEl.appendChild(node);
    node = emEl;
  }
  if (style.bold) {
    const strongEl = document.createElement("strong");
    strongEl.appendChild(node);
    node = strongEl;
  }
  if (style.strike) {
    const delEl = document.createElement("del");
    delEl.appendChild(node);
    node = delEl;
  }
  if (style.highlight) {
    const markEl = document.createElement("mark");
    markEl.appendChild(node);
    node = markEl;
  }

  return node;
}

/**
 * 同步将行内 Markdown 文本渲染到指定容器中，保持节点 DOM 测量时的尺寸准确性。
 */
export function renderInlineMarkdown(container: HTMLElement, text: string): void {
  const segments = tokenizeInlineMarkdown(text);
  if (segments.length === 0) return;

  for (const seg of segments) {
    container.appendChild(createStyledNode(seg.text, seg.style));
  }
}

