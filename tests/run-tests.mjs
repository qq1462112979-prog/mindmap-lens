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

test("readingState captures and restores XMind IDs and Markdown path keys across line shifts", () => {
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const {
    captureSheetReadingState,
    restoreSheetReadingState,
    normalizeViewportState,
  } = loadTsModule("./src/utils/readingState.ts");

  const mdBefore = [
    "# 主题",
    "## 重复节点",
    "- 子项A",
    "## 重复节点",
    "- 子项B",
  ].join("\n");
  const sheetBefore = parseMarkdownToSheet(mdBefore, {
    title: "Note1",
    mode: "mixed",
  });
  const dup2Before = sheetBefore.rootTopic.children[1];
  const leafBBefore = dup2Before.children[0];
  const expandedBefore = new Set([sheetBefore.rootTopic.id, dup2Before.id]);

  const captured = captureSheetReadingState(
    sheetBefore.rootTopic,
    expandedBefore,
    leafBBefore.id,
    "path",
    { scale: 1.35, panX: -120.44, panY: 88.26 }
  );
  assert.equal(captured.keyMode, "path");
  assert.equal(captured.expandedKeys.length, 2);
  assert.deepEqual(captured.viewport, { scale: 1.35, panX: -120.4, panY: 88.3 });

  // 在上方插入新内容导致所有行号与 md-L*-* ID 漂移，且文件名/标题轻微调整
  const mdAfter = [
    "---",
    "tag: test",
    "---",
    "",
    "# 主题",
    "## 重复节点",
    "- 子项A",
    "## 重复节点",
    "- 子项B",
  ].join("\n");
  const sheetAfter = parseMarkdownToSheet(mdAfter, {
    title: "Note1-Renamed",
    mode: "mixed",
  });
  const dup2After = sheetAfter.rootTopic.children[1];
  const leafBAfter = dup2After.children[0];
  assert.notEqual(dup2After.id, dup2Before.id);

  const restored = restoreSheetReadingState(sheetAfter.rootTopic, captured);
  assert.equal(restored.fallbackToDefault, false);
  assert.equal(restored.expandedIds.has(sheetAfter.rootTopic.id), true);
  assert.equal(restored.expandedIds.has(dup2After.id), true);
  assert.equal(restored.expandedIds.has(sheetAfter.rootTopic.children[0].id), false);
  assert.equal(restored.selectedNodeId, leafBAfter.id);
  assert.deepEqual(restored.viewport, { scale: 1.35, panX: -120.4, panY: 88.3 });

  // 当历史路径全部失效时触发 fallbackToDefault
  const completelyDifferent = parseMarkdownToSheet("# 全新结构\n## 其他", {
    title: "Other",
    mode: "mixed",
  });
  const fallback = restoreSheetReadingState(completelyDifferent.rootTopic, {
    expandedKeys: ["$root/%E4%B8%8D%E5%AD%98%E5%9C%A8#0"],
    keyMode: "path",
  });
  assert.equal(fallback.fallbackToDefault, true);

  // 视口边界校验
  assert.equal(normalizeViewportState({ scale: NaN, panX: 0, panY: 0 }), undefined);
  assert.deepEqual(normalizeViewportState({ scale: 5, panX: 10, panY: 20 }), {
    scale: 2.5,
    panX: 10,
    panY: 20,
  });
});

test("parseMarkdownToSheet preserves blockquotes, tables, paragraph breaks, and fenced code in notes", () => {
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const md = [
    "# 模块说明",
    "> [!NOTE] 注意事项",
    "",
    "| 参数 | 默认值 |",
    "| :--- | :--- |",
    "| timeout | 400ms |",
    "",
    "```ts",
    "const x = 1;",
    "",
    "const y = 2;",
    "```",
    "## 下一节",
  ].join("\n");

  const sheet = parseMarkdownToSheet(md, { title: "Doc", mode: "mixed" });
  const root = sheet.rootTopic;
  assert.ok(root.notes.includes("> [!NOTE] 注意事项\n\n| 参数 | 默认值 |"));
  assert.ok(root.notes.includes("```ts\nconst x = 1;\n\nconst y = 2;\n```"));
  assert.equal(root.children[0].notes, undefined);
});

