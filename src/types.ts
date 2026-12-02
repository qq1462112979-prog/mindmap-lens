export interface MindLink {
  label: string;
  href: string;
}

export interface MindNode {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  notes?: string;
  labels?: string[];
  href?: string;
  links?: MindLink[];
  sourceLine?: number;
  sourceFilePath?: string;
  checked?: boolean;
  children: MindNode[];
}

export interface MindSheet {
  id: string;
  title: string;
  rootTopic: MindNode | null;
  topicCount: number;
}

export interface ParsedXMindResult {
  sheets: MindSheet[];
  thumbnailBytes: Uint8Array | null;
  thumbnailMimeType: string;
}

export type ViewMode = "mindmap" | "outline" | "thumbnail";
export type MarkdownSplitMode = "mixed" | "headings-only" | "lists-only";
export type LayoutDirection = "right" | "balanced";
export type LineStyle = "bezier" | "orthogonal";
export type NodeSpacing = "compact" | "normal" | "relaxed" | "custom";
export type ColorTheme = "obsidian" | "ocean" | "forest" | "sunset";

export interface TransformOptions {
  searchQuery?: string;
  onlyUncheckedTodo?: boolean;
  hideNotes?: boolean;
  maxDepth?: number | null;
  focusNodeId?: string | null;
}

export interface NoteViewPreferences {
  splitMode?: MarkdownSplitMode;
  layoutDirection?: LayoutDirection;
  lineStyle?: LineStyle;
  nodeSpacing?: NodeSpacing;
  colorTheme?: ColorTheme;
  maxDepth?: number | null;
  hideNotes?: boolean;
  onlyUncheckedTodo?: boolean;
  mocAggregate?: boolean;
}

export interface ViewportState {
  scale: number;
  panX: number;
  panY: number;
}

export interface SheetReadingState {
  expandedKeys: string[];
  keyMode: "id" | "path";
  selectedKey?: string | null;
  viewport?: ViewportState;
}

export interface FileReadingState {
  sheetIdx?: number;
  sheets: Record<string, SheetReadingState>;
  updatedAt: number;
}

export interface MindMapStudioSettings {
  markdownSplitMode: MarkdownSplitMode;
  defaultExpandDepth: number;
  layoutDirection: LayoutDirection;
  lineStyle: LineStyle;
  fontSize: number;
  nodeMaxWidth: number;
  nodeSpacing: NodeSpacing;
  customHGap: number;
  customVGap: number;
  colorTheme: ColorTheme;
  showNoteBadge: boolean;
  enableOpmlExtensions: boolean;
  defaultMocAggregate: boolean;
  mocMaxLinkedNotes: number;
  mocMaxSubDepth: number;
  mocMaxSubNodesPerNote: number;
  notePreferences: Record<string, NoteViewPreferences>;
  readingStates: Record<string, FileReadingState>;
}

export const DEFAULT_SETTINGS: MindMapStudioSettings = {
  markdownSplitMode: "mixed",
  defaultExpandDepth: 3,
  layoutDirection: "right",
  lineStyle: "bezier",
  fontSize: 14,
  nodeMaxWidth: 320,
  nodeSpacing: "normal",
  customHGap: 64,
  customVGap: 18,
  colorTheme: "obsidian",
  showNoteBadge: false,
  enableOpmlExtensions: true,
  defaultMocAggregate: false,
  mocMaxLinkedNotes: 20,
  mocMaxSubDepth: 2,
  mocMaxSubNodesPerNote: 40,
  notePreferences: {},
  readingStates: {},
};
