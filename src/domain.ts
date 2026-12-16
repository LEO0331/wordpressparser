// Compile-time counterparts of boundary contracts. Keep runtime checks in contracts.js.
export type Language = "en" | "zh-TW" | "auto";
export type GenerationMode = "parser" | "ai";
export type CorrectionScope = "knowledge" | "persona";
export type NormalizedPost = Readonly<{
  title: string; content: string; date?: string | null; url?: string | null;
  categories?: readonly (string | number)[]; tags?: readonly (string | number)[];
}>;
export type MutationRecord =
  | { state: "pending"; requestHash: string; createdAt: string }
  | { state: "completed"; requestHash: string; status: number; response: unknown; createdAt: string };
export type RevisionRef = Readonly<{ slug: string; revisionId: string }>;
export type Result<T> = { ok: true; value: T } | { ok: false; code: string };
