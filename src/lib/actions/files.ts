"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireSession, requireRole, assertApplicationAccess, ForbiddenError, AppRole, isManagement } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { friendlyPrismaError } from "@/lib/prisma-errors";
import { saveUploadedFile, deleteStoredFile, saveFileVersion, revertToGeneration } from "@/lib/storage";
import { UserFacingError } from "@/lib/user-facing-error";
import { toActionResult } from "@/lib/action-result";
import { MAX_FILE_BYTES, cleanFileDescription, fileTooLargeMessage } from "@/lib/file-limits";
import { resolveClientServiceId } from "@/lib/client-services";
import { cleanFileName, resolveFolderId, LIBRARY_ID } from "@/lib/file-folders";
import { requireLibraryAccess } from "@/lib/workspace-library";

// The upload/delete/version actions below are exported as thin
// toActionResult wrappers around a private *Impl: production Next.js redacts
// the message of anything a Server Action throws, so "File is larger than
// 200MB" would reach the toast as a generic server-error string. Returning
// `{ ok: false, error }` instead keeps it intact — see UserFacingError.

// Same CAREGIVER carve-out as assertCanEditTask/assertCanCommentOnTask
// (src/lib/actions/tasks.ts / notes.ts) — never routes through
// Application-level access, so TaskDetailDialog's file pool doesn't throw
// when a Caregiver opens one of their case-tied tasks.
async function assertCanAccessTask(
  session: Awaited<ReturnType<typeof requireSession>>,
  task: { applicationId: string | null; createdById: string; assignees: { userId: string }[] },
  level: "view" | "edit"
) {
  const role = session.user.role as AppRole;
  if (role !== "CAREGIVER" && task.applicationId) {
    await assertApplicationAccess(session, task.applicationId, level);
    return;
  }
  if (isManagement(role)) return;
  const isAssignee = task.assignees.some((a) => a.userId === session.user.id);
  if (!isAssignee && task.createdById !== session.user.id) {
    throw new ForbiddenError("Not your task");
  }
}

async function assertCanAccessFileAsset(
  session: Awaited<ReturnType<typeof requireSession>>,
  asset: {
    applicationId: string | null;
    clientId: string | null;
    library: boolean;
    task: { applicationId: string | null; createdById: string; assignees: { userId: string }[] } | null;
  },
  level: "view" | "edit"
) {
  if (asset.library) {
    await requireLibraryAccess();
    return;
  }
  if (asset.applicationId) {
    await assertApplicationAccess(session, asset.applicationId, level);
    return;
  }
  if (asset.task) {
    await assertCanAccessTask(session, asset.task, level);
    return;
  }
  // Client files have no per-record access-grant concept the way
  // Applications do (no AccessGrant equivalent) — a flat role gate, same
  // as every other Client sub-record this session.
  if (asset.clientId) {
    const role = session.user.role as AppRole;
    if (isManagement(role) || role === "STAFF") return;
    throw new ForbiddenError("Not accessible");
  }
  throw new ForbiddenError("Not accessible");
}

// Signed/completed PDFs can't be re-versioned or deleted — overwriting or
// reverting the object would silently invalidate where a legacy signature
// was flattened (SignatureEvent, the retired in-app self-sign flow — see
// prisma/schema.prisma), or orphan a completed DocuSign envelope's own
// record of its result (envelopeAsCompleted). Also guards deletion:
// SignatureEvent.fileAssetId/DocusignEnvelope.completedFileAssetId have no
// onDelete behavior, so without this check deleting one of these files
// would fail on a raw foreign-key error instead of a plain one.
function assertNotModifiable(
  asset: { signatureEvents: { id: string }[]; envelopeAsCompleted: { id: string } | null },
  action: "have new versions" | "be deleted" = "have new versions"
) {
  if (asset.signatureEvents.length > 0 || asset.envelopeAsCompleted) {
    throw new UserFacingError(`This file has been signed and can't ${action}`);
  }
}

// A file currently out for signature (a non-terminal DocuSign envelope
// points at it as its source) can't be edited out from under the signer —
// the envelope's page/x/y placement was defined against these exact bytes.
function assertNotEnvelopePending(asset: { envelopesAsSource: { id: string }[] }) {
  if (asset.envelopesAsSource.length > 0) {
    throw new UserFacingError("This file is out for signature and can't be changed until that's resolved");
  }
}

