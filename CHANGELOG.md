# Changelog

## Unreleased

### Added
- Expand project insights with a per-dataset breakdown of image count, annotated-image count, annotation object count, and coverage percentage, alongside project-wide totals and class distribution.

### Changed
- Make the image-library bulk action bar contextual: keep it hidden with no selected thumbnails, reveal it with a subtle height/fade transition on selection, and remove it when the selection is cleared without an abrupt pop-in.

### Changed
- Group every project action icon, including edit, overview, duplicate, import/export, archive/restore, and delete, inside the secondary-actions area.
- Make project action hover/focus states colour-only, without background, border, movement, or layout changes.

### Fixed
- Replace the native project-deletion confirmation and project-overview popover with branded, accessible in-app modal dialogs.

### Added
- Add project duplication, complete portable project backup/restore, and project overview statistics for annotation coverage and class distribution.
- Add a dedicated local-first Projects workspace with project search, active/archived views, create/edit flows, task-type configuration, dataset/image summaries, archive/restore, and confirmed cascading deletion of project-owned local data.

### Changed
- Extend project metadata with optional computer-vision task type and archive timestamp fields while remaining compatible with existing IndexedDB project records.

### Added
- Add project duplication, complete portable project backup/restore, and project overview statistics for annotation coverage and class distribution.
- Add a dedicated local-first Projects workspace with project search, active/archived views, create/edit flows, task-type configuration, dataset/image summaries, archive/restore, and confirmed cascading deletion of project-owned local data.

### Changed
- Extend project metadata with optional computer-vision task type and archive timestamp fields while remaining compatible with existing IndexedDB project records.

