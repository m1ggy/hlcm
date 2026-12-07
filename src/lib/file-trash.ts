import { db, type TenantTx } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { deleteStoredFileAllVersions } from "@/lib/storage";
import { UserFacingError } from "@/lib/user-facing-error";
import { auditEntity, freeName, lockOwner, ownerOf, ownerWhere, sameOwner, type FolderOwner } from "@/lib/file-folders";

// The Trash for client, application and library files (the folder browser).
//
// Deleting a file or a folder sets deletedAt instead of removing anything:
// trashed rows are hidden everywhere except the Trash view, and purged for
// good TRASH_DAYS later (instrumentation.ts) or when someone empties it.
//
// Rules that keep the tree simple:
// - A trashed folder only holds trashed things. Nothing live can be moved,
//   uploaded or created into one (folderInOwner treats it as gone).
// - Trashing a folder stamps it, its live subfolders and their live files
//   with one deletedAt. Restoring it brings back exactly what shares that
//   stamp; anything trashed earlier on its own stays in the Trash, and shows
//   up there as its own item once its folder is back.
// - The Trash lists only "top" items: a trashed folder whose parent is live,
//   or a trashed file whose folder is live (or that sits at the top level).
// - Files with signature records (signed, or ever sent through DocuSign)
//   can't be trashed: those records would block the purge.

export const TRASH_DAYS = 30;

export type TrashItem = {
  kind: "file" | "folder";
  id: string;
  name: string;
  deletedAt: Date;
  deletedBy: string | null;
  /** Where it was: "Files / Licenses". */
  from: string;
  /** Files: its size. Folders: files and folders inside, total size. */
  sizeBytes: number;
  mimeType?: string;
  fileCount?: number;
  folderCount?: number;
};

// Any signature record pins a file: SignatureEvent and both DocusignEnvelope
// links have no onDelete, so a file with one could never be purged later.
const blockingInclude = {
  signatureEvents: { select: { id: true } },
  envelopeAsCompleted: { select: { id: true } },
  envelopesAsSource: { select: { status: true } },
} as const;

type BlockCheck = {
  fileName: string;
  signatureEvents: { id: string }[];
  envelopeAsCompleted: { id: string } | null;
  envelopesAsSource: { status: string }[];
};

const isPending = (f: BlockCheck) => f.envelopesAsSource.some((e) => e.status === "SENT" || e.status === "DELIVERED");

function assertNoneBlocked(files: BlockCheck[], where: string) {
  const pending = files.filter(isPending);
  const signed = files.filter((f) => !isPending(f) && (f.signatureEvents.length > 0 || f.envelopeAsCompleted || f.envelopesAsSource.length > 0));
  if (signed.length === 0 && pending.length === 0) return;
  const names = (list: BlockCheck[]) =>
    list
      .slice(0, 3)
      .map((f) => `"${f.fileName}"`)
      .join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");
  const parts = [
    signed.length ? `${names(signed)} ${signed.length === 1 ? "has" : "have"} signature records` : null,
    pending.length ? `${names(pending)} ${pending.length === 1 ? "is" : "are"} out for signature` : null,
  ].filter(Boolean);
  throw new UserFacingError(`${where} can't be deleted: ${parts.join("; ")}. Move ${signed.length + pending.length === 1 ? "it" : "them"} out first.`);
}

/** Ids of `rootId` and every folder under it, from a list of (id, parentId). */
function subtree(rows: { id: string; parentId: string | null }[], rootId: string) {
  const kids = new Map<string, string[]>();
  for (const r of rows) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r.id]);
  const out = [rootId];
  for (let i = 0; i < out.length; i++) out.push(...(kids.get(out[i]) ?? []));
  return out;
}

