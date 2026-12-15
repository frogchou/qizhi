# Today / Recent

[中文](README.md) | [English](README_EN.md) | [Feature modules](../README_EN.md)

This module turns local file activity into an actionable workspace: query Today or the previous five days, group by directory, search/filter, select in batches, run JEV value assessment, generate work summaries, upload to RAGFlow, and hand materials to a Codex project.

On Windows, Today and Recent query the first local page while the NTFS index syncs. When the cache is empty and sync takes longer than 800 ms, an optional preview can show up to 200 available records. An initial index build may have no published records yet. Selections and expanded folders keep their current view until released. The root list and folder lists both support loading more entries.

On Windows a rebuild keeps activity for files that survive on the same volume. One file can appear in both views with different timestamps. The desktop checks old observations against the current scan rules and NTFS file IDs. It can preview up to 64 verified records before asking the service to sync. This check only reads metadata.

Recent covers the previous five local calendar days, excluding today. Each file shows its last change in that interval. Folders show the latest matching file change. Hover over the time to see the full local timestamp.

- `useWorkspaceIndex.ts` shares active syncs across mounts and ignores stale callbacks.
- `TodayPage.tsx`: page state, queries, selection, and cross-feature actions.
- `WorkspaceTreeTable.tsx`: compact directory/file tree table and context menus.
- `SummaryResultDialog.tsx`: streamed Markdown summaries, copy, save, and upload.
- `today.test.tsx`: regression coverage for filtering, grouping, batch selection, summaries, and handoffs.

Selections depend on the backend `queryId` snapshot. Once a handoff or summary dialog opens, it must use the frozen selection so a list refresh cannot change the chosen materials.

Image discovery is opt-in under Settings → Scan & Privacy → Image Search. The Images filter supports JPG/JPEG, PNG, WebP, TIF/TIFF, and GIF, with a visible Upload action plus the existing context-menu upload. Images are excluded from JEV assessment and work summaries. The destination RAGFlow dataset remains responsible for choosing OCR or a vision-model parser after upload.
