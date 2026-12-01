export interface MindNode {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  notes?: string;
  labels?: string[];
  href?: string;
  sourceLine?: number;
  checked?: boolean;
  children: MindNode[];
}

export type MarkdownSplitMode = "mixed" | "headings-only" | "lists-only";
export type LayoutDirection = "right" | "balanced";
export type LineStyle = "bezier" | "orthogonal";

export interface MindMapStudioSettings {
  markdownSplitMode: MarkdownSplitMode;
  defaultExpandDepth: number;
  layoutDirection: LayoutDirection;
  lineStyle: LineStyle;
  fontSize: number;
}

export const DEFAULT_SETTINGS: MindMapStudioSettings = {
  markdownSplitMode: "mixed",
  defaultExpandDepth: 3,
  layoutDirection: "right",
  lineStyle: "bezier",
  fontSize: 14,
};
