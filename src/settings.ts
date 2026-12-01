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
      .setName("节点间距模式")
      .setDesc("选择预设间距，或使用下方自定义滑块微调像素距离")
      .addDropdown((dd) =>
        dd
          .addOption("compact", "紧凑")
          .addOption("normal", "标准（推荐）")
          .addOption("relaxed", "宽松")
          .addOption("custom", "自定义像素")
          .setValue(this.plugin.settings.nodeSpacing)
          .onChange(async (value) => {
            const spacing = value as NodeSpacing;
            this.plugin.settings.nodeSpacing = spacing;
            if (spacing === "compact") {
              this.plugin.settings.customHGap = 48;
              this.plugin.settings.customVGap = 10;
            } else if (spacing === "normal") {
              this.plugin.settings.customHGap = 64;
              this.plugin.settings.customVGap = 18;
            } else if (spacing === "relaxed") {
              this.plugin.settings.customHGap = 88;
              this.plugin.settings.customVGap = 28;
            }
            await this.plugin.saveSettings();
            this.display();
          })
      );

    new Setting(containerEl)
      .setName("横向层距（px）")
      .setDesc("父子节点之间的水平间距（预留外置展开按钮空间）")
      .addSlider((slider) =>
        slider
          .setLimits(44, 160, 4)
          .setValue(this.plugin.settings.customHGap)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.customHGap = value;
            this.plugin.settings.nodeSpacing = "custom";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("纵向节点间距（px）")
      .setDesc("同级兄弟节点之间的垂直间距")
      .addSlider((slider) =>
        slider
          .setLimits(8, 64, 2)
          .setValue(this.plugin.settings.customVGap)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.customVGap = value;
            this.plugin.settings.nodeSpacing = "custom";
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

    new Setting(containerEl)
      .setName("在节点卡片显示备注标记")
      .setDesc("关闭后导图卡片更简洁（点击带备注的节点仍可在右下角浮窗查看详情）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showNoteBadge)
          .onChange(async (value) => {
            this.plugin.settings.showNoteBadge = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("支持打开 .opml / .mm 导图文件")
      .setDesc("关联 OPML 与 FreeMind (.mm) 文件预览（修改后需重载插件生效）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableOpmlExtensions)
          .onChange(async (value) => {
            this.plugin.settings.enableOpmlExtensions = value;
            await this.plugin.saveSettings();
          })
      );
  }
}

