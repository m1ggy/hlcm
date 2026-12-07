import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The file Trash (src/lib/file-trash.ts): trashing files and whole folders,
// restoring exactly what went together, deleting for good, the 30-day purge.

vi.mock("@/lib/storage", () => ({ deleteStoredFileAllVersions: vi.fn(async () => {}) }));

import { systemPrisma as prisma } from "@/lib/prisma";
import { runAsTenant, tenantDb } from "@/lib/db";
import { forgetOrg } from "@/lib/tenant";
import { createFolder, listFolders, moveFiles, type FolderOwner } from "@/lib/file-folders";
import { deleteForever, emptyTrash, listTrash, purgeExpiredTrash, restoreFromTrash, trashFiles, trashFolder } from "@/lib/file-trash";
import { deleteStoredFileAllVersions } from "@/lib/storage";

const ORG = { id: "org_trash", slug: "trash-co", name: "Trash Co" };
const inOrg = <T,>(fn: () => Promise<T>) => runAsTenant(ORG, fn);

let actor = "";
let client: FolderOwner;
let t: ReturnType<typeof tenantDb>;

async function addFile(name: string, folderId: string | null = null) {
  return (
    await t.fileAsset.create({
      data: { clientId: client.id, folderId, fileName: name, storageKey: `org/test/${name}`, mimeType: "application/pdf", sizeBytes: 10, uploadedById: actor },
    })
  ).id;
}
const live = () => t.fileAsset.findMany({ where: { clientId: client.id, deletedAt: null }, select: { fileName: true }, orderBy: { fileName: "asc" } });
const names = async () => (await live()).map((f) => f.fileName);

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { id: ORG.id } });
  await prisma.organization.create({ data: { ...ORG, timezone: "UTC" } });
  forgetOrg(ORG.slug);
  t = tenantDb(ORG.id);
  actor = (await t.user.create({ data: { name: "Tia Trash", email: "tia@trash.test", passwordHash: "x", role: "MANAGER" } })).id;
  client = { kind: "client", id: (await t.client.create({ data: { name: "Sunrise Care", createdById: actor } })).id };
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("files", () => {
  it("trashes files in bulk and restores them", async () => {
    await inOrg(async () => {
      const a = await addFile("a.pdf");
      const b = await addFile("b.pdf");
      expect(await trashFiles(client, [a, b], actor)).toBe(2);
      expect(await names()).not.toContain("a.pdf");
      const trash = await listTrash(client);
      expect(trash.map((i) => [i.kind, i.name, i.from, i.deletedBy])).toEqual(
        expect.arrayContaining([
          ["file", "a.pdf", "Files", "Tia Trash"],
          ["file", "b.pdf", "Files", "Tia Trash"],
        ])
      );
      await restoreFromTrash(client, { kind: "file", id: a }, actor);
      expect(await names()).toEqual(expect.arrayContaining(["a.pdf"]));
      expect(await names()).not.toContain("b.pdf");
      // A trashed file can't be trashed again or moved.
      await expect(trashFiles(client, [b], actor)).rejects.toThrow(/gone/);
      await expect(moveFiles(client, [b], null, actor)).rejects.toThrow(/gone/);
    });
  });

  it("won't trash a signed file", async () => {
    await inOrg(async () => {
      const signed = await addFile("signed.pdf");
      await t.signatureEvent.create({
        data: { fileAssetId: signed, signedById: actor, pageNumber: 1, xRatio: 0, yRatio: 0, widthRatio: 0.1, heightRatio: 0.1 },
      });
      await expect(trashFiles(client, [signed], actor)).rejects.toThrow(/signature records/);
      // Nor the folder it's in.
      const folder = await createFolder(client, null, "Signed stuff", actor);
      await moveFiles(client, [signed], folder.id, actor);
      await expect(trashFolder(client, folder.id, actor)).rejects.toThrow(/signature records/);
    });
  });
});