function revalidateForAsset(asset: {
  applicationId: string | null;
  clientId: string | null;
  library: boolean;
  task: { applicationId: string | null } | null;
}) {
  if (asset.library) revalidatePath("/files");
  else if (asset.applicationId) revalidatePath(`/applications/${asset.applicationId}`);
  else if (asset.task?.applicationId) revalidatePath(`/applications/${asset.task.applicationId}`);
  else if (asset.clientId) revalidatePath(`/clients/${asset.clientId}`);
  else revalidatePath("/tasks");
}

export async function listFiles(applicationId: string) {
  const session = await requireSession();
  await assertApplicationAccess(session, applicationId, "view");
  const assets = await db.fileAsset.findMany({
    where: { applicationId, correspondenceId: null },
    include: {
      uploadedBy: { select: { id: true, name: true } },
      _count: { select: { versions: true, signatureEvents: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return assets.map(({ _count, ...asset }) => ({
    ...asset,
    versionCount: _count.versions,
    isSigned: _count.signatureEvents > 0,
  }));
}

export async function uploadFile(applicationId: string, formData: FormData) {
  return toActionResult(() => uploadFileImpl(applicationId, formData));
}

async function uploadFileImpl(applicationId: string, formData: FormData) {
  const session = await requireSession();
  await assertApplicationAccess(session, applicationId, "edit");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw new UserFacingError("Choose a file to upload");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UserFacingError(fileTooLargeMessage());
  }

  const description = cleanFileDescription(formData.get("description"));
  // Checked before the upload so a bad folder never leaves an orphaned object.
  const folderId = await resolveFolderId(formData.get("folderId"), { kind: "application", id: applicationId });
  const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
  const mimeType = file.type || "application/octet-stream";

  const asset = await db.fileAsset.create({
    data: {
      applicationId,
      folderId,
      fileName: file.name,
      description,
      storageKey,
      mimeType,
      sizeBytes,
      uploadedById: session.user.id,
      versions: {
        create: { version: 1, generation, fileName: file.name, mimeType, sizeBytes, uploadedById: session.user.id },
      },
    },
    include: { uploadedBy: { select: { id: true, name: true } } },
  });

  await recordAudit({
    entityType: "Application",
    entityId: applicationId,
    action: "upload_file",
    actorId: session.user.id,
    field: "file",
    newValue: file.name,
  });

  revalidatePath(`/applications/${applicationId}`);
  return { ...asset, versionCount: 1, isSigned: false };
}

export async function deleteFile(fileId: string, applicationId: string) {
  return toActionResult(() => deleteFileImpl(fileId, applicationId));
}

async function deleteFileImpl(fileId: string, applicationId: string) {
  const session = await requireSession();
  await assertApplicationAccess(session, applicationId, "edit");

  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: {
      signatureEvents: { select: { id: true } },
      envelopeAsCompleted: { select: { id: true } },
      envelopesAsSource: { where: { status: { in: ["SENT", "DELIVERED"] } }, select: { id: true } },
    },
  });
  assertNotModifiable(asset, "be deleted");
  assertNotEnvelopePending(asset);
  await db.fileAsset
    .delete({ where: { id: fileId } })
    .catch((e) =>
      friendlyPrismaError(e, {
        notFoundMessage: "That file is already gone — someone else may have just deleted it",
        referencedMessage: "This file has been signed and can't be deleted",
      })
    );
  await deleteStoredFile(asset.storageKey);

  await recordAudit({
    entityType: "Application",
    entityId: applicationId,
    action: "delete_file",
    actorId: session.user.id,
    field: "file",
    oldValue: asset.fileName,
  });

  revalidatePath(`/applications/${applicationId}`);
}

export async function listTaskFiles(taskId: string) {
  const session = await requireSession();
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    include: { assignees: { select: { userId: true } } },
  });
  await assertCanAccessTask(session, task, "view");

  const assets = await db.fileAsset.findMany({
    where: { taskId, correspondenceId: null },
    include: {
      uploadedBy: { select: { id: true, name: true } },
      _count: { select: { versions: true, signatureEvents: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return assets.map(({ _count, ...asset }) => ({
    ...asset,
    versionCount: _count.versions,
    isSigned: _count.signatureEvents > 0,
  }));
}

export async function uploadTaskFile(taskId: string, formData: FormData) {
  return toActionResult(() => uploadTaskFileImpl(taskId, formData));
}

async function uploadTaskFileImpl(taskId: string, formData: FormData) {
  const session = await requireSession();
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    include: { assignees: { select: { userId: true } } },
  });
  await assertCanAccessTask(session, task, "edit");

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw new UserFacingError("Choose a file to upload");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UserFacingError(fileTooLargeMessage());
  }

  const description = cleanFileDescription(formData.get("description"));
  const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
  const mimeType = file.type || "application/octet-stream";

  const asset = await db.fileAsset.create({
    data: {
      taskId,
      fileName: file.name,
      description,
      storageKey,
      mimeType,
      sizeBytes,
      uploadedById: session.user.id,
      versions: {
        create: { version: 1, generation, fileName: file.name, mimeType, sizeBytes, uploadedById: session.user.id },
      },
    },
    include: { uploadedBy: { select: { id: true, name: true } } },
  });

  await recordAudit({
    entityType: "Task",
    entityId: taskId,
    action: "upload_file",
    actorId: session.user.id,
    field: "file",
    newValue: file.name,
  });

  if (task.applicationId) revalidatePath(`/applications/${task.applicationId}`);
  else revalidatePath("/tasks");
  return { ...asset, versionCount: 1, isSigned: false };
}

export async function deleteTaskFile(fileId: string, taskId: string) {
  return toActionResult(() => deleteTaskFileImpl(fileId, taskId));
}

async function deleteTaskFileImpl(fileId: string, taskId: string) {
  const session = await requireSession();
  const task = await db.task.findUniqueOrThrow({
    where: { id: taskId },
    include: { assignees: { select: { userId: true } } },
  });
  await assertCanAccessTask(session, task, "edit");

  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: {
      signatureEvents: { select: { id: true } },
      envelopeAsCompleted: { select: { id: true } },
      envelopesAsSource: { where: { status: { in: ["SENT", "DELIVERED"] } }, select: { id: true } },
    },
  });
  assertNotModifiable(asset, "be deleted");
  assertNotEnvelopePending(asset);
  await db.fileAsset
    .delete({ where: { id: fileId } })
    .catch((e) =>
      friendlyPrismaError(e, {
        notFoundMessage: "That file is already gone — someone else may have just deleted it",
        referencedMessage: "This file has been signed and can't be deleted",
      })
    );
  await deleteStoredFile(asset.storageKey);

  await recordAudit({
    entityType: "Task",
    entityId: taskId,
    action: "delete_file",
    actorId: session.user.id,
    field: "file",
    oldValue: asset.fileName,
  });

  if (task.applicationId) revalidatePath(`/applications/${task.applicationId}`);
  else revalidatePath("/tasks");
}

