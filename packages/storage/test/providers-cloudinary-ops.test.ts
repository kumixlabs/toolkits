import { v2 as cloudinary } from "cloudinary";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CloudinaryProvider } from "../src/providers/cloudinary";
import type { CloudinaryConfig } from "../src/types";

const config: CloudinaryConfig = {
  provider: "cloudinary",
  cloudName: "cloud",
  apiKey: "key",
  apiSecret: "secret",
  secure: true,
  folder: "uploads",
};

const configNoFolder: CloudinaryConfig = {
  provider: "cloudinary",
  cloudName: "cloud",
  apiKey: "key",
  apiSecret: "secret",
};

describe("CloudinaryProvider delete/list/folder branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (cloudinary.api as any).resource = vi.fn();
    (cloudinary.api as any).resources = vi.fn();
    (cloudinary.api as any).delete_resources_by_prefix = vi.fn().mockResolvedValue({});
    (cloudinary.api as any).delete_resources = vi.fn();
    (cloudinary.api as any).delete_folder = vi.fn().mockResolvedValue({});
    (cloudinary.api as any).root_folders = vi.fn();
    (cloudinary.uploader as any).destroy = vi.fn().mockResolvedValue({ result: "ok" });
  });

  it.each([
    ["uploads/folder/photo.jpg", "uploads/folder/photo", "image"],
    ["clip.v2", "uploads/clip.v2", "video"],
    ["file.bin", "uploads/file.bin", "raw"],
  ])("deletes only the unique match for %s", async (key, id, type) => {
    assets(type + ":" + id);
    expect(await new CloudinaryProvider(config).delete({ key })).toEqual({ success: true });
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith(id, { resource_type: type, invalidate: true });
  });

  it.each([[], ["image:file", "video:file"]])("does not destroy missing or ambiguous keys", async (...entries) => {
    assets(...entries);
    expect((await new CloudinaryProvider(configNoFolder).delete({ key: "file" })).success).toBe(false);
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it("does not destroy after a partial lookup fails", async () => {
    vi.mocked(cloudinary.api.resource).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("lookup failed"));
    expect((await new CloudinaryProvider(configNoFolder).delete({ key: "file" })).error).toBe("lookup failed");
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it("reports unsuccessful destroy", async () => {
    assets("raw:file");
    vi.mocked(cloudinary.uploader.destroy).mockResolvedValueOnce({ result: "not found" });
    expect((await new CloudinaryProvider(configNoFolder).delete({ key: "file" })).success).toBe(false);
  });

  function assets(...entries: string[]) {
    (cloudinary.api.resource as any).mockImplementation(async (id: string, opts: { resource_type: string }) => { if (!entries.includes(`${opts.resource_type}:${id}`)) throw { http_code: 404 }; return {}; });
  }

  it("refuses ambiguous delete and preserves raw extensions in exists", async () => { assets("image:uploads/photo.v2", "raw:uploads/photo.v2", "raw:uploads/document.pdf"); const provider = new CloudinaryProvider(config); expect(await provider.exists("uploads/document.pdf")).toEqual({ exists: true }); expect((await provider.batchDelete({ keys: ["photo.v2"] })).success).toBe(false); expect(cloudinary.api.delete_resources).not.toHaveBeenCalled(); });

  it.each([
    ["photo.v2.jpg", "image/jpeg", "photo.v2", "image"],
    ["photo.jpg", "image/jpeg", "photo", "image"],
    ["clip.mp4", "video/mp4", "clip", "video"],
    ["doc.txt", "text/plain", "doc.txt", "raw"],
  ])("batch deletes the upload result for %s", async (key, contentType, id, type) => {
    const provider = new CloudinaryProvider(configNoFolder);
    vi.mocked(cloudinary.uploader.upload).mockResolvedValueOnce({ public_id: id } as any);
    assets(`${type}:${id}`);
    vi.mocked(cloudinary.api.delete_resources).mockResolvedValueOnce({ deleted: { [id]: "deleted" } });
    const uploaded = await provider.upload({ key, contentType, file: Buffer.from("test") });
    expect(uploaded.key).toBe(id);
    const result = await provider.batchDelete({ keys: [uploaded.key!] });
    expect(result.success).toBe(true);
    expect(cloudinary.api.delete_resources).toHaveBeenCalledWith([id], { resource_type: type });
  });

  it("batchDelete groups keys by resource type and reports not_found", async () => {
    assets("image:uploads/a", "image:uploads/b", "video:uploads/clip", "raw:uploads/doc.txt");
    const deleteResources = cloudinary.api.delete_resources as any;
    deleteResources
      .mockResolvedValueOnce({ deleted: { "uploads/a": "deleted", "uploads/b": "not_found" } })
      .mockResolvedValueOnce({ deleted: { "uploads/clip": "deleted" } })
      .mockResolvedValueOnce({ "uploads/doc.txt": "deleted" }); // flat (legacy) shape
    const provider = new CloudinaryProvider(config);
    const res = await provider.batchDelete({ keys: ["a.jpg", "b.jpg", "clip.mp4", "doc.txt"] });

    expect(deleteResources.mock.calls).toEqual([
      [["uploads/a", "uploads/b"], { resource_type: "image" }],
      [["uploads/clip"], { resource_type: "video" }],
      [["uploads/doc.txt"], { resource_type: "raw" }],
    ]);
    expect(res).toEqual({
      success: false,
      deleted: ["a.jpg", "clip.mp4", "doc.txt"],
      errors: [{ key: "b.jpg", error: "Delete failed: not_found" }],
    });
  });

  it("list paginates one resource type per call with encoded token", async () => {
    // New behavior: only ONE resource type is queried per page call, and the
    // owning type is encoded into the continuation token so the next call
    // resumes the correct type (the old parallel-3-types approach fed a video
    // cursor to the images call, producing wrong results).
    (cloudinary.api.resources as any)
      .mockResolvedValueOnce({
        resources: [
          {
            public_id: "img1",
            bytes: 10,
            created_at: "2024-01-01",
            etag: "e1",
            format: "png",
            resource_type: "image",
          },
        ],
        next_cursor: "cursor-img",
      })
      .mockResolvedValueOnce({ resources: [{ public_id: "vid1" }], next_cursor: undefined })
      .mockResolvedValueOnce({ resources: [], next_cursor: undefined });
    const provider = new CloudinaryProvider(config);
    // continuationToken "c" has no `type:` prefix → defaults to image, fresh.
    const res = await provider.list({ prefix: "folder/", maxKeys: 10, continuationToken: "c" });
    expect(res.success).toBe(true);
    expect(res.files!.length).toBe(1);
    expect(res.isTruncated).toBe(true);
    // Token now encodes the owning resource type.
    expect(res.nextContinuationToken).toBe("image:cursor-img");
  });

  it("list uses defaults and handles empty resources", async () => {
    (cloudinary.api.resources as any).mockResolvedValue({ resources: [], next_cursor: undefined });
    const provider = new CloudinaryProvider(config);
    const res = await provider.list();
    expect(res.success).toBe(true);
    expect(res.files).toEqual([]);
    expect(res.isTruncated).toBe(false);
  });

  it("list handles per-type rejection via catch fallback", async () => {
    (cloudinary.api.resources as any).mockRejectedValue(new Error("api down"));
    const provider = new CloudinaryProvider(config);
    const res = await provider.list({ prefix: "x" });
    expect(res.success).toBe(true);
    expect(res.files).toEqual([]);
  });

  it("deleteFolder recursive deletes resources first", async () => {
    const provider = new CloudinaryProvider(config);
    const res = await provider.deleteFolder({ path: "folder/", recursive: true });
    expect(res.success).toBe(true);
    // `config.folder` ("uploads") is prepended so this matches the prefix used
    // by upload/delete/exists. The trailing slash is preserved for the prefix
    // delete so we only match `uploads/folder/*` and never a sibling like
    // `uploads/folderXYZ/*`.
    expect(cloudinary.api.delete_resources_by_prefix).toHaveBeenCalledWith("uploads/folder/");
  });

  it("deleteFolder non-recursive just deletes folder", async () => {
    const provider = new CloudinaryProvider(config);
    const res = await provider.deleteFolder({ path: "folder" });
    expect(res.success).toBe(true);
    expect(cloudinary.api.delete_resources_by_prefix).not.toHaveBeenCalled();
  });

  it("deleteFolder returns error when api throws", async () => {
    (cloudinary.api.delete_folder as any).mockRejectedValueOnce(new Error("del boom"));
    const provider = new CloudinaryProvider(config);
    const res = await provider.deleteFolder({ path: "folder" });
    expect(res.success).toBe(false);
    expect(res.error).toBe("del boom");
  });

  it("listFolders returns mapped folders", async () => {
    (cloudinary.api.root_folders as any).mockResolvedValueOnce({
      folders: [
        { name: "a", path: "a" },
        { name: "b", path: "b" },
      ],
    });
    const provider = new CloudinaryProvider(config);
    const res = await provider.listFolders();
    expect(res.success).toBe(true);
    expect(res.folders!.length).toBe(2);
  });

  it("listFolders handles missing folders array", async () => {
    (cloudinary.api.root_folders as any).mockResolvedValueOnce({});
    const provider = new CloudinaryProvider(config);
    const res = await provider.listFolders();
    expect(res.success).toBe(true);
    expect(res.folders).toEqual([]);
  });

  it("listFolders returns error when api throws", async () => {
    (cloudinary.api.root_folders as any).mockRejectedValueOnce(new Error("lf boom"));
    const provider = new CloudinaryProvider(config);
    const res = await provider.listFolders();
    expect(res.success).toBe(false);
    expect(res.error).toBe("lf boom");
  });
});