describe("folders", () => {
  it("trashes a folder with everything in it and restores exactly what went with it", async () => {
    await inOrg(async () => {
      const top = await createFolder(client, null, "Licenses", actor);
      const sub = await createFolder(client, top.id, "2026", actor);
      const inTop = await addFile("license.pdf", top.id);
      await addFile("renewal.pdf", sub.id);
      const earlier = await addFile("old.pdf", top.id);
      await trashFiles(client, [earlier], actor); // trashed on its own first

      const result = await trashFolder(client, top.id, actor);
      expect(result).toMatchObject({ files: 2, folders: 1 });
      expect((await listFolders(client)).map((f) => f.name)).not.toContain("Licenses");
      expect(await names()).not.toContain("license.pdf");

      // Only the folder is listed (its contents are inside it), not old.pdf either.
      const trash = await listTrash(client);
      const folderItem = trash.find((i) => i.id === top.id)!;
      expect(folderItem).toMatchObject({ kind: "folder", fileCount: 2, folderCount: 1, sizeBytes: 20 });
      expect(trash.some((i) => i.id === inTop || i.id === earlier || i.id === sub.id)).toBe(false);

      // Nothing can go into a trashed folder.
      await expect(createFolder(client, top.id, "x", actor)).rejects.toThrow(/no longer exists/);

      // A new live folder took the name meanwhile: the restored one becomes "Licenses (2)".
      await createFolder(client, null, "Licenses", actor);
      await restoreFromTrash(client, { kind: "folder", id: top.id }, actor);
      const folders = await listFolders(client);
      expect(folders.map((f) => f.name)).toEqual(expect.arrayContaining(["Licenses", "Licenses (2)", "2026"]));
      expect(await names()).toEqual(expect.arrayContaining(["license.pdf", "renewal.pdf"]));
      // old.pdf was trashed separately: still in the Trash, now listed on its own.
      expect(await names()).not.toContain("old.pdf");
      expect((await listTrash(client)).find((i) => i.id === earlier)).toMatchObject({ from: "Files / Licenses (2)" });
    });
  });

  it("deletes a folder for good, and empties the Trash", async () => {
    await inOrg(async () => {
      vi.mocked(deleteStoredFileAllVersions).mockClear();
      const f = await createFolder(client, null, "Scratch", actor);
      const sub = await createFolder(client, f.id, "Deep", actor);
      await addFile("scratch1.pdf", f.id);
      await addFile("scratch2.pdf", sub.id);
      await trashFolder(client, f.id, actor);
      await deleteForever(client, { kind: "folder", id: f.id }, actor);
      expect(await t.fileFolder.count({ where: { id: { in: [f.id, sub.id] } } })).toBe(0);
      expect(await t.fileAsset.count({ where: { fileName: { in: ["scratch1.pdf", "scratch2.pdf"] } } })).toBe(0);
      expect(deleteStoredFileAllVersions).toHaveBeenCalledTimes(2);

      await emptyTrash(client, actor);
      expect(await listTrash(client)).toEqual([]);
      expect(await t.fileAsset.count({ where: { clientId: client.id, deletedAt: { not: null } } })).toBe(0);
    });
  });
});

describe("the 30-day purge", () => {
  it("deletes only what's been in the Trash longer than 30 days", async () => {
    await inOrg(async () => {
      const oldFolder = await createFolder(client, null, "Ancient", actor);
      await addFile("ancient.pdf", oldFolder.id);
      const recent = await addFile("recent.pdf");
      await trashFolder(client, oldFolder.id, actor);
      await trashFiles(client, [recent], actor);
      const longAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      await t.fileFolder.update({ where: { id: oldFolder.id }, data: { deletedAt: longAgo } });
      await t.fileAsset.updateMany({ where: { fileName: "ancient.pdf" }, data: { deletedAt: longAgo } });

      const result = await purgeExpiredTrash();
      expect(result).toMatchObject({ files: 1, folders: 1 });
      expect((await listTrash(client)).map((i) => i.name)).toEqual(["recent.pdf"]);
    });
  });
});