// Client files: the signed agreement, EIN letter, W-9, licenses, insurance
// certificates — whatever needs to live on the client record itself rather
// than under a specific case. Flat ADMIN/MANAGER/STAFF role gate, same as
// every other Client sub-record — Clients have no per-record access-grant
// concept the way Applications do.
const MANAGE_ROLES: AppRole[] = ["ADMIN", "MANAGER", "STAFF"];

// `clientServiceId` narrows to one service's documents (the service page);
// omitted = every file on the client, whichever service it's under.
export async function listClientFiles(clientId: string, opts: { clientServiceId?: string } = {}) {
  await requireRole(MANAGE_ROLES);
  const assets = await db.fileAsset.findMany({
    where: { clientId, ...(opts.clientServiceId && { clientServiceId: opts.clientServiceId }) },
    include: {
      uploadedBy: { select: { id: true, name: true } },
      clientService: { select: { id: true, name: true } },
      _count: { select: { versions: true, signatureEvents: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return assets.map(({ _count, ...asset }) => ({
    ...asset,
    versionCount: _count.versions,
    isSigned: _count.signatureEvents > 0,
  }));
}

export async function uploadClientFile(clientId: string, formData: FormData) {
  return toActionResult(() => uploadClientFileImpl(clientId, formData));
}

async function uploadClientFileImpl(clientId: string, formData: FormData) {
  const session = await requireRole(MANAGE_ROLES);

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw new UserFacingError("Choose a file to upload");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UserFacingError(fileTooLargeMessage());
  }

  // Checked before the upload so a bad service id never leaves an orphaned
  // object in storage.
  const description = cleanFileDescription(formData.get("description"));
  const clientServiceId = await resolveClientServiceId(formData.get("clientServiceId"), clientId);
  const folderId = await resolveFolderId(formData.get("folderId"), { kind: "client", id: clientId });
  const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
  const mimeType = file.type || "application/octet-stream";

  const asset = await db.fileAsset
    .create({
      data: {
        clientId,
        clientServiceId,
        folderId,
        fileName: file.name,
        description,
        storageKey,
        mimeType,
        sizeBytes,
        uploadedById: session.user.id,
        versions: {
          create: { version: 1, generation, fileName: file.name, mimeType, sizeBytes, uploadedById: session.user.id },
        },
      },
      include: {
        uploadedBy: { select: { id: true, name: true } },
        clientService: { select: { id: true, name: true } },
      },
    })
    .catch((e) => friendlyPrismaError(e, { notFoundMessage: "That client no longer exists" }));

  await recordAudit({
    entityType: "Client",
    entityId: clientId,
    action: "upload_file",
    actorId: session.user.id,
    field: "file",
    newValue: file.name,
  });

  revalidatePath(`/clients/${clientId}`);
  if (clientServiceId) revalidatePath(`/clients/${clientId}/services/${clientServiceId}`);
  return { ...asset, versionCount: 1, isSigned: false };
}

export async function deleteClientFile(fileId: string, clientId: string) {
  return toActionResult(() => deleteClientFileImpl(fileId, clientId));
}

async function deleteClientFileImpl(fileId: string, clientId: string) {
  const session = await requireRole(MANAGE_ROLES);

  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: {
      signatureEvents: { select: { id: true } },
      envelopeAsCompleted: { select: { id: true } },
      envelopesAsSource: { where: { status: { in: ["SENT", "DELIVERED"] } }, select: { id: true } },
    },
  });
  assertNotModifiable(asset, "be deleted");
  assertNotEnvelopePending(asset);
  await db.fileAsset
    .delete({ where: { id: fileId } })
    .catch((e) =>
      friendlyPrismaError(e, {
        notFoundMessage: "That file is already gone — someone else may have just deleted it",
        referencedMessage: "This file has been signed and can't be deleted",
      })
    );
  await deleteStoredFile(asset.storageKey);

  await recordAudit({
    entityType: "Client",
    entityId: clientId,
    action: "delete_file",
    actorId: session.user.id,
    field: "file",
    oldValue: asset.fileName,
  });

  revalidatePath(`/clients/${clientId}`);
}

// ---- The workspace's file library (a client workspace's Files page) ------

export async function listLibraryFiles() {
  await requireLibraryAccess();
  const assets = await db.fileAsset.findMany({
    where: { library: true },
    include: { uploadedBy: { select: { id: true, name: true } }, _count: { select: { versions: true, signatureEvents: true } } },
    orderBy: { createdAt: "desc" },
  });
  return assets.map(({ _count, ...asset }) => ({ ...asset, versionCount: _count.versions, isSigned: _count.signatureEvents > 0 }));
}

/** `_id` is unused (one library per workspace); kept for the upload route's (id, form) shape. */
export async function uploadLibraryFile(_id: string, formData: FormData) {
  return toActionResult(() => uploadLibraryFileImpl(formData));
}

async function uploadLibraryFileImpl(formData: FormData) {
  const session = await requireLibraryAccess();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new UserFacingError("Choose a file to upload");
  if (file.size > MAX_FILE_BYTES) throw new UserFacingError(fileTooLargeMessage());

  const description = cleanFileDescription(formData.get("description"));
  const folderId = await resolveFolderId(formData.get("folderId"), { kind: "library", id: LIBRARY_ID });
  const { storageKey, sizeBytes, generation } = await saveUploadedFile(file);
  const mimeType = file.type || "application/octet-stream";
  const asset = await db.fileAsset.create({
    data: {
      library: true,
      folderId,
      fileName: file.name,
      description,
      storageKey,
      mimeType,
      sizeBytes,
      uploadedById: session.user.id,
      versions: { create: { version: 1, generation, fileName: file.name, mimeType, sizeBytes, uploadedById: session.user.id } },
    },
    include: { uploadedBy: { select: { id: true, name: true } } },
  });
  await recordAudit({ entityType: "WorkspaceLibrary", entityId: LIBRARY_ID, action: "upload_file", actorId: session.user.id, field: "file", newValue: file.name });
  revalidatePath("/files");
  return { ...asset, versionCount: 1, isSigned: false };
}

export async function deleteLibraryFile(fileId: string) {
  return toActionResult(async () => {
    const session = await requireLibraryAccess();
    const asset = await db.fileAsset.findUnique({ where: { id: fileId }, select: { id: true, library: true, fileName: true, storageKey: true } });
    if (!asset?.library) throw new UserFacingError("That file is already gone — someone else may have just deleted it");
    await db.fileAsset.delete({ where: { id: fileId } });
    await deleteStoredFile(asset.storageKey);
    await recordAudit({ entityType: "WorkspaceLibrary", entityId: LIBRARY_ID, action: "delete_file", actorId: session.user.id, field: "file", oldValue: asset.fileName });
    revalidatePath("/files");
  });
}

export async function listFileVersions(fileId: string) {
  const session = await requireSession();
  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: { task: { include: { assignees: { select: { userId: true } } } } },
  });
  await assertCanAccessFileAsset(session, asset, "view");

  return db.fileVersion.findMany({
    where: { fileAssetId: fileId },
    include: { uploadedBy: { select: { id: true, name: true } } },
    orderBy: { version: "desc" },
  });
}

