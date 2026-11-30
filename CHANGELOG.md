# Changelog

## Unreleased

- Added browser-local project, dataset, and image persistence with IndexedDB.
- Added multi-image import, MIME/size validation, image dimension extraction, and WebP thumbnail generation.
- Added a persistent dataset manager with imported image previews and rejected-file feedback.
- Replaced sample workspace metrics and project cards with records from the local database.
- Added a read-only annotation viewport with on-demand original-image decoding, fit-to-view rendering, zoom, pan, and source-pixel coordinate readout.
- Split IndexedDB image previews and original blobs into separate stores, including a versioned migration from the previous schema.
