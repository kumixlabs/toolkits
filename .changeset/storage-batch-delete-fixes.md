---
"@kumix/storage": patch
---

Fix S3 and Cloudinary delete paths reporting success for objects that were not deleted.

- S3 `batchDelete` now chunks keys into 1000-key requests (S3's per-request limit) and reuses the same helper as `deleteFolder`/`renameFolder`, which now fail with a per-key error summary instead of ignoring `Errors`.
- Cloudinary `batchDelete` groups keys by resource type, passes `resource_type`, keeps the extension for `raw` files, and no longer counts `not_found` as deleted.
- Cloudinary `delete` keeps the extension for `raw` files, avoids double-prefixing the configured folder, and fails when `destroy` reports `not found`.
- Cloudinary `upload` treats a plain string as file content (wrapped as a data URI); `data:` and `http(s)://` strings still pass through.
- `getPublicUrl` returns the `<bucket>.<region>.digitaloceanspaces.com` host for the `digitalocean` provider.
