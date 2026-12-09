/** A local library entry is independent of the imported project's own id. */
export interface WorkSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  thumbnailDataUrl: string;
  widthMm: number;
  heightMm: number;
  placementCount: number;
  revision: number;
  deletedAt?: string;
}
export interface WorkRecord extends WorkSummary { content: string }
export interface WorkWrite {
  id: string;
  /** 0 creates a new entry; existing entries require the last known revision. */
  expectedRevision: number;
  name: string;
  content: string;
  thumbnailDataUrl: string;
  widthMm: number;
  heightMm: number;
  placementCount: number;
}
export interface WorkStore {
  list(includeDeleted?: boolean): Promise<WorkSummary[]>;
  read(id: string): Promise<WorkRecord | null>;
  write(input: WorkWrite): Promise<WorkSummary>;
  trash(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  migrationDone(): Promise<boolean>;
  markMigrationDone(): Promise<void>;
}
