import { Plugin, WorkspaceLeaf } from "obsidian";
import { MindMapStudioSettingTab } from "./settings";
import { DEFAULT_SETTINGS, MindMapStudioSettings } from "./types";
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
    this.registerExtensions(["xmind"], VIEW_TYPE_XMIND);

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

    this.addSettingTab(new MindMapStudioSettingTab(this.app, this));

    console.log("MindMap Studio loaded");
  }

  onunload(): void {
    console.log("MindMap Studio unloaded");
  }

  async activateMarkdownMindMapView(): Promise<void> {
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
      }
    }
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
