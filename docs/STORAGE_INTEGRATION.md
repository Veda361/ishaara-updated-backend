# Supabase S3-Compatible Storage Integration

## Provider Abstraction (`src/providers/storage/`)

- `StorageProvider` interface supports: `uploadObject`, `downloadObject`, `deleteObject`, `objectExists`, `getObjectMetadata`, `createPresignedUploadUrl`, and `createPresignedDownloadUrl`.
- `S3CompatibleStorageProvider` uses `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` with `forcePathStyle: true` to support Supabase Storage's S3-compatible endpoint (`https://<project_ref>.supabase.co/storage/v1/s3`), MinIO, and AWS S3.
- `DisabledStorageProvider` rejects operations cleanly when `STORAGE_PROVIDER=disabled`.

## Configuration Variables

- `STORAGE_PROVIDER`: `disabled | s3 | minio | supabase`
- `STORAGE_BUCKET`: private bucket name (never public)
- `STORAGE_REGION`: S3 region (e.g., `ap-south-1`)
- `STORAGE_ENDPOINT`: S3 endpoint URL (required for `supabase` and `minio`)
- `STORAGE_ACCESS_KEY` & `STORAGE_SECRET_KEY`: S3 access credentials (server-side only)
- `STORAGE_SIGNED_URL_EXPIRES_IN`: short-lived presigned URL TTL in seconds (30–900, default `300`)
- `STORAGE_MAX_FILE_SIZE_BYTES`: max upload size in bytes (default 10 MiB)

## Security & Cleanup Controls

- **No Public URLs:** Buckets stay private; downloads require an authorized call to `GET /api/v1/documents/:storageObjectId/download-url` returning a short-lived signed URL.
- **Controlled Keys:** Keys are generated server-side as `private/{scope}/{ownerId}/{category}/{uuid}.{ext}`; client-supplied paths, `..`, `/`, `\`, and null bytes are rejected.
- **MIME & Extension Validation:** `validateUploadMetadata()` enforces allowlisted MIME-extension pairs (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`) and blocks PDFs for `PROFILE_PHOTO`.
- **Orphaned Upload Cleanup:** Every `presign-upload` request schedules a BullMQ `document-cleanup` job and a periodic hourly sweep deletes unlinked `PENDING_UPLOAD` objects older than 24 hours.