export async function uploadNewFileVersion(fileId: string, formData: FormData) {
  return toActionResult(() => uploadNewFileVersionImpl(fileId, formData));
}

async function uploadNewFileVersionImpl(fileId: string, formData: FormData) {
  const session = await requireSession();
  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: {
      task: { include: { assignees: { select: { userId: true } } } },
      signatureEvents: { select: { id: true } },
      envelopeAsCompleted: { select: { id: true } },
      envelopesAsSource: { where: { status: { in: ["SENT", "DELIVERED"] } }, select: { id: true } },
    },
  });
  await assertCanAccessFileAsset(session, asset, "edit");
  assertNotModifiable(asset);
  assertNotEnvelopePending(asset);

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw new UserFacingError("Choose a file to upload");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new UserFacingError(fileTooLargeMessage());
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = file.type || "application/octet-stream";
  const { generation } = await saveFileVersion(asset.storageKey, buffer, mimeType);

  const latest = await db.fileVersion.findFirst({ where: { fileAssetId: fileId }, orderBy: { version: "desc" } });
  const nextVersion = (latest?.version ?? 0) + 1;

  const [, updated] = await db.$transaction(async (tx) => [
    await tx.fileVersion.create({
      data: {
        fileAssetId: fileId,
        version: nextVersion,
        generation,
        fileName: file.name,
        mimeType,
        sizeBytes: buffer.byteLength,
        uploadedById: session.user.id,
      },
    }),
    await tx.fileAsset.update({
      where: { id: fileId },
      data: { fileName: file.name, mimeType, sizeBytes: buffer.byteLength },
      include: { uploadedBy: { select: { id: true, name: true } } },
    }),
  ] as const);

  const entityType = asset.applicationId ? "Application" : asset.clientId ? "Client" : "Task";
  const entityId = asset.applicationId ?? asset.clientId ?? asset.taskId!;
  await recordAudit({
    entityType,
    entityId,
    action: "upload_file_version",
    actorId: session.user.id,
    field: "file",
    newValue: `${file.name} (v${nextVersion})`,
  });

  revalidateForAsset(asset);
  return updated;
}