test("exportSheetToMarkdown exports XMind/MindSheet with round-trip consistency in parseMarkdownToSheet", async () => {
  const { exportSheetToMarkdown } = loadTsModule("./src/utils/markdownExporter.ts");
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const { transformSheet } = loadTsModule("./src/pipeline/transform.ts");

  const contentJson = JSON.stringify([
    {
      id: "sheet-1",
      title: "整车架构",
      rootTopic: {
        id: "r0",
        title: "整车架构",
        notes: { plain: { content: "总体说明\n# 备注内井号行" } },
        children: {
          attached: [
            {
              id: "n1",
              title: "动力系统",
              labels: ["核心", "动力"],
              href: "https://example.com/power",
              children: {
                attached: [
                  {
                    id: "n2",
                    title: "发动机",
                    children: {
                      attached: [
                        {
                          id: "n3",
                          title: "涡轮增压",
                          href: "[[涡轮选型]]",
                          notes: {
                            plain: {
                              content: "```python\nboost = 1.8\n```\n- 备注列表项",
                            },
                          },
                          children: {
                            attached: [
                              {
                                id: "n4",
                                title: "压气机叶轮",
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  ]);

  const ab = buildSimpleZip([{ name: "content.json", data: contentJson, deflate: false }]);
  const parsedXMind = await parseXMindBuffer(ab);
  const original = parsedXMind.sheets[0];

  const md = exportSheetToMarkdown(original);
  const reparsed = parseMarkdownToSheet(md, { title: "整车架构", mode: "mixed" });

  assert.equal(reparsed.topicCount, original.topicCount);
  assert.equal(reparsed.rootTopic.title, "整车架构");
  assert.ok(reparsed.rootTopic.notes.includes("> # 备注内井号行"));

  const d1 = reparsed.rootTopic.children[0];
  assert.deepEqual(d1.labels, ["#核心", "#动力"]);
  assert.equal(d1.href, "https://example.com/power");

  const d3 = d1.children[0].children[0];
  assert.equal(d3.href, "[[涡轮选型]]");
  assert.ok(d3.notes.includes("```python\nboost = 1.8\n```"));
  assert.equal(d3.children.length, 1);
  assert.equal(d3.children[0].title, "压气机叶轮");

  // 聚焦子树转存验证
  const focused = transformSheet(original, { focusNodeId: "n2" });
  const focusedMd = exportSheetToMarkdown(focused);
  const reparsedFocused = parseMarkdownToSheet(focusedMd, { title: "发动机", mode: "mixed" });
  assert.equal(reparsedFocused.topicCount, 3);
  assert.equal(reparsedFocused.rootTopic.title, "发动机");
});

test("aggregateMocSheet stitches 1-hop wikilink headings with cycle guard and note limit", async () => {
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const { aggregateMocSheet, formatExternalSourceName } = loadTsModule("./src/utils/mocAggregator.ts");

  assert.equal(formatExternalSourceName("notes/sub/SubA.md"), "SubA");
  assert.equal(formatExternalSourceName("win\\dir\\Topic Note.MD"), "Topic Note");

  const mocMd = [
    "# 架构总览MOC",
    "- [[SubA]]",
    "- [[SubB]]",
    "- [[SelfNote]]",
    "- [[SubA]]",
  ].join("\n");
  const baseSheet = parseMarkdownToSheet(mocMd, {
    title: "SelfNote",
    mode: "mixed",
  });

  const vaultNotes = new Map([
    [
      "SubA",
      {
        path: "notes/SubA.md",
        title: "SubA",
        markdown: "# SubA\n## 模块1\n- ### 细节1\n  - 第4层列表\n## 模块2",
      },
    ],
    [
      "SubB",
      {
        path: "notes/SubB.md",
        title: "SubB",
        markdown: "# 独立标题B\n## 子节B\n[[SubA]]",
      },
    ],
    [
      "SelfNote",
      {
        path: "notes/SelfNote.md",
        title: "SelfNote",
        markdown: "# SelfNote\n## 不应自引用展开",
      },
    ],
  ]);

  const result = await aggregateMocSheet(
    baseSheet,
    "notes/SelfNote.md",
    async (target) => vaultNotes.get(target) ?? null,
    { maxLinkedNotes: 20, maxSubDepth: 2 }
  );

  assert.equal(result.aggregatedNoteCount, 2);
  const subANode = result.sheet.rootTopic.children[0];
  assert.equal(subANode.children.length, 2);
  assert.equal(subANode.children[0].title, "模块1");
  assert.equal(subANode.children[0].sourceFilePath, "notes/SubA.md");
  // maxSubDepth = 2：包含 模块1(1) -> 细节1(2)，不再包含 第4层列表(3)
  assert.equal(subANode.children[0].children.length, 1);
  assert.equal(subANode.children[0].children[0].title, "细节1");
  assert.equal(subANode.children[0].children[0].children.length, 0);

  // SubB 含不同一级标题，保留 独立标题B -> 子节B，且不递归展开其内 [[SubA]]
  const subBNode = result.sheet.rootTopic.children[1];
  assert.equal(subBNode.children[0].title, "独立标题B");
  assert.equal(subBNode.children[0].children[0].title, "子节B");

  // 自引用与重复引用不重复拼接
  assert.equal(result.sheet.rootTopic.children[2].children.length, 0);
  assert.equal(result.sheet.rootTopic.children[3].children.length, 0);

  // maxLinkedNotes 上限生效
  const limited = await aggregateMocSheet(
    baseSheet,
    "notes/SelfNote.md",
    async (target) => vaultNotes.get(target) ?? null,
    { maxLinkedNotes: 1 }
  );
  assert.equal(limited.aggregatedNoteCount, 1);

  // maxSubDepth = 3 时可抽到混合列表 `- ### 细节1` 下的第 3 层节点 `- 第4层列表`
  const deeper = await aggregateMocSheet(
    baseSheet,
    "notes/SelfNote.md",
    async (target) => vaultNotes.get(target) ?? null,
    { maxLinkedNotes: 20, maxSubDepth: 3 }
  );
  assert.equal(
    deeper.sheet.rootTopic.children[0].children[0].children[0].children[0].title,
    "第4层列表"
  );

  // headings-only 模式仅抽纯标题，忽略列表节点
  const headingsOnly = await aggregateMocSheet(
    baseSheet,
    "notes/SelfNote.md",
    async (target) => vaultNotes.get(target) ?? null,
    { maxLinkedNotes: 20, maxSubDepth: 4, splitMode: "headings-only" }
  );
  assert.equal(
    headingsOnly.sheet.rootTopic.children[0].children[0].children.length,
    0
  );
});

test("aggregateMocSheet anchors [[note#heading]] and nested [[note#parent#child]] to matched heading subtree", async () => {
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const { aggregateMocSheet } = loadTsModule("./src/utils/mocAggregator.ts");

  const mocMd = [
    "# 专题聚合",
    "- [[DesignDoc#数据流]]",
    "- [[DesignDoc#模块B#概述|模块B概览]]",
    "- 核心参考：[[DesignDoc#安全策略]]",
    "- 汇总对比 [[DesignDoc#数据流]] 与 [[DesignDoc#安全策略]]",
    "- [[DesignDoc#不存在的标题]]",
    "- [[#本页标题]]",
    "## 本页标题",
  ].join("\n");

  const baseSheet = parseMarkdownToSheet(mocMd, {
    title: "专题聚合",
    mode: "mixed",
  });

  const designMarkdown = [
    "# 系统架构总览",
    "## 背景",
    "- 概述",
    "## 模块A",
    "### 概述",
    "- 模块A细节",
    "## 模块B",
    "### 概述",
    "- 模块B细节",
    "## **数据流** #core",
    "### 采集层",
    "- 日志上报",
    "### 存储层",
    "## 安全策略",
    "### 鉴权机制",
  ].join("\n");

  let resolveCalls = 0;
  const result = await aggregateMocSheet(
    baseSheet,
    "notes/MOC.md",
    async (target) => {
      resolveCalls++;
      if (target === "DesignDoc") {
        return {
          path: "notes/DesignDoc.md",
          title: "DesignDoc",
          markdown: designMarkdown,
        };
      }
      return null;
    },
    { maxLinkedNotes: 20, maxSubDepth: 2 }
  );

  // 同一文件多个 #标题 复用一次解析，且按去重文件篇数统计为 1 篇
  assert.equal(resolveCalls, 1);
  assert.equal(result.aggregatedNoteCount, 1);

  const rootChildren = result.sheet.rootTopic.children;

  // 1. 单链接纯锚点节点 `- [[DesignDoc#数据流]]`：智能去重，直接展开 #数据流 的下级，不包含大标题 `# 系统架构总览`
  const dataFlowNode = rootChildren[0];
  assert.equal(dataFlowNode.children.length, 2);
  assert.equal(dataFlowNode.children[0].title, "采集层");
  assert.equal(dataFlowNode.children[0].children[0].title, "日志上报");
  assert.equal(dataFlowNode.children[1].title, "存储层");
  assert.equal(dataFlowNode.children[0].sourceFilePath, "notes/DesignDoc.md");

  // 2. 多级路径消歧 `[[DesignDoc#模块B#概述|模块B概览]]`：精准命中模块B下的概述，不误匹配列表项 `- 概述` 或模块A
  const moduleBNode = rootChildren[1];
  assert.equal(moduleBNode.children.length, 1);
  assert.equal(moduleBNode.children[0].title, "模块B细节");

  // 3. 自定义上下文描述父节点 `- 核心参考：[[DesignDoc#安全策略]]`：保留 `#安全策略` 自身作为第一级入口
  const securityContextNode = rootChildren[2];
  assert.equal(securityContextNode.children.length, 1);
  assert.equal(securityContextNode.children[0].title, "安全策略");
  assert.equal(securityContextNode.children[0].children[0].title, "鉴权机制");

  // 4. 已在前面聚合过的 `#数据流` 与 `#安全策略` 在后续节点中正确去重，不重复拼接
  const dupMultiNode = rootChildren[3];
  assert.equal(dupMultiNode.children.length, 0);

  // 5. 失效 `#不存在的标题` 跳过不挂载，不回退到整篇大标题
  const missingHeadingNode = rootChildren[4];
  assert.equal(missingHeadingNode.children.length, 0);

  // 6. 本页内部锚点 `[[#本页标题]]` 防自引用跳过
  const selfAnchorNode = rootChildren[5];
  assert.equal(selfAnchorNode.children.length, 0);

  // 7. 同节点包含多个不同 #标题 时，各自保留对应标题作为第一级子节点以便区分来源
  const multiMd = [
    "# 对比页",
    "- 重点对比 [[DesignDoc#数据流]] 与 [[DesignDoc#安全策略]]",
  ].join("\n");
  const multiResult = await aggregateMocSheet(
    parseMarkdownToSheet(multiMd, { title: "对比页", mode: "mixed" }),
    "notes/Compare.md",
    async (target) =>
      target === "DesignDoc"
        ? { path: "notes/DesignDoc.md", title: "DesignDoc", markdown: designMarkdown }
        : null,
    { maxLinkedNotes: 20, maxSubDepth: 2 }
  );
  const multiNode = multiResult.sheet.rootTopic.children[0];
  assert.equal(multiNode.children.length, 2);
  assert.equal(multiNode.children[0].title, "**数据流**");
  assert.equal(multiNode.children[0].children[0].title, "采集层");
  assert.equal(multiNode.children[1].title, "安全策略");
  assert.equal(multiNode.children[1].children[0].title, "鉴权机制");
});

test("toggleMarkdownTodoLine toggles task checkboxes safely with CRLF preservation and validation", () => {
  const { parseMarkdownToSheet } = loadTsModule("./src/parsers/markdown.ts");
  const { toggleMarkdownTodoLine } = loadTsModule("./src/utils/todoToggle.ts");

  const doc = [
    "# 今日计划",
    "- [ ] **核对** [[架构设计|设计稿]] #urgent",
    "  * [X] 审查测试日志",
    "  1. [ ] ### 准备发布",
    "- 普通列表项",
  ].join("\r\n");

  const sheet = parseMarkdownToSheet(doc, { title: "今日计划", mode: "mixed" });
  const todo1 = sheet.rootTopic.children[0];
  const todo2 = todo1.children[0];
  const todo3 = todo1.children[1];

  // 1. 正常由未完成切换为已完成（保留 \r\n、行内格式、链接与标签）
  const r1 = toggleMarkdownTodoLine(doc, todo1.sourceLine, todo1.checked, todo1.title);
  assert.equal(r1.ok, true);
  assert.equal(r1.nextChecked, true);
  assert.ok(r1.updatedText.includes("\r\n- [x] **核对** [[架构设计|设计稿]] #urgent\r\n"));
  assert.ok(!r1.updatedText.includes("\r\r\n"));

  // 2. 支持大写 [X] 星号任务切换为未完成
  const r2 = toggleMarkdownTodoLine(r1.updatedText, todo2.sourceLine, todo2.checked, todo2.title);
  assert.equal(r2.ok, true);
  assert.equal(r2.nextChecked, false);
  assert.ok(r2.updatedText.includes("\r\n  * [ ] 审查测试日志\r\n"));

  // 3. 支持有序列表 + 装饰性标题前缀 `- [ ] ### 准备发布`
  const r3 = toggleMarkdownTodoLine(r2.updatedText, todo3.sourceLine, todo3.checked, todo3.title);
  assert.equal(r3.ok, true);
  assert.equal(r3.nextChecked, true);
  assert.ok(r3.updatedText.includes("\r\n  1. [x] ### 准备发布\r\n"));

  // 4. 校验拦截：状态已变更、行号越界、非待办行、标题内容已变动
  const mismatchChecked = toggleMarkdownTodoLine(r1.updatedText, todo1.sourceLine, false, todo1.title);
  assert.equal(mismatchChecked.ok, false);

  const outOfRange = toggleMarkdownTodoLine(doc, 99, false);
  assert.equal(outOfRange.ok, false);

  const notTask = toggleMarkdownTodoLine(doc, 4, false);
  assert.equal(notTask.ok, false);

  const titleChanged = toggleMarkdownTodoLine(doc, todo1.sourceLine, false, "完全不同的标题");
  assert.equal(titleChanged.ok, false);
});
