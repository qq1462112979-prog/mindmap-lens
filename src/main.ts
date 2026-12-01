import { Plugin } from "obsidian";
import { DEFAULT_SETTINGS, MindMapStudioSettings } from "./types";

export default class MindMapStudioPlugin extends Plugin {
  settings: MindMapStudioSettings = DEFAULT_SETTINGS;

  async onload(): Promise<void> {
    await this.loadSettings();
    console.log("MindMap Studio loaded");
  }

  onunload(): void {
    console.log("MindMap Studio unloaded");
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
