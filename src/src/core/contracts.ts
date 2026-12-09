import type {ClassroomPreviewSettings} from './classroom.ts';
/** Shared contracts: all persisted geometry is in millimetres. */
export type DimensionSourceKind = 'reference' | 'user-input' | 'measured';

export interface DimensionSource {
  kind: DimensionSourceKind;
  label: string;
  sourceUrl?: string;
}

export interface Surface {
  id: string;
  spaceKey: string;
  functionKey: string;
  presetKey?: string;
  widthMm: number;
  heightMm: number;
  overflowMm: number;
  dimensionSource: DimensionSource;
}

export interface Asset {
  id: string;
  name: string;
  relativePath?: string;
  mime: 'image/png' | 'image/jpeg';
  /** Original image bytes, embedded so saved projects survive moved folders. */
  dataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  /** Dimensions refer to the complete source canvas, including transparent margins. */
  sizeBasis: 'full-image';
  suggestedWidthMm: number;
  dimensionSource: DimensionSource;
  libraryId?: string;
  /** Optional matching artwork for the handcopy line-art canvas and printer. */
  lineArtAssetId?: string;
  /** Physical resolution of a linked line art file when it differs from the color placement frame. */
  lineArtPpi?: number;
}

export type WorkKind = 'decor' | 'newspaper' | 'display';
export type PlacementRole = 'bottom' | 'middle' | 'card' | 'span' | 'replacement';
export type PlacementMark = 'fold' | 'raise';
export interface PlacementVariant { lang: 'zh' | 'en' | 'both'; figure: 'girl' | 'boy' | 'none' }
export interface HandcopyVariant { id: string; label: string; lang: 'zh' | 'en'; figure: 'girl' | 'boy' }
export interface NormalizedCrop { x: number; y: number; width: number; height: number }
export interface ReferenceImage {
  id: string; name: string; mime: 'image/png' | 'image/jpeg'; dataUrl: string;
  pixelWidth: number; pixelHeight: number;
}
export interface LayoutTemplate {
  name: string; workKind: WorkKind; surface: Surface; placements: Placement[];
}
export interface AssetLibrary {
  id: string; name: string; assetIds: string[]; defaultTemplate?: LayoutTemplate;
}

export interface Placement {
  id: string;
  assetId: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  zIndex: number;
  /** Clockwise about the image centre. x/y remain the unrotated frame origin; old files default to 0. */
  rotationDeg?: number;
  /** Persisted fixed selection group; absent in older projects. */
  groupId?: string;
  /** Explicit user designation, never inferred from a filename. */
  isBackground?: boolean;
  /** 1.3.0: hidden on the canvas and left out of printing by default. Older versions ignore it. */
  hidden?: boolean;
  /** 1.3.0: name shown in the layers panel; falls back to the asset name. */
  label?: string;
  locked: boolean;
  /** First release always preserves the original full-image aspect ratio. */
  aspectLocked: true;
  dimensionSource: DimensionSource;
  crop?: NormalizedCrop;
  role?: PlacementRole;
  /** Include this supplement in line-art printing even when hidden on the color canvas. */
  includeInLineArt?: boolean;
  variant?: PlacementVariant;
  fullPage?: boolean;
  home?: { xMm: number; yMm: number };
  marks?: PlacementMark[];
  /** Handcopy replacement cards share a target; activating one hides its own original placements. */
  replacementTarget?: string;
  replacementHideIds?: string[];
  overlayTargetMm?: { xMm: number; yMm: number; widthMm: number; heightMm: number };
}

