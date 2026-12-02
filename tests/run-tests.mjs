import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import zlib from "node:zlib";
import esbuild from "esbuild";

const require = createRequire(import.meta.url);

function loadTsModule(entryPoint) {
  const out = esbuild.buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", out.outputFiles[0].text)(
    mod.exports,
    require,
    mod
  );
  return mod.exports;
}

// 极简内存 ZIP 构造器，用于测试 MiniZipReader 与 XMind JSON 解析
function buildSimpleZip(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const cdRecords = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const rawBytes =
      typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    const compressed = file.deflate
      ? zlib.deflateRawSync(rawBytes)
      : rawBytes;
    const method = file.deflate ? 8 : 0;

    const lfh = Buffer.alloc(30 + nameBytes.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(rawBytes.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    Buffer.from(nameBytes).copy(lfh, 30);

    parts.push(lfh, Buffer.from(compressed));

    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(rawBytes.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    Buffer.from(nameBytes).copy(cd, 46);
    cdRecords.push(cd);

    offset += lfh.length + compressed.length;
  }

  const cdBuffer = Buffer.concat(cdRecords);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);

  const full = Buffer.concat([...parts, cdBuffer, eocd]);
  return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength);
}

// 轻量 XML DOMParser 垫片（仅用于 Node 测试环境测试 XML 解析逻辑）
function installMinimalDomParser() {
  if (typeof globalThis.DOMParser !== "undefined") return;

  class MiniElement {
    constructor(tagName, attrs = {}) {
      this.tagName = tagName;
      this.attrs = attrs;
      this.children = [];
      this._text = "";
    }
    get textContent() {
      return this._text + this.children.map((c) => c.textContent).join("");
    }
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name)
        ? this.attrs[name]
        : null;
    }
    getElementsByTagName(name) {
      const target = name.toLowerCase();
      const res = [];
      const walk = (el) => {
        if (el.tagName.toLowerCase() === target) res.push(el);
        for (const c of el.children) walk(c);
      };
      walk(this);
      return res;
    }
  }

  globalThis.DOMParser = class {
    parseFromString(xml) {
      const root = new MiniElement("__doc__");
      const stack = [root];
      const tokenRe = /<(\/?)([A-Za-z0-9_:-]+)([^>]*?)(\/?)>|([^<]+)/g;
      let match;
      while ((match = tokenRe.exec(xml)) !== null) {
        if (match[5]) {
          const txt = match[5];
          if (stack.length > 1) {
            stack[stack.length - 1]._text += txt;
          }
          continue;
        }
        const isClose = match[1] === "/";
        const tag = match[2];
        const attrStr = match[3] || "";
        const selfClose = match[4] === "/";
        if (tag.startsWith("?")) continue;

        if (isClose) {
          if (stack.length > 1) stack.pop();
        } else {
          const attrs = {};
          const attrRe = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
          let am;
          while ((am = attrRe.exec(attrStr)) !== null) {
            attrs[am[1]] = am[2];
          }
          const el = new MiniElement(tag, attrs);
          stack[stack.length - 1].children.push(el);
          if (!selfClose) stack.push(el);
        }
      }
      return root;
    }
  };
}

const { MiniZipReader } = loadTsModule("./src/parsers/zip.ts");
const { parseXMindBuffer } = loadTsModule("./src/parsers/xmind.ts");
const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
const { transformSheet } = loadTsModule("./src/pipeline/transform.ts");
const { tokenizeInlineMarkdown, stripInlineMarkdown } = loadTsModule(
  "./src/utils/inlineMarkdown.ts"
);

test("MiniZipReader reads STORED and DEFLATE entries", async () => {
  const ab = buildSimpleZip([
    { name: "hello.txt", data: "world", deflate: false },
    { name: "nested/data.json", data: '{"ok":true}', deflate: true },
  ]);
  const zip = new MiniZipReader(ab);
  assert.equal(zip.has("hello.txt"), true);
  assert.equal(await zip.readText("hello.txt"), "world");
  assert.equal(await zip.readText("nested/data.json"), '{"ok":true}');
  assert.equal(await zip.readText("missing.txt"), null);
});

test("parseXMindBuffer parses content.json and thumbnail", async () => {
  const contentJson = JSON.stringify([
    {
      id: "s1",
      title: "主画布",
      rootTopic: {
        id: "r1",
        title: "根节点",
        labels: ["标签1"],
        href: "https://example.com",
        notes: { plain: { content: "备注内容" } },
        children: {
          attached: [{ id: "c1", title: "子节点1" }],
        },
      },
    },
  ]);
  const ab = buildSimpleZip([
    { name: "content.json", data: contentJson, deflate: true },
    { name: "Thumbnails/thumbnail.png", data: new Uint8Array([1, 2, 3]), deflate: false },
  ]);
  const parsed = await parseXMindBuffer(ab);
  assert.equal(parsed.sheets.length, 1);
  assert.equal(parsed.sheets[0].topicCount, 2);
  assert.equal(parsed.sheets[0].rootTopic.children[0].title, "子节点1");
  assert.equal(parsed.thumbnailMimeType, "image/png");
  assert.equal(parsed.thumbnailBytes.length, 3);
});

