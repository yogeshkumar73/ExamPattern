/**
 * Shared TypeScript Interfaces for the Isolated PDF-to-Manim AI Video Service.
 */

export type ManimAnimationStyle =
  | "concept-flow"
  | "formula-breakdown"
  | "step-by-step"
  | "architecture-diagram";

export type ManimRenderQuality = "low" | "medium";

export type ManimGenerationMode = "full" | "script-only" | "render-code";

export interface ManimStoryboardScene {
  heading: string;
  bullets: string[];
  formulaOrCode?: string;
  diagramNodes: string[];
  accentColor?: string;
}

export interface ManimStoryboard {
  topicTitle: string;
  summary: string;
  style: ManimAnimationStyle | string;
  scenes: ManimStoryboardScene[];
}

export interface ManimVideoGenerationResult {
  success: boolean;
  jobId?: string;
  videoFilename?: string;
  videoUrl?: string;
  sizeBytes?: number;
  extractedPreview?: string;
  pageCount?: number;
  storyboard?: ManimStoryboard;
  manimCode?: string;
  engine?: string;
  error?: string;
}

export interface ManimServiceHealth {
  available: boolean;
  mode: "microservice" | "local-cli" | "unavailable";
  ollamaAvailable: boolean;
  lightweightModel?: string | null;
  manimReady: boolean;
}
