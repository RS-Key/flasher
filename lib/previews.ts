export const PREVIEW_VARIANTS = [
  "default",
  "pqc",
  "fips-pqc",
  "display",
  "2mb",
  "16mb",
  "romu",
  "token2-pico",
] as const;

export const LEGACY_PREVIEW_VARIANTS = [
  "default",
  "pqc",
  "fips",
  "fips-pqc",
  "strong-pin",
  "strong-pin-pqc",
  "always-uv",
  "always-uv-pqc",
  "strict-up",
  "strict-up-pqc",
  "display",
  "2mb",
  "16mb",
  "board-waveshare-one",
  "board-tenstar-usb",
  "board-seeed-xiao",
  "board-waveshare-touch-lcd",
  "board-abrobot-4m",
  "board-abrobot-16m",
  "strict-config",
] as const;

const previewSets = [PREVIEW_VARIANTS, LEGACY_PREVIEW_VARIANTS] as const;
export type PreviewVariant = typeof previewSets[number][number];

export function isPreviewFilename(filename: string): boolean {
  return previewSets.some((variants) => variants.some((variant) => previewAssetFilename(variant) === filename));
}

export function completePreview(filenames: string[]): boolean {
  const names = new Set(filenames);
  return names.size === filenames.length && previewSets.some((variants) =>
    names.size === variants.length && variants.every((variant) => names.has(previewAssetFilename(variant))),
  );
}
export type PreviewKind = "all" | "pr" | "main";

export interface PreviewPullRequest {
  number: number;
  title: string;
  url: string;
  baseBranch: string;
}

export interface PreviewAssetMetadata {
  variant: PreviewVariant;
  filename: string;
  size: number;
  sha256: string;
}

export interface PreviewUploadMetadata {
  schemaVersion: 1;
  repository: string;
  repositoryId: number;
  event: "pull_request" | "push";
  runId: number;
  runAttempt: number;
  runUrl: string;
  commitSha: string;
  branch: string;
  actor: string;
  sourceRepository: string;
  createdAt: string;
  pullRequests: PreviewPullRequest[];
  assets: PreviewAssetMetadata[];
}

/** Upload of one complete tar.zst archive instead of separate files. */
export interface PreviewArchiveUploadMetadata extends Omit<PreviewUploadMetadata, "schemaVersion"> {
  schemaVersion: 2;
  archive: { size: number; sha256: string };
}

export interface PreviewAsset extends PreviewAssetMetadata {
  id: number;
  buildId: string;
}

export interface PreviewIndividualStorage {
  format: "individual";
}

export interface PreviewArchiveStorage {
  format: "tar.zst";
  filename: string;
  size: number;
  uncompressedSize: number;
  sha256: string;
  archivedAt: string;
  downloadUrl: string;
}

export type PreviewStorage = PreviewIndividualStorage | PreviewArchiveStorage;

export interface PreviewBuildSummary {
  id: string;
  runId: number;
  runAttempt: number;
  event: "pull_request" | "push";
  commitSha: string;
  branch: string;
  actor: string;
  runUrl: string;
  repository: string;
  sourceRepository: string;
  createdAt: string;
  publishedAt: string;
  expiresAt: string;
  pullRequests: PreviewPullRequest[];
  assetCount: number;
}

export interface PreviewBuild extends PreviewBuildSummary {
  assets: PreviewAsset[];
  storage: PreviewStorage;
}

export interface PreviewListResponse {
  items: PreviewBuildSummary[];
  nextCursor: string | null;
}

export function previewAssetFilename(variant: string): string {
  return `firmware-${variant}.uf2`;
}