async function trashedFolder(tx: TenantTx, owner: FolderOwner, folderId: string) {
  const folder = await tx.fileFolder.findUnique({
    where: { id: folderId },
    select: { id: true, parentId: true, name: true, clientId: true, applicationId: true, library: true, deletedAt: true },
  });
  if (!folder || !folder.deletedAt || !sameOwner(ownerOf(folder), owner)) {
    throw new UserFacingError("That's no longer in the Trash — refresh and try again");
  }
  return { ...folder, deletedAt: folder.deletedAt };
}

/** Moves files to the Trash. All must be this owner's, live, and not signed. */
export async function trashFiles(owner: FolderOwner, fileIds: string[], actorId: string) {
  const ids = [...new Set(fileIds)];
  if (ids.length === 0) return 0;
  if (ids.length > 500) throw new UserFacingError("Delete up to 500 files at a time");
  const names = await db.$transaction(async (tx) => {
    await lockOwner(tx, owner);
    const files = await tx.fileAsset.findMany({
      where: { id: { in: ids }, ...ownerWhere(owner), correspondenceId: null, deletedAt: null },
      select: { id: true, fileName: true, ...blockingInclude },
    });
    if (files.length !== ids.length) throw new UserFacingError("Some of those files are gone — refresh and try again");
    assertNoneBlocked(files, files.length === 1 ? "This file" : "These files");
    await tx.fileAsset.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date(), deletedById: actorId } });
    return files.map((f) => f.fileName);
  });
  await recordAudit({ ...auditEntity(owner), action: "trash_files", actorId, field: "file", oldValue: names.join(", ") });
  return names.length;
}

/** Moves a folder and everything in it to the Trash. */
export async function trashFolder(owner: FolderOwner, folderId: string, actorId: string) {
  const result = await db.$transaction(async (tx) => {
    await lockOwner(tx, owner);
    const folder = await tx.fileFolder.findUnique({
      where: { id: folderId },
      select: { id: true, name: true, clientId: true, applicationId: true, library: true, deletedAt: true },
    });
    if (!folder || folder.deletedAt || !sameOwner(ownerOf(folder), owner)) throw new UserFacingError("That folder no longer exists");
    const live = await tx.fileFolder.findMany({ where: { ...ownerWhere(owner), deletedAt: null }, select: { id: true, parentId: true } });
    const folderIds = subtree(live, folderId);
    const files = await tx.fileAsset.findMany({
      where: { folderId: { in: folderIds }, deletedAt: null },
      select: { id: true, fileName: true, ...blockingInclude },
    });
    assertNoneBlocked(files, `"${folder.name}"`);
    const stamp = { deletedAt: new Date(), deletedById: actorId };
    await tx.fileFolder.updateMany({ where: { id: { in: folderIds } }, data: stamp });
    await tx.fileAsset.updateMany({ where: { id: { in: files.map((f) => f.id) } }, data: stamp });
    return { name: folder.name, files: files.length, folders: folderIds.length - 1 };
  });
  await recordAudit({
    ...auditEntity(owner),
    action: "trash_folder",
    actorId,
    field: "folder",
    oldValue: `${result.name} (${result.files} file${result.files === 1 ? "" : "s"}, ${result.folders} subfolder${result.folders === 1 ? "" : "s"})`,
  });
  return result;
}