export interface Project {
  /** Optional room preview; never used as the print geometry source. */
  classroomPreview?: ClassroomPreviewSettings;
  /** Stable room zone binding; works retain original mm geometry. */
  classroomZoneId?: string;
  /** 1.3.0: names of fixed groups (key = Placement.groupId). Older versions ignore it. */
  groupNames?: Record<string, string>;
  schemaVersion: 2;
  id: string;
  name: string;
  surface: Surface;
  workKind: WorkKind;
  printSettings: PrintSettings;
  /** Independent print-only arrangement; may be stale after later artwork changes. */
  manualPrintLayout?: ManualPrintLayout;
  referenceImage?: ReferenceImage;
  libraries: AssetLibrary[];
  activeLibraryId?: string;
  assets: Asset[];
  placements: Placement[];
  /** Handcopy-only view variants. Absent in legacy decor projects. */
  variants?: HandcopyVariant[];
  activeVariant?: string;
  handcopyArtMode?: 'color' | 'line';
  createdAt: string;
  updatedAt: string;
}

export interface SurfacePreset {
  id: string;
  label: string;
  spaceKey: string;
  functionKey: string;
  widthMm: number;
  heightMm: number;
  dimensionSource: DimensionSource;
}

export interface SpaceOption {
  key: string;
  label: string;
}

export interface PointMm { xMm: number; yMm: number }
export interface SizeMm { widthMm: number; heightMm: number }

export interface GeometryIssue {
  placementId: string;
  code: 'outside-surface' | 'missing-asset' | 'invalid-geometry' | 'aspect-ratio';
  message: string;
  overflowMm?: { left: number; top: number; right: number; bottom: number };
}

export interface AutoLayoutOptions {
  marginMm?: number;
  gapMm?: number;
}

export type AutoLayoutResult =
  | { ok: true; project: Project; strategy: string; message: string }
  | { ok: false; message: string; unplacedIds: string[]; reason: 'empty' | 'invalid' | 'locked' | 'oversized' | 'no-fit' };

export interface HistoryState {
  past: Project[];
  present: Project;
  future: Project[];
  limit: number;
}

/** UI calls once at gesture end; transient drag previews do not enter history. */
export interface EditorChange {
  project: Project;
  label: string;
  history: 'commit' | 'preview';
}
export type OnEditorChange = (change: EditorChange) => void;

export interface ImportedImage {
  id: string;
  name: string;
  relativePath: string;
  mime: string;
  dataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
  sourcePath?: string;
}

export interface ImportedDirectory {
  images: ImportedImage[];
  libraryName: string;
  templateContent?: string;
  templateError?: string;
  /** 1.1.0: the dropped folder was a product folder; it was registered instead of imported as images. */
  productIds?: string[];
}

export interface PaperPreset { id: string; label: string; widthMm: number; heightMm: number }
export interface PrintSettings {
  paperId: string; paperLabel: string; widthMm: number; heightMm: number;
  marginMm: number; gapMm: number; allowRotation: boolean;
}
export interface PrintPageItem {
  /** Additional half-turn within the same print rectangle, used for contour nesting. */
  reversePrint?: boolean;
  placementId: string; assetId: string; name: string;
  /** Top-left corner of the occupied rectangle after rotation. */
  xMm: number; yMm: number;
  /** Cropped image dimensions before rotation, after any explicit print-only scaling. */
  widthMm: number; heightMm: number; rotation: 0 | 90;
  crop?: NormalizedCrop; scale: number;
  /** 1.0.1: present only when one oversized placement is split across sheets. Absent in 1.0.0 files. */
  tile?: PrintTile;
  /** Dedicated full-sheet bottom page; it bypasses margins, labels and calibration marks. */
  fullPage?: boolean;
  marks?: PlacementMark[];
}
/** One block of a split placement. widthMm/heightMm of the owning item are this block's size. */
export interface PrintTile {
  /** Two-digit placement number shown to the user, e.g. "07". */
  label: string;
  /** 1-based, row-major: part = row * cols + col + 1. */
  part: number; count: number; col: number; row: number; cols: number; rows: number;
  /** Block position inside the complete (cropped) item before rotation, in mm. */
  offsetXMm: number; offsetYMm: number;
  fullWidthMm: number; fullHeightMm: number;
  /** Shared strip between neighbouring blocks; the right/lower block covers the strip of the left/upper one. */
  overlapMm: number;
}
export interface PrintPage { index: number; widthMm: number; heightMm: number; items: PrintPageItem[]; fullPage?: boolean }
export interface PrintScaleAdjustment {
  placementId: string; name: string; originalWidthMm: number; originalHeightMm: number;
  widthMm: number; heightMm: number; scale: number;
}
export interface PrintPlan {
  settings: PrintSettings; pages: PrintPage[]; adjustments: PrintScaleAdjustment[]; selectedPlacementIds: string[];
}
export interface ManualPrintItem extends PrintPageItem { instanceId: string }
export interface ManualPrintPage extends PrintPage { pageId: string; items: ManualPrintItem[] }
export interface ManualPrintLayout extends PrintPlan {
  pages: ManualPrintPage[];
  /** Canonical dimensions/configuration signature; excludes page positions/order. */
  basisKey: string;
  manual: boolean;
}
export interface ManualPrintHistory {
  past: ManualPrintLayout[]; present: ManualPrintLayout; future: ManualPrintLayout[];
  automatic: ManualPrintLayout; limit: number;
}
export type PrintPlanResult =
  | { ok: true; plan: PrintPlan }
  | { ok: false; reason: 'empty' | 'invalid' | 'oversized'; message: string; oversized: PrintScaleAdjustment[] };