export async function revertFileVersion(fileId: string, versionId: string) {
  return toActionResult(() => revertFileVersionImpl(fileId, versionId));
}

async function revertFileVersionImpl(fileId: string, versionId: string) {
  const session = await requireSession();
  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    include: {
      task: { include: { assignees: { select: { userId: true } } } },
      signatureEvents: { select: { id: true } },
      envelopeAsCompleted: { select: { id: true } },
      envelopesAsSource: { where: { status: { in: ["SENT", "DELIVERED"] } }, select: { id: true } },
    },
  });
  await assertCanAccessFileAsset(session, asset, "edit");
  assertNotModifiable(asset);
  assertNotEnvelopePending(asset);

  const target = await db.fileVersion.findUniqueOrThrow({ where: { id: versionId } });
  if (target.fileAssetId !== fileId) throw new ForbiddenError("Version does not belong to this file");

  const { generation } = await revertToGeneration(asset.storageKey, target.generation);

  const latest = await db.fileVersion.findFirst({ where: { fileAssetId: fileId }, orderBy: { version: "desc" } });
  const nextVersion = (latest?.version ?? 0) + 1;

  const [, updated] = await db.$transaction(async (tx) => [
    await tx.fileVersion.create({
      data: {
        fileAssetId: fileId,
        version: nextVersion,
        generation,
        fileName: target.fileName,
        mimeType: target.mimeType,
        sizeBytes: target.sizeBytes,
        uploadedById: session.user.id,
      },
    }),
    await tx.fileAsset.update({
      where: { id: fileId },
      data: { fileName: target.fileName, mimeType: target.mimeType, sizeBytes: target.sizeBytes },
      include: { uploadedBy: { select: { id: true, name: true } } },
    }),
  ] as const);

  const entityType = asset.applicationId ? "Application" : asset.clientId ? "Client" : "Task";
  const entityId = asset.applicationId ?? asset.clientId ?? asset.taskId!;
  await recordAudit({
    entityType,
    entityId,
    action: "revert_file_version",
    actorId: session.user.id,
    field: "file",
    oldValue: asset.fileName,
    newValue: `reverted to v${target.version} (now v${nextVersion})`,
  });

  revalidateForAsset(asset);
  return updated;
}