export async function listTrash(owner: FolderOwner): Promise<TrashItem[]> {
  // One after the other: the tenant scope runs both on one connection.
  const folders = await db.fileFolder.findMany({
    where: ownerWhere(owner),
    select: { id: true, parentId: true, name: true, deletedAt: true, deletedBy: { select: { name: true } } },
  });
  const files = await db.fileAsset.findMany({
    where: { ...ownerWhere(owner), correspondenceId: null, deletedAt: { not: null } },
    select: { id: true, folderId: true, fileName: true, mimeType: true, sizeBytes: true, deletedAt: true, deletedBy: { select: { name: true } } },
  });
  const byId = new Map(folders.map((f) => [f.id, f]));
  const pathOf = (id: string | null) => {
    const names: string[] = [];
    let cursor = id ? byId.get(id) : undefined;
    while (cursor && names.length < 25) {
      names.unshift(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return ["Files", ...names].join(" / ");
  };
  const isLive = (id: string | null) => id === null || !byId.get(id)?.deletedAt;

  const items: TrashItem[] = [];
  for (const f of folders) {
    if (!f.deletedAt || !isLive(f.parentId)) continue;
    // Everything that went to the Trash with it (same stamp).
    const stamp = f.deletedAt.getTime();
    const inside = new Set(subtree(folders.filter((x) => x.deletedAt?.getTime() === stamp), f.id));
    const contents = files.filter((x) => x.folderId && inside.has(x.folderId) && x.deletedAt!.getTime() === stamp);
    items.push({
      kind: "folder",
      id: f.id,
      name: f.name,
      deletedAt: f.deletedAt,
      deletedBy: f.deletedBy?.name ?? null,
      from: pathOf(f.parentId),
      sizeBytes: contents.reduce((n, x) => n + x.sizeBytes, 0),
      fileCount: contents.length,
      folderCount: inside.size - 1,
    });
  }
  for (const f of files) {
    if (!isLive(f.folderId)) continue;
    items.push({
      kind: "file",
      id: f.id,
      name: f.fileName,
      deletedAt: f.deletedAt!,
      deletedBy: f.deletedBy?.name ?? null,
      from: pathOf(f.folderId),
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
    });
  }
  return items.sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

/** Puts a trashed file or folder back where it was (or the top level, if that's gone). */
export async function restoreFromTrash(owner: FolderOwner, item: { kind: "file" | "folder"; id: string }, actorId: string) {
  const restored = await db.$transaction(async (tx) => {
    await lockOwner(tx, owner);
    if (item.kind === "file") {
      const file = await tx.fileAsset.findFirst({
        where: { id: item.id, ...ownerWhere(owner), correspondenceId: null, deletedAt: { not: null } },
        select: { fileName: true, folder: { select: { deletedAt: true } } },
      });
      if (!file) throw new UserFacingError("That's no longer in the Trash — refresh and try again");
      const folderGone = !!file.folder?.deletedAt;
      await tx.fileAsset.update({
        where: { id: item.id },
        data: { deletedAt: null, deletedById: null, ...(folderGone && { folderId: null }) },
      });
      return file.fileName;
    }

    const folder = await trashedFolder(tx, owner, item.id);
    const parent = folder.parentId ? await tx.fileFolder.findUnique({ where: { id: folder.parentId }, select: { deletedAt: true } }) : null;
    const parentId = parent && !parent.deletedAt ? folder.parentId : null;
    // A live folder may have taken its name while it was away.
    const name = await freeName(tx, owner, parentId, folder.name, folder.id);
    const stamp = folder.deletedAt;
    const sameStamp = await tx.fileFolder.findMany({ where: { ...ownerWhere(owner), deletedAt: stamp }, select: { id: true, parentId: true } });
    const folderIds = subtree(sameStamp, folder.id);
    await tx.fileFolder.update({ where: { id: folder.id }, data: { parentId, name } });
    await tx.fileFolder.updateMany({ where: { id: { in: folderIds } }, data: { deletedAt: null, deletedById: null } });
    await tx.fileAsset.updateMany({ where: { folderId: { in: folderIds }, deletedAt: stamp }, data: { deletedAt: null, deletedById: null } });
    return name;
  });
  await recordAudit({ ...auditEntity(owner), action: "restore_from_trash", actorId, field: item.kind, newValue: restored });
}

/** Deletes trashed rows for good: the folders in `folderIds` (whole subtrees) and the files in `fileIds`. */
async function purge(tx: TenantTx, folderIds: string[], fileIds: string[]) {
  const files = await tx.fileAsset.findMany({
    where: { OR: [{ id: { in: fileIds } }, { folderId: { in: folderIds } }], deletedAt: { not: null } },
    select: { id: true, storageKey: true },
  });
  await tx.fileAsset.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
  if (folderIds.length > 0) {
    // Anything still pointing at these folders (shouldn't be any: a trashed
    // folder holds only trashed things) goes to the top level first, so the
    // parent link doesn't block the delete.
    await tx.fileFolder.updateMany({ where: { parentId: { in: folderIds }, id: { notIn: folderIds } }, data: { parentId: null } });
    await tx.fileAsset.updateMany({ where: { folderId: { in: folderIds } }, data: { folderId: null } });
    await tx.fileFolder.deleteMany({ where: { id: { in: folderIds } } });
  }
  return files.map((f) => f.storageKey);
}

async function removeStored(keys: string[]) {
  for (let i = 0; i < keys.length; i += 20) {
    await Promise.all(keys.slice(i, i + 20).map((k) => deleteStoredFileAllVersions(k).catch(() => {})));
  }
}

/** Deletes one Trash item for good. */
export async function deleteForever(owner: FolderOwner, item: { kind: "file" | "folder"; id: string }, actorId: string) {
  const { keys, name } = await db.$transaction(async (tx) => {
    await lockOwner(tx, owner);
    if (item.kind === "file") {
      const file = await tx.fileAsset.findFirst({
        where: { id: item.id, ...ownerWhere(owner), correspondenceId: null, deletedAt: { not: null } },
        select: { fileName: true },
      });
      if (!file) throw new UserFacingError("That's no longer in the Trash — refresh and try again");
      return { keys: await purge(tx, [], [item.id]), name: file.fileName };
    }
    const folder = await trashedFolder(tx, owner, item.id);
    const all = await tx.fileFolder.findMany({ where: ownerWhere(owner), select: { id: true, parentId: true } });
    return { keys: await purge(tx, subtree(all, folder.id), []), name: folder.name };
  });
  await removeStored(keys);
  await recordAudit({ ...auditEntity(owner), action: "delete_forever", actorId, field: item.kind, oldValue: name });
}

/** Deletes everything in this owner's Trash for good. */
export async function emptyTrash(owner: FolderOwner, actorId: string) {
  const { keys, count } = await db.$transaction(
    async (tx) => {
      await lockOwner(tx, owner);
      const folders = await tx.fileFolder.findMany({ where: { ...ownerWhere(owner), deletedAt: { not: null } }, select: { id: true } });
      const files = await tx.fileAsset.findMany({
        where: { ...ownerWhere(owner), correspondenceId: null, deletedAt: { not: null } },
        select: { id: true },
      });
      const keys = await purge(
        tx,
        folders.map((f) => f.id),
        files.map((f) => f.id)
      );
      return { keys, count: keys.length + folders.length };
    },
    { timeout: 30_000 }
  );
  await removeStored(keys);
  if (count > 0) await recordAudit({ ...auditEntity(owner), action: "empty_trash", actorId, field: "file", oldValue: `${keys.length} file${keys.length === 1 ? "" : "s"}` });
  return count;
}

/**
 * The daily cleanup (instrumentation.ts, once per workspace): deletes for
 * good whatever has been in any Trash for more than TRASH_DAYS. Everything
 * inside a trashed folder was trashed at or before it, so it's expired too.
 */
export async function purgeExpiredTrash(now = new Date()) {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * 24 * 60 * 60 * 1000);
  const { keys, folders } = await db.$transaction(
    async (tx) => {
      const folders = await tx.fileFolder.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true } });
      const files = await tx.fileAsset.findMany({ where: { deletedAt: { lt: cutoff } }, select: { id: true } });
      const keys = await purge(
        tx,
        folders.map((f) => f.id),
        files.map((f) => f.id)
      );
      return { keys, folders: folders.length };
    },
    { timeout: 60_000 }
  );
  await removeStored(keys);
  return { files: keys.length, folders, cutoff };
}
