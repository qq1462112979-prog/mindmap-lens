import { Editor, MarkdownView, Plugin, WorkspaceLeaf } from "obsidian";
import { MindMapStudioSettingTab } from "./settings";
import {
  DEFAULT_SETTINGS,
  EmbeddedMindMapCallbacks,
  EmbeddedMindMapHandle,
  EmbeddedMindMapUpdateOptions,
  FileReadingState,
  MindMapStudioSettings,
  NoteViewPreferences,
  VirtualMindMapPayload,
} from "./types";
import { EmbeddedMindMapController } from "./views/EmbeddedMindMap";
import { highlightedLineField } from "./views/editorHighlight";
import {
  MarkdownMindMapView,
  VIEW_TYPE_MARKDOWN_MINDMAP,
  VIEW_TYPE_VIRTUAL_MINDMAP,
  VirtualMindMapView,
} from "./views/MarkdownMindMapView";
import { VIEW_TYPE_XMIND, XMindFileView } from "./views/MindMapView";

export default class MindMapStudioPlugin extends Plugin {
  settings: MindMapStudioSettings = DEFAULT_SETTINGS;
  private readonly embeddedInstances = new Set<EmbeddedMindMapController>();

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

    this.registerView(
      VIEW_TYPE_VIRTUAL_MINDMAP,
      (leaf) => new VirtualMindMapView(leaf, this)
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

    console.log("MindMap Lens loaded");
  }

  onunload(): void {
    for (const instance of Array.from(this.embeddedInstances)) {
      instance.destroy();
    }
    this.embeddedInstances.clear();
    console.log("MindMap Lens unloaded");
  }

  async activateMarkdownMindMapView(): Promise<MarkdownMindMapView | null> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null =
      workspace.getLeavesOfType(VIEW_TYPE_MARKDOWN_MINDMAP)[0] ?? null;
    const isNewLeaf = !leaf;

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
        if (!isNewLeaf || !leaf.view.isBoundTo(activeFile)) {
          await leaf.view.bindFile(activeFile);
        }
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
    const isNewLeaf = !leaf;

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
      if (!isNewLeaf || !leaf.view.isBoundTo(mdView.file)) {
        await leaf.view.bindFile(mdView.file);
      }
    }
    leaf.view.locateBySourceLine(line);
  }

  /**
   * 跨插件公开接口：在独立页签中打开内存导图（不写入临时文件，不干扰右侧 Markdown 实时预览页签）。
   * 传入 sourceId 时默认复用同源页签；传入 newTab: true 时强制新开页签。
   */
  async openVirtualMindMap(
    payload: VirtualMindMapPayload
  ): Promise<VirtualMindMapView | null> {
    if (!payload || (!payload.sheet && typeof payload.markdown !== "string")) {
      return null;
    }

    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;

    if (payload.sourceId && !payload.newTab) {
      const existing = workspace.getLeavesOfType(VIEW_TYPE_VIRTUAL_MINDMAP);
      leaf =
        existing.find(
          (candidate) =>
            candidate.view instanceof VirtualMindMapView &&
            candidate.view.getVirtualSourceId() === payload.sourceId
        ) ?? null;
    }

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      if (!leaf) return null;
      await leaf.setViewState({
        type: VIEW_TYPE_VIRTUAL_MINDMAP,
        active: true,
      });
    }

    workspace.revealLeaf(leaf);
    if (leaf.view instanceof VirtualMindMapView) {
      await leaf.view.loadVirtualPayload(payload);
      return leaf.view;
    }
    return null;
  }

  /**
   * 跨插件公开接口：将 MindMap Lens 画布轻量嵌入到外部插件的 DOM 容器中（如 Vault-Lens 内联导图模式）。
   */
  mountEmbeddedMindMap(
    containerEl: HTMLElement,
    initialOptions: EmbeddedMindMapUpdateOptions,
    callbacks: EmbeddedMindMapCallbacks = {}
  ): EmbeddedMindMapHandle {
    let controller: EmbeddedMindMapController;
    controller = new EmbeddedMindMapController(
      this.app,
      this,
      containerEl,
      initialOptions,
      callbacks,
      () => {
        this.embeddedInstances.delete(controller);
      }
    );
    this.embeddedInstances.add(controller);
    return controller;
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as
      | Partial<MindMapStudioSettings>
      | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...loaded,
      notePreferences: { ...(loaded?.notePreferences ?? {}) },
      readingStates: { ...(loaded?.readingStates ?? {}) },
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  notifyViewsOfSettingsChange(
    options: { rebuildMarkdownData?: boolean; expandMocSubtrees?: boolean } = {}
  ): void {
    for (const leaf of this.app.workspace.getLeavesOfType(
      VIEW_TYPE_MARKDOWN_MINDMAP
    )) {
      if (leaf.view instanceof MarkdownMindMapView) {
        void leaf.view.applySettingsUpdate({
          rebuildData: options.rebuildMarkdownData,
          expandMocSubtrees: options.expandMocSubtrees,
        });
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(
      VIEW_TYPE_VIRTUAL_MINDMAP
    )) {
      if (leaf.view instanceof VirtualMindMapView) {
        void leaf.view.applySettingsUpdate({
          rebuildData: options.rebuildMarkdownData,
        });
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_XMIND)) {
      if (leaf.view instanceof XMindFileView) {
        leaf.view.applySettingsUpdate();
      }
    }
    for (const instance of this.embeddedInstances) {
      instance.applySettingsUpdate();
    }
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

  getFileReadingState(filePath: string): FileReadingState | undefined {
    return this.settings.readingStates[filePath];
  }

  async updateFileReadingState(
    filePath: string,
    updater: (prev?: FileReadingState) => FileReadingState
  ): Promise<void> {
    const map = this.settings.readingStates;
    const nextState = updater(map[filePath]);
    map[filePath] = nextState;

    const entries = Object.entries(map);
    if (entries.length > 100) {
      entries.sort((a, b) => (a[1]?.updatedAt ?? 0) - (b[1]?.updatedAt ?? 0));
      for (const [oldKey] of entries.slice(0, entries.length - 100)) {
        delete map[oldKey];
      }
    }
    await this.saveSettings();
  }
}
