/**
 * S3 folder operations implementation
 * Provides comprehensive folder management operations for S3-compatible storage providers
 */

import type { _Object, S3Client } from "@aws-sdk/client-s3";

import { getMimeType } from "../helpers";
import type {
  CopyFolderOptions,
  CopyFolderResult,
  CreateFolderOptions,
  CreateFolderResult,
  DeleteFolderOptions,
  DeleteFolderResult,
  FileInfo,
  FolderExistsResult,
  FolderInfo,
  ListFoldersOptions,
  ListFoldersResult,
  RenameFolderOptions,
  RenameFolderResult,
  S3Config,
} from "../types";
import { deleteObjectsBatched } from "./file-operations";
import { loadS3Sdk } from "./s3-sdk";

/**
 * List ALL objects under a prefix, following pagination (handles >1000 keys)
 */
async function listAllObjects(
  client: S3Client,
  bucket: string,
  prefix: string,
): Promise<_Object[]> {
  const { ListObjectsV2Command } = await loadS3Sdk();
  const objects: _Object[] = [];
  let continuationToken: string | undefined;
  do {
    const command = new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    });
    const result = await client.send(command);
    if (result.Contents) {
      objects.push(...result.Contents);
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

/**
 * S3 folder operations implementation
 * Handles all folder-related operations for S3-compatible storage providers
 * @internal
 */
export class FolderOperations {
  constructor(
    private client: S3Client,
    private config: S3Config,
  ) {}

  async createFolder(options: CreateFolderOptions): Promise<CreateFolderResult> {
    try {
      const { PutObjectCommand } = await loadS3Sdk();
      // Ensure path ends with /
      const folderPath = options.path.endsWith("/") ? options.path : `${options.path}/`;

      // Create a placeholder object to represent the folder
      const command = new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: folderPath,
        Body: "",
        ContentType: "application/x-directory",
      });

      await this.client.send(command);

      return {
        success: true,
        path: folderPath,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Create folder failed",
      };
    }
  }

  async deleteFolder(options: DeleteFolderOptions): Promise<DeleteFolderResult> {
    try {
      const { DeleteObjectsCommand } = await loadS3Sdk();
      // Ensure path ends with /
      const folderPath = options.path.endsWith("/") ? options.path : `${options.path}/`;

      if (options.recursive) {
        // List all objects with the folder prefix (handles >1000 keys)
        const allObjects = await listAllObjects(this.client, this.config.bucket, folderPath);

        if (allObjects.length === 0) {
          return {
            success: true,
            deletedFiles: [],
          };
        }

        // Delete all objects in batches of 1000
        const keys = allObjects.map((obj) => obj.Key!).filter(Boolean);
        const { deleted, errors } = await deleteObjectsBatched(
          this.client,
          this.config.bucket,
          keys,
        );

        // S3 deletes the rest anyway and lists the failures in `Errors`; don't
        // report success while objects are still in the bucket.
        return errors.length > 0
          ? {
              success: false,
              deletedFiles: deleted,
              error: `Failed to delete ${errors.length} of ${keys.length} objects (${errors[0].key}: ${errors[0].error})`,
            }
          : { success: true, deletedFiles: deleted };
      } else {
        // Just delete the folder placeholder
        const deleteCommand = new DeleteObjectsCommand({
          Bucket: this.config.bucket,
          Delete: {
            Objects: [{ Key: folderPath }],
            Quiet: false,
          },
        });

        await this.client.send(deleteCommand);

        return {
          success: true,
          deletedFiles: [folderPath],
        };
      }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Delete folder failed",
      };
    }
  }

  async listFolders(options: ListFoldersOptions = {}): Promise<ListFoldersResult> {
    try {
      const { ListObjectsV2Command } = await loadS3Sdk();
      const command = new ListObjectsV2Command({
        Bucket: this.config.bucket,
        Prefix: options.prefix,
        Delimiter: options.delimiter || "/",
        MaxKeys: options.maxKeys,
        ContinuationToken: options.continuationToken,
      });

      const result = await this.client.send(command);

      // Parse folders from common prefixes
      const folders: FolderInfo[] =
        result.CommonPrefixes?.map((cp) => {
          const path = cp.Prefix!;
          const name = path.split("/").filter(Boolean).pop() || "";

          return {
            name,
            path,
          };
        }) || [];

      // Parse files from contents
      const files: FileInfo[] =
        result.Contents?.map((obj) => ({
          key: obj.Key!,
          size: obj.Size || 0,
          lastModified: obj.LastModified || new Date(),
          etag: obj.ETag?.replace(/"/g, "") || "",
          contentType: getMimeType(obj.Key!),
        })) || [];

      return {
        success: true,
        folders,
        files,
        isTruncated: result.IsTruncated,
        nextContinuationToken: result.NextContinuationToken,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "List folders failed",
      };
    }
  }

  async folderExists(path: string): Promise<FolderExistsResult> {
    try {
      const { ListObjectsV2Command } = await loadS3Sdk();
      // Ensure path ends with /
      const folderPath = path.endsWith("/") ? path : `${path}/`;

      const command = new ListObjectsV2Command({
        Bucket: this.config.bucket,
        Prefix: folderPath,
        MaxKeys: 1,
      });

      const result = await this.client.send(command);

      const exists =
        (result.Contents && result.Contents.length > 0) ||
        (result.CommonPrefixes && result.CommonPrefixes.length > 0);

      if (exists) {
        const name = folderPath.split("/").filter(Boolean).pop() || "";

        return {
          exists: true,
          folderInfo: {
            name,
            path: folderPath,
          },
        };
      }

      return { exists: false };
    } catch (error) {
      return {
        exists: false,
        error: error instanceof Error ? error.message : "Check folder existence failed",
      };
    }
  }

  async renameFolder(options: RenameFolderOptions): Promise<RenameFolderResult> {
    try {
      const { CopyObjectCommand } = await loadS3Sdk();
      // This is essentially a copy + delete operation for all files in the folder
      const oldPath = options.oldPath.endsWith("/") ? options.oldPath : `${options.oldPath}/`;
      const newPath = options.newPath.endsWith("/") ? options.newPath : `${options.newPath}/`;

      // List all objects in the old folder (handles >1000 keys)
      const allObjects = await listAllObjects(this.client, this.config.bucket, oldPath);

      if (allObjects.length === 0) {
        return {
          success: true,
          movedFiles: [],
        };
      }

      const movedFiles: string[] = [];

      // Copy each file to new location
      for (const obj of allObjects) {
        const oldKey = obj.Key!;
        // Anchor the prefix substitution to the start of the key. `String.replace`
        // replaces the first occurrence *anywhere*, which over-replaces when the
        // path segment also appears mid-key.
        const newKey = newPath + oldKey.slice(oldPath.length);

        // Copy object using CopyObjectCommand
        const copyCommand = new CopyObjectCommand({
          Bucket: this.config.bucket,
          Key: newKey,
          // CopySource must be percent-encoded; keys with special chars break the
          // copy request otherwise.
          CopySource: `${this.config.bucket}/${oldKey.split("/").map(encodeURIComponent).join("/")}`,
        });

        await this.client.send(copyCommand);
        movedFiles.push(newKey);
      }

      // Delete old folder contents in batches
      const oldKeys = allObjects.map((obj) => obj.Key!).filter(Boolean);
      const { errors } = await deleteObjectsBatched(this.client, this.config.bucket, oldKeys);

      // Sources are now duplicated at the destination; surface the leftovers
      // instead of claiming a clean rename.
      return errors.length > 0
        ? {
            success: false,
            movedFiles,
            error: `Copied ${movedFiles.length} files but failed to delete ${errors.length} source object(s) (${errors[0].key}: ${errors[0].error})`,
          }
        : { success: true, movedFiles };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Rename folder failed",
      };
    }
  }

  async copyFolder(options: CopyFolderOptions): Promise<CopyFolderResult> {
    try {
      const { CopyObjectCommand } = await loadS3Sdk();
      // Default to recursive when unspecified, matching `S3Service.copyFolderPath`
      // (which defaults `recursive = true`). Previously an omitted `recursive`
      // silently dropped nested subfolders when calling `copyFolder` directly.
      const recursive = options.recursive ?? true;
      const sourcePath = options.sourcePath.endsWith("/")
        ? options.sourcePath
        : `${options.sourcePath}/`;
      const destPath = options.destinationPath.endsWith("/")
        ? options.destinationPath
        : `${options.destinationPath}/`;

      // List all objects in the source folder (handles >1000 keys).
      // Non-recursive filtering is applied per-object below (the list call is
      // identical either way — the previous ternary was dead code).
      const allObjects = await listAllObjects(this.client, this.config.bucket, sourcePath);

      if (allObjects.length === 0) {
        return {
          success: true,
          copiedFiles: [],
        };
      }

      const copiedFiles: string[] = [];

      // Copy each file to new location
      for (const obj of allObjects) {
        const sourceKey = obj.Key!;
        // When not recursive, skip nested objects (files in subfolders)
        if (!recursive) {
          const relativeKey = sourceKey.slice(sourcePath.length);
          if (relativeKey.includes("/")) continue;
        }
        // Anchor the prefix substitution to the start of the key.
        const destKey = destPath + sourceKey.slice(sourcePath.length);

        // Copy object using CopyObjectCommand
        const copyCommand = new CopyObjectCommand({
          Bucket: this.config.bucket,
          Key: destKey,
          // CopySource must be percent-encoded.
          CopySource: `${this.config.bucket}/${sourceKey.split("/").map(encodeURIComponent).join("/")}`,
        });

        await this.client.send(copyCommand);
        copiedFiles.push(destKey);
      }

      return {
        success: true,
        copiedFiles,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Copy folder failed",
      };
    }
  }
}
