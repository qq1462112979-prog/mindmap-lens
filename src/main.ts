import { Editor, MarkdownView, Plugin, WorkspaceLeaf } from "obsidian";
import { MindMapStudioSettingTab } from "./settings";
import {
  DEFAULT_SETTINGS,
  MindMapStudioSettings,
  NoteViewPreferences,
} from "./types";
import { highlightedLineField } from "./views/editorHighlight";
import {
  MarkdownMindMapView,
  VIEW_TYPE_MARKDOWN_MINDMAP,
} from "./views/MarkdownMindMapView";
import { VIEW_TYPE_XMIND, XMindFileView } from "./views/MindMapView";

export default class MindMapStudioPlugin extends Plugin {
  settings: MindMapStudioSettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerEditorExtension(highlightedLineField);

    this.registerView(
      VIEW_TYPE_XMIND,
      (leaf) => new XMindFileView(leaf, this)
    );
    const extensions = this.settings.enableOpmlExtensions
      ? ["xmind", "opml", "mm"]
      : ["xmind"];
    this.registerExtensions(extensions, VIEW_TYPE_XMIND);

    this.registerView(
      VIEW_TYPE_MARKDOWN_MINDMAP,
      (leaf) => new MarkdownMindMapView(leaf, this)
    );

    this.addRibbonIcon("git-fork", "打开当前笔记导图预览", () => {
      void this.activateMarkdownMindMapView();
    });

    this.addCommand({
      id: "open-markdown-mindmap-preview",
      name: "打开当前 Markdown 笔记的导图预览",
      callback: () => {
        void this.activateMarkdownMindMapView();
      },
    });

    this.addCommand({
      id: "locate-cursor-in-mindmap",
      name: "在导图中定位当前光标所在行",
      editorCallback: (editor: Editor, view: MarkdownView) => {
        void this.locateCursorInMindMap(editor, view);
      },
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView)) return;
        menu.addItem((item) => {
          item
            .setTitle("在导图中定位此行")
            .setIcon("git-fork")
            .onClick(() => {
              void this.locateCursorInMindMap(editor, info);
            });
        });
      })
    );

    this.addSettingTab(new MindMapStudioSettingTab(this.app, this));

    console.log("MindMap Studio loaded");
  }

  onunload(): void {
    console.log("MindMap Studio unloaded");
  }

  async activateMarkdownMindMapView(): Promise<MarkdownMindMapView | null> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(VIEW_TYPE_MARKDOWN_MINDMAP)[0] ?? null;

    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf("split");
      if (leaf) {
        await leaf.setViewState({
          type: VIEW_TYPE_MARKDOWN_MINDMAP,
          active: true,
        });
      }
    }

    if (leaf) {
      workspace.revealLeaf(leaf);
      const activeFile = workspace.getActiveFile();
      if (
        activeFile &&
        activeFile.extension === "md" &&
        leaf.view instanceof MarkdownMindMapView
      ) {
        await leaf.view.bindFile(activeFile);
        return leaf.view;
      }
      if (leaf.view instanceof MarkdownMindMapView) {
        return leaf.view;
      }
    }
    return null;
  }

  async locateCursorInMindMap(
    editor: Editor,
    mdView: MarkdownView
  ): Promise<void> {
    const line = editor.getCursor().line;
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(VIEW_TYPE_MARKDOWN_MINDMAP)[0] ?? null;

    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf("split");
      if (leaf) {
        await leaf.setViewState({
          type: VIEW_TYPE_MARKDOWN_MINDMAP,
          active: false,
        });
      }
    }

    if (!leaf || !(leaf.view instanceof MarkdownMindMapView)) return;
    workspace.revealLeaf(leaf);
    if (mdView.file && mdView.file.extension === "md") {
      await leaf.view.bindFile(mdView.file);
    }
    leaf.view.locateBySourceLine(line);
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as
      | Partial<MindMapStudioSettings>
      | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...loaded,
      notePreferences: { ...(loaded?.notePreferences ?? {}) },
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  getNotePreferences(filePath: string): NoteViewPreferences {
    return this.settings.notePreferences[filePath] ?? {};
  }

  async updateNotePreferences(
    filePath: string,
    prefs: NoteViewPreferences
  ): Promise<void> {
    const map = this.settings.notePreferences;
    map[filePath] = prefs;
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const oldKey of keys.slice(0, keys.length - 200)) {
        delete map[oldKey];
      }
    }
    await this.saveSettings();
  }
}