export interface ImportAssetsResult {
  project: Project;
  addedAssetIds: string[];
  rejected: Array<{ name: string; reason: string }>;
}

export type ProjectValidationResult =
  | { ok: true; project: Project; warnings: string[] }
  | { ok: false; errors: string[] };

export interface ProductEntry {
  id: string; name: string; dir: string;
  /** program = 程序旁的「产品」文件夹；external = 用户打开过的其他位置 */
  location: 'program' | 'external';
  status: 'ok' | 'missing';
  thumbnail?: string; lastOpened?: string;
}
export interface DesktopBridge {
  readPreset(): Promise<{content?:string;error?:string;format?:string}>;
  /** 1.1.0 产品文件夹链路（可选：旧桥接没有这些方法）。 */
  listProducts?(): Promise<ProductEntry[]>;
  openProduct?(id: string): Promise<{content:string;format?:string;product:{id:string;name:string;dir:string}}>;
  pickProduct?(): Promise<{ids:string[]}|null>;
  relocateProduct?(id: string): Promise<{id:string;dir:string;auto:boolean;different?:boolean}|null>;
  forgetProduct?(id: string): Promise<void>;
  exportDeliveryPreset(input:{content:string}): Promise<{path:string}|null>;
  listWorks(includeDeleted?: boolean): Promise<import('../library/types').WorkSummary[]>;
  readWork(id: string): Promise<import('../library/types').WorkRecord | null>;
  writeWork(input: import('../library/types').WorkWrite): Promise<import('../library/types').WorkSummary>;
  trashWork(id: string): Promise<void>;
  restoreWork(id: string): Promise<void>;
  workMigrationDone(): Promise<boolean>;
  markWorkMigrationDone(): Promise<void>;
  setFullscreen(value: boolean): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  setCloseGuard(value: boolean): Promise<void>;
  onCloseRequested(listener: () => void): () => void;
  closeWindow(): Promise<void>;
  pickImages(): Promise<ImportedImage[]>;
  pickImageDirectory(): Promise<ImportedDirectory>;
  pickImageDirectories(): Promise<ImportedDirectory>;
  importDroppedFiles(files: File[], options?: { singleImage?: boolean }): Promise<ImportedDirectory>;
  openProject(): Promise<{ path: string; content: string } | null>;
  saveProject(input: { name: string; content: string }): Promise<{ path: string } | null>;
  exportPng(input: { name: string; dataUrl: string }): Promise<{ path: string } | null>;
  exportPdf(input: { name: string; base64: string }): Promise<{ path: string } | null>;
  saveDefaultTemplate(input: { content: string }): Promise<{ path: string } | null>;
  saveAutosave(content: string): Promise<void>;
  loadAutosave(): Promise<string | null>;
}

declare global {
  interface Window { desktop?: DesktopBridge }
}
