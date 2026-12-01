import { App, PluginSettingTab, Setting } from "obsidian";
import type MindMapStudioPlugin from "./main";
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MarkdownSplitMode,
  NodeSpacing,
} from "./types";

export class MindMapStudioSettingTab extends PluginSettingTab {
  private readonly plugin: MindMapStudioPlugin;

  constructor(app: App, plugin: MindMapStudioPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "MindMap Studio 设置" });

    new Setting(containerEl)
      .setName("Markdown 默认分层模式")
      .setDesc("决定如何将 Markdown 笔记拆分为导图节点")
      .addDropdown((dd) =>
        dd
          .addOption("mixed", "标题 + 列表混合（推荐）")
          .addOption("headings-only", "仅按标题分层")
          .addOption("lists-only", "仅按列表缩进分层")
          .setValue(this.plugin.settings.markdownSplitMode)
          .onChange(async (value) => {
            this.plugin.settings.markdownSplitMode = value as MarkdownSplitMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认展开深度")
      .setDesc("打开导图时的初始展开层级（超大导图会自动收敛以保证流畅）")
      .addSlider((slider) =>
        slider
          .setLimits(1, 5, 1)
          .setValue(this.plugin.settings.defaultExpandDepth)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.defaultExpandDepth = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认布局方向")
      .setDesc("选择导图的默认展开布局")
      .addDropdown((dd) =>
        dd
          .addOption("right", "右侧树形布局")
          .addOption("balanced", "左右平衡导图")
          .setValue(this.plugin.settings.layoutDirection)
          .onChange(async (value) => {
            this.plugin.settings.layoutDirection = value as LayoutDirection;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("连线风格")
      .setDesc("选择节点之间的 SVG 连线样式")
      .addDropdown((dd) =>
        dd
          .addOption("bezier", "贝塞尔曲线")
          .addOption("orthogonal", "直角折线")
          .setValue(this.plugin.settings.lineStyle)
          .onChange(async (value) => {
            this.plugin.settings.lineStyle = value as LineStyle;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("节点字号")
      .setDesc("导图节点标题的默认字号（px）")
      .addSlider((slider) =>
        slider
          .setLimits(12, 20, 1)
          .setValue(this.plugin.settings.fontSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.fontSize = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("节点框最大宽度")
      .setDesc("单个节点自动折行前的最大宽度（px），调大可减少长文本换行")
      .addSlider((slider) =>
        slider
          .setLimits(200, 600, 20)
          .setValue(this.plugin.settings.nodeMaxWidth)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.nodeMaxWidth = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("节点间距")
      .setDesc("调整导图节点间的横向与纵向间距")
      .addDropdown((dd) =>
        dd
          .addOption("compact", "紧凑")
          .addOption("normal", "标准（推荐）")
          .addOption("relaxed", "宽松")
          .setValue(this.plugin.settings.nodeSpacing)
          .onChange(async (value) => {
            this.plugin.settings.nodeSpacing = value as NodeSpacing;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("导图配色方案")
      .setDesc("选择跟随 Obsidian 当前主题或使用内置配色")
      .addDropdown((dd) =>
        dd
          .addOption("obsidian", "跟随 Obsidian 主题")
          .addOption("ocean", "深海蓝青")
          .addOption("forest", "松林绿意")
          .addOption("sunset", "暖阳琥珀")
          .setValue(this.plugin.settings.colorTheme)
          .onChange(async (value) => {
            this.plugin.settings.colorTheme = value as ColorTheme;
            await this.plugin.saveSettings();
          })
      );
  }
}

