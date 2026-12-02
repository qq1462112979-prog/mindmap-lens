import { App, PluginSettingTab, Setting } from "obsidian";
import type MindMapStudioPlugin from "./main";
import {
  ColorTheme,
  LayoutDirection,
  LineStyle,
  MarkdownSplitMode,
  NodeSpacing,
} from "./types";

interface SliderSettingConfig {
  name: string;
  desc: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
  onChange: (value: number) => Promise<void>;
}

export class MindMapStudioSettingTab extends PluginSettingTab {
  private readonly plugin: MindMapStudioPlugin;
  private mocRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(app: App, plugin: MindMapStudioPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  private scheduleMocRefresh(): void {
    if (this.mocRefreshTimer) clearTimeout(this.mocRefreshTimer);
    this.mocRefreshTimer = setTimeout(() => {
      this.mocRefreshTimer = null;
      this.plugin.notifyViewsOfSettingsChange({
        rebuildMarkdownData: true,
        expandMocSubtrees: true,
      });
    }, 120);
  }

  private addSliderSetting(
    containerEl: HTMLElement,
    cfg: SliderSettingConfig
  ): void {
    const setting = new Setting(containerEl)
      .setName(cfg.name)
      .setDesc(cfg.desc);

    const valBadge = setting.controlEl.createSpan({
      cls: "mms-setting-slider-val",
      text: `${cfg.value} ${cfg.unit}`,
    });

    setting.addSlider((slider) =>
      slider
        .setLimits(cfg.min, cfg.max, cfg.step)
        .setValue(cfg.value)
        .setDynamicTooltip()
        .onChange(async (value) => {
          valBadge.setText(`${value} ${cfg.unit}`);
          await cfg.onChange(value);
        })
    );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("mms-settings-container");

    const intro = containerEl.createDiv({ cls: "mms-settings-intro" });
    intro.createEl("h2", { text: "MindMap Lens 设置" });
    intro.createEl("p", {
      cls: "setting-item-description",
      text: "全局默认选项会实时同步到当前打开的导图视图；单篇笔记在控制栏调整过的偏好会继续独立保留。",
    });

    // 分组一：Markdown 解析与默认视图
    new Setting(containerEl).setName("Markdown 解析与默认视图").setHeading();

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

    this.addSliderSetting(containerEl, {
      name: "默认展开深度",
      desc: "打开导图时的初始展开层级（超大导图会自动收敛以保证流畅）",
      min: 1,
      max: 5,
      step: 1,
      value: this.plugin.settings.defaultExpandDepth,
      unit: "层",
      onChange: async (value) => {
        this.plugin.settings.defaultExpandDepth = value;
        await this.plugin.saveSettings();
      },
    });

    new Setting(containerEl)
      .setName("默认布局方向")
      .setDesc("选择导图的默认展开方向")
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

    // 分组二：节点排版与卡片样式
    new Setting(containerEl).setName("节点排版与卡片样式").setHeading();

    this.addSliderSetting(containerEl, {
      name: "节点字号",
      desc: "导图节点标题的默认字号",
      min: 12,
      max: 20,
      step: 1,
      value: this.plugin.settings.fontSize,
      unit: "px",
      onChange: async (value) => {
        this.plugin.settings.fontSize = value;
        await this.plugin.saveSettings();
        this.plugin.notifyViewsOfSettingsChange();
      },
    });

    this.addSliderSetting(containerEl, {
      name: "节点框最大宽度",
      desc: "单个节点自动折行前的最大宽度，调大可减少长文本换行",
      min: 200,
      max: 600,
      step: 20,
      value: this.plugin.settings.nodeMaxWidth,
      unit: "px",
      onChange: async (value) => {
        this.plugin.settings.nodeMaxWidth = value;
        await this.plugin.saveSettings();
        this.plugin.notifyViewsOfSettingsChange();
      },
    });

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
            this.plugin.notifyViewsOfSettingsChange();
            this.display();
          })
      );

    this.addSliderSetting(containerEl, {
      name: "横向层距",
      desc: "父子节点之间的水平间距（预留外置展开按钮空间）",
      min: 44,
      max: 160,
      step: 4,
      value: this.plugin.settings.customHGap,
      unit: "px",
      onChange: async (value) => {
        this.plugin.settings.customHGap = value;
        this.plugin.settings.nodeSpacing = "custom";
        await this.plugin.saveSettings();
        this.plugin.notifyViewsOfSettingsChange();
      },
    });

    this.addSliderSetting(containerEl, {
      name: "纵向节点间距",
      desc: "同级兄弟节点之间的垂直间距",
      min: 8,
      max: 64,
      step: 2,
      value: this.plugin.settings.customVGap,
      unit: "px",
      onChange: async (value) => {
        this.plugin.settings.customVGap = value;
        this.plugin.settings.nodeSpacing = "custom";
        await this.plugin.saveSettings();
        this.plugin.notifyViewsOfSettingsChange();
      },
    });

    new Setting(containerEl)
      .setName("在节点卡片显示备注标记")
      .setDesc("关闭后导图卡片更简洁（点击带备注的节点仍可在右下角浮窗查看详情）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showNoteBadge)
          .onChange(async (value) => {
            this.plugin.settings.showNoteBadge = value;
            await this.plugin.saveSettings();
            this.plugin.notifyViewsOfSettingsChange();
          })
      );

    // 分组三：MOC 多笔记聚合
    new Setting(containerEl).setName("MOC 多笔记聚合").setHeading();

    new Setting(containerEl)
      .setName("默认开启聚合双链 (MOC)")
      .setDesc(
        "开启后，打开未单独保存偏好的 Markdown 笔记时默认抽取一层 [[双链]] 子笔记标题骨架（仍可在导图控制栏中针对单篇笔记单独开关）"
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultMocAggregate)
          .onChange(async (value) => {
            this.plugin.settings.defaultMocAggregate = value;
            await this.plugin.saveSettings();
            this.plugin.notifyViewsOfSettingsChange({
              rebuildMarkdownData: true,
              expandMocSubtrees: value,
            });
          })
      );

    this.addSliderSetting(containerEl, {
      name: "MOC 最大聚合子笔记数",
      desc: "单篇导图最多抽取的 1 跳 [[双链]] 子笔记篇数上限",
      min: 5,
      max: 50,
      step: 5,
      value: this.plugin.settings.mocMaxLinkedNotes,
      unit: "篇",
      onChange: async (value) => {
        this.plugin.settings.mocMaxLinkedNotes = value;
        await this.plugin.saveSettings();
        this.scheduleMocRefresh();
      },
    });

    this.addSliderSetting(containerEl, {
      name: "MOC 子笔记抽取深度",
      desc: "从每篇链接子笔记中抽取的节点层级深度上限（支持标题与列表结构，修改后实时更新）",
      min: 1,
      max: 4,
      step: 1,
      value: this.plugin.settings.mocMaxSubDepth,
      unit: "层",
      onChange: async (value) => {
        this.plugin.settings.mocMaxSubDepth = value;
        await this.plugin.saveSettings();
        this.scheduleMocRefresh();
      },
    });

    this.addSliderSetting(containerEl, {
      name: "MOC 单篇子笔记最大节点数",
      desc: "每篇链接子笔记最多挂载的骨架节点数量上限",
      min: 10,
      max: 100,
      step: 10,
      value: this.plugin.settings.mocMaxSubNodesPerNote,
      unit: "个",
      onChange: async (value) => {
        this.plugin.settings.mocMaxSubNodesPerNote = value;
        await this.plugin.saveSettings();
        this.scheduleMocRefresh();
      },
    });

    // 分组四：外部文件格式支持
    new Setting(containerEl).setName("外部文件格式扩展").setHeading();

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
