-- Keep a stable file ID for actions, even when a file occurs in both views.
ALTER TABLE file_records ADD COLUMN previous_activity_utc_ms INTEGER;
CREATE INDEX idx_file_records_modified ON file_records(modified_at_utc_ms);
CREATE INDEX idx_file_records_previous ON file_records(previous_activity_utc_ms)
    WHERE previous_activity_utc_ms IS NOT NULL;

-- Snapshot enumeration has no time (Windows epoch). Only replayed or
-- otherwise dated, live files need the fallback range lookup.
CREATE INDEX idx_ntfs_live_modified ON ntfs_entries(modified_at_utc_ms)
    WHERE is_directory = 0 AND deleted_at_utc_ms IS NULL AND modified_at_utc_ms > 0;
CREATE INDEX idx_ntfs_activity_day ON ntfs_activity_events(day_start_utc_ms);
