export type FileRow = {
  id: string;
  fileName: string;
  /** Free-form notes on the file; null when none. */
  description?: string | null;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  uploadedBy: { name: string };
  versionCount: number;
  isSigned: boolean;
  /** Client and application files only (docs/file-management-plan.md). */
  folderId?: string | null;
  /** Library files uploaded on a checklist task: that task. */
  workTask?: { title: string } | null;
};