export async function renameFile(fileId: string, name: string) {
  return toActionResult(() => renameFileImpl(fileId, name));
}

// Only the name people see changes; the stored object and every version's
// own fileName stay as they were, so version history still shows what each
// upload was called. Signed files can be renamed — their bytes don't change.
async function renameFileImpl(fileId: string, rawName: string) {
  const session = await requireSession();
  const fileName = cleanFileName(rawName);
  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    select: {
      fileName: true,
      applicationId: true,
      clientId: true,
      library: true,
      task: { select: { applicationId: true, createdById: true, assignees: { select: { userId: true } } } },
    },
  });
  await assertCanAccessFileAsset(session, asset, "edit");
  if (asset.fileName === fileName) return;
  await db.fileAsset
    .update({ where: { id: fileId }, data: { fileName } })
    .catch((e) => friendlyPrismaError(e, { notFoundMessage: "That file is already gone — someone else may have just deleted it" }));

  const entity = asset.applicationId
    ? { entityType: "Application", entityId: asset.applicationId }
    : asset.clientId
      ? { entityType: "Client", entityId: asset.clientId }
      : asset.library
        ? { entityType: "WorkspaceLibrary", entityId: LIBRARY_ID }
        : { entityType: "FileAsset", entityId: fileId };
  await recordAudit({ ...entity, action: "rename_file", actorId: session.user.id, field: "file", oldValue: asset.fileName, newValue: fileName });
  revalidateForAsset(asset);
}

export async function updateFileDescription(fileId: string, description: string) {
  return toActionResult(() => updateFileDescriptionImpl(fileId, description));
}

// Free-form notes on a file. Blank clears it. Allowed on signed files —
// like a rename, it doesn't touch the bytes.
async function updateFileDescriptionImpl(fileId: string, raw: string) {
  const session = await requireSession();
  const description = cleanFileDescription(raw);
  const asset = await db.fileAsset.findUniqueOrThrow({
    where: { id: fileId },
    select: {
      fileName: true,
      description: true,
      applicationId: true,
      clientId: true,
      library: true,
      task: { select: { applicationId: true, createdById: true, assignees: { select: { userId: true } } } },
    },
  });
  await assertCanAccessFileAsset(session, asset, "edit");
  if (asset.description === description) return;
  await db.fileAsset
    .update({ where: { id: fileId }, data: { description } })
    .catch((e) => friendlyPrismaError(e, { notFoundMessage: "That file is already gone — someone else may have just deleted it" }));

  const entity = asset.applicationId
    ? { entityType: "Application", entityId: asset.applicationId }
    : asset.clientId
      ? { entityType: "Client", entityId: asset.clientId }
      : asset.library
        ? { entityType: "WorkspaceLibrary", entityId: LIBRARY_ID }
        : { entityType: "FileAsset", entityId: fileId };
  await recordAudit({ ...entity, action: "update_file_description", actorId: session.user.id, field: "file", newValue: asset.fileName });
  revalidateForAsset(asset);
}