test("parseMarkdownToSheet handles mixed headings, HR/images filtering, multi-links, and tags", () => {
  const md = [
    "---",
    "title: 测试",
    "---",
    "# 整车",
    "## 动力系统",
    "- ### 发动机",
    "  - [规范](https://a.com/doc#top) 与 [[尺寸表|别名]] #动力 #核心",
    "  - [ ] 待检查项目",
    "---",
    "![[diagram.png]]",
    "有效正文",
  ].join("\n");

  const sheet = parseMarkdownToSheet(md, { title: "Demo", mode: "mixed" });
  assert.equal(sheet.rootTopic.title, "整车");
  const engine = sheet.rootTopic.children[0].children[0];
  assert.equal(engine.title, "发动机");
  assert.equal(engine.children.length, 2);

  const linkNode = engine.children[0];
  assert.equal(linkNode.href, "https://a.com/doc#top");
  assert.equal(linkNode.links.length, 2);
  assert.deepEqual(linkNode.labels, ["#动力", "#核心"]);

  const todoNode = engine.children[1];
  assert.equal(todoNode.checked, false);
  assert.equal(todoNode.notes, "有效正文");
});

test("transformSheet filters keywords, keeps ancestors, and supports focus", () => {
  const md = [
    "# 根",
    "## 分支A",
    "- 叶子1",
    "- 叶子2",
    "## 分支B",
    "- 目标项",
  ].join("\n");
  const sheet = parseMarkdownToSheet(md, { title: "Demo", mode: "mixed" });

  const filtered = transformSheet(sheet, { searchQuery: "目标项" });
  assert.equal(filtered.topicCount, 3);
  assert.equal(filtered.rootTopic.children[0].title, "分支B");

  const branchAId = sheet.rootTopic.children[0].id;
  const focused = transformSheet(sheet, { focusNodeId: branchAId });
  assert.equal(focused.rootTopic.title, "分支A");
  assert.equal(focused.topicCount, 3);
});

test("parseOpmlOrMmToSheet parses OPML and FreeMind XML", () => {
  installMinimalDomParser();
  const { parseOpmlOrMmToSheet } = loadTsModule("./src/parsers/opml.ts");

  const opml = `<?xml version="1.0"?>
  <opml version="2.0">
    <head><title>测试OPML</title></head>
    <body>
      <outline text="根主题">
        <outline text="子主题1" _note="说明" url="https://example.org" />
      </outline>
    </body>
  </opml>`;
  const opmlSheet = parseOpmlOrMmToSheet(opml, "Demo", "opml");
  assert.equal(opmlSheet.topicCount, 2);
  assert.equal(opmlSheet.rootTopic.children[0].href, "https://example.org");

  const mm = `<map version="1.0.1">
    <node TEXT="FreeMind根">
      <node TEXT="节点A" LINK="https://mm.test" />
    </node>
  </map>`;
  const mmSheet = parseOpmlOrMmToSheet(mm, "Demo", "mm");
  assert.equal(mmSheet.topicCount, 2);
  assert.equal(mmSheet.rootTopic.children[0].href, "https://mm.test");
});

test("tokenizeInlineMarkdown and stripInlineMarkdown handle styles and edge cases", () => {
  const segs = tokenizeInlineMarkdown(
    "**加粗** 与 *斜体*、***粗斜体***、~~删除~~、==高亮==、`**原样代码**`"
  );
  assert.deepEqual(
    segs.filter((s) => Object.keys(s.style).length > 0).map((s) => [s.text, s.style]),
    [
      ["加粗", { bold: true }],
      ["斜体", { italic: true }],
      ["粗斜体", { bold: true, italic: true }],
      ["删除", { strike: true }],
      ["高亮", { highlight: true }],
      ["**原样代码**", { code: true }],
    ]
  );

  // 嵌套斜体/加粗混合
  const nested = tokenizeInlineMarkdown("**bold *italic*** 和 *a **b***");
  assert.deepEqual(
    nested.map((s) => [s.text, s.style]),
    [
      ["bold ", { bold: true }],
      ["italic", { bold: true, italic: true }],
      [" 和 ", {}],
      ["a ", { italic: true }],
      ["b", { italic: true, bold: true }],
    ]
  );

  // 下划线词内保留、乘号不误判、Windows 路径保留、转义字符还原
  assert.equal(stripInlineMarkdown("my_var_name 和 2 * 3 * 4"), "my_var_name 和 2 * 3 * 4");
  assert.equal(stripInlineMarkdown("C:\\Users\\test\\file.md"), "C:\\Users\\test\\file.md");
  assert.equal(stripInlineMarkdown("\\*转义\\* 与 **重点**内容"), "*转义* 与 重点内容");
});

test("transformSheet matches stripped plain text across inline Markdown markers", () => {
  const md = [
    "# 根",
    "## 分支",
    "- **重点**内容",
    "- 普通项",
  ].join("\n");
  const sheet = parseMarkdownToSheet(md, { title: "Demo", mode: "mixed" });

  const filtered = transformSheet(sheet, { searchQuery: "重点内容" });
  assert.equal(filtered.topicCount, 3);
  assert.equal(filtered.rootTopic.children[0].children[0].title, "**重点**内容");
});
