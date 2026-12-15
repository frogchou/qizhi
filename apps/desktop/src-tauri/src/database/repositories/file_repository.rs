use crate::{
    contracts::{FileRecord, FileRecordInput, LocalDayRange},
    database::{AppError, Database},
};
use rusqlite::OptionalExtension;
use std::collections::HashMap;

#[derive(Clone)]
pub struct FileRepository {
    database: Database,
}

pub(crate) type WorkspaceRecords = (Vec<FileRecord>, HashMap<i64, String>);

#[cfg(test)]
mod workspace_tests {
    use super::*;
    use crate::contracts::FileValueAssessmentInput;
    use std::path::Path;

    fn indexed(name: &str, identity: &str, modified: i64) -> FileRecordInput {
        FileRecordInput {
            canonical_path: format!(r"D:\work\{name}.md"),
            file_identity: identity.to_owned(),
            modified_at_utc_ms: modified,
            size_bytes: 10,
            source: "本机 NTFS 索引".to_owned(),
        }
    }

    #[test]
    fn cold_preview_only_fills_empty_days_and_final_sync_replaces_it() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let files = database.files();
        let range = LocalDayRange::new(10, 20);
        let before = indexed("old", "1", 12);
        let after = indexed("new", "2", 13);
        assert!(!files.has_cached_index(range).unwrap());
        assert_eq!(
            files
                .publish_index_preview(range, std::slice::from_ref(&before))
                .unwrap(),
            1
        );
        assert!(files.has_cached_index(range).unwrap());
        files
            .replace_indexed_for_local_day(range, std::slice::from_ref(&after))
            .unwrap();
        assert_eq!(files.publish_index_preview(range, &[before]).unwrap(), 0);
        let left = files.list_for_local_day(range).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].canonical_path, after.canonical_path);
    }

    #[test]
    fn preview_never_moves_other_days_retires_records_or_revives_deleted_files() {
        let files = Database::open(Path::new(":memory:")).unwrap().files();
        let past = LocalDayRange::new(10, 20);
        let today = LocalDayRange::new(20, 30);
        files.upsert(&indexed("共同文件", "1", 25)).unwrap();
        let original = files.list_for_local_day(today).unwrap();
        files.upsert(&indexed("已删除", "2", 15)).unwrap();
        let deleted_id = files.list_for_local_day(past).unwrap()[0].id;
        files.replace_indexed_for_local_day(past, &[]).unwrap();
        let mut legacy = indexed("旧扫描", "3", 14);
        legacy.source = "本机文件".to_owned();
        files.upsert(&legacy).unwrap();

        let conflicting = [indexed("共同文件", "1", 16), indexed("已删除", "2", 15)];
        assert_eq!(files.publish_index_preview(past, &conflicting).unwrap(), 0);
        assert!(!files.has_cached_index(past).unwrap());
        let additions = [
            indexed("共同文件", "1", 17),
            indexed("新增", "4", 10),
            indexed("新增", "4", 12),
            indexed("越界", "5", 20),
        ];
        assert_eq!(files.publish_index_preview(past, &additions).unwrap(), 1);
        assert_eq!(files.list_for_local_day(today).unwrap(), original);
        assert!(files.get_by_id(deleted_id).unwrap().is_none());
        let visible = files.list_for_local_day(past).unwrap();
        assert_eq!(visible.len(), 2);
        assert_eq!(visible[0].modified_at_utc_ms, 10);
        assert_eq!(visible[1].source, legacy.source);
    }

    #[test]
    fn todays_service_hit_keeps_a_retired_older_observation_for_the_same_identity() {
        let files = Database::open(Path::new(":memory:")).unwrap().files();
        let today = LocalDayRange::new(20, 30);
        let past = LocalDayRange::new(10, 20);
        files.upsert(&indexed("跨天", "1", 14)).unwrap();
        files.replace_indexed_for_local_day(past, &[]).unwrap();
        files
            .replace_indexed_for_local_day(today, &[indexed("跨天", "1", 25)])
            .unwrap();
        assert_eq!(
            files.list_for_local_day(past).unwrap()[0].modified_at_utc_ms,
            14
        );
        assert_eq!(
            files.list_for_local_day(today).unwrap()[0].modified_at_utc_ms,
            25
        );
    }

    #[test]
    fn refreshing_past_and_today_keeps_both_times_and_one_stable_file_id() {
        let files = Database::open(Path::new(":memory:")).unwrap().files();
        let today = LocalDayRange::new(20, 30);
        let past = LocalDayRange::new(10, 20);
        let same = |time| indexed("跨天", "1", time);
        files
            .replace_indexed_for_local_day(past, &[same(15)])
            .unwrap();
        let id = files.list_for_local_day(past).unwrap()[0].id;
        files
            .replace_indexed_for_local_day(today, &[same(21)])
            .unwrap();
        assert_eq!(files.list_for_local_day(past).unwrap().len(), 1);
        files
            .replace_indexed_for_local_day(past, &[same(16)])
            .unwrap();
        files
            .replace_indexed_for_local_day(today, &[same(25)])
            .unwrap();
        for (range, time) in [(today, 25), (past, 16)] {
            assert!(files.has_cached_index(range).unwrap());
            let rows = files.list_workspace_for_local_day(range).unwrap().0;
            assert_eq!(rows.len(), 1);
            assert_eq!((rows[0].id, rows[0].modified_at_utc_ms), (id, time));
            assert_eq!(files.list_for_local_day(range).unwrap(), rows);
        }
        assert_eq!(
            files
                .list_for_local_day(LocalDayRange::new(10, 30))
                .unwrap()
                .len(),
            1
        );
        files.replace_indexed_for_local_day(past, &[]).unwrap();
        assert!(files.list_for_local_day(past).unwrap().is_empty());
        assert_eq!(files.get_by_id(id).unwrap().unwrap().modified_at_utc_ms, 25);
    }

    #[test]
    fn refresh_keeps_selected_files_stable_and_retires_missing_identities() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        let files = db.files();
        let day = LocalDayRange::new(100, 200);
        let mut kept = indexed("保留", "a", 100);
        let removed = indexed("移除", "b", 101);
        let previous = indexed("替换", "c", 102);
        let other_day = indexed("昨天", "d", 99);
        files.upsert(&other_day).unwrap();
        files
            .replace_indexed_for_local_day(day, &[kept.clone(), removed, previous])
            .unwrap();
        let original = files.list_for_local_day(day).unwrap();
        kept.modified_at_utc_ms = 120;
        kept.size_bytes = 22;
        files
            .replace_indexed_for_local_day(day, &[indexed("替换", "new", 102), kept.clone()])
            .unwrap();

        let refreshed = files.get_by_id(original[0].id).unwrap().unwrap();
        assert_eq!(refreshed.file_identity, kept.file_identity);
        assert_eq!(refreshed.size_bytes, 22);
        assert_eq!(refreshed.modified_at_utc_ms, 120);
        assert!(files.get_by_id(original[1].id).unwrap().is_none());
        assert!(files.get_by_id(original[2].id).unwrap().is_none());
        assert_eq!(files.count().unwrap(), 3);
        files.replace_indexed_for_local_day(day, &[]).unwrap();
        files
            .replace_indexed_for_local_day(day, &[indexed("新文件", "newer", 103)])
            .unwrap();
        assert!(files.get_by_id(refreshed.id).unwrap().is_none());
        assert_eq!(files.count().unwrap(), 2);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn deleted_ntfs_file_id_cannot_be_reused_by_another_file() {
        let files = Database::open(Path::new(":memory:")).unwrap().files();
        let day = LocalDayRange::new(100, 200);
        files.upsert(&indexed("文件", "before", 101)).unwrap();
        let old = files.list_for_local_day(day).unwrap()[0].id;
        files.delete_by_id(old).unwrap();
        files.upsert(&indexed("文件", "after", 102)).unwrap();
        assert!(files.get_by_id(old).unwrap().is_none());
        assert_eq!(files.count().unwrap(), 1);
    }

    #[test]
    fn workspace_joins_only_current_assessments_within_the_requested_range() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        let files = db.files();
        let day = LocalDayRange::new(100, 200);
        let current = indexed("评估", "a", 100);
        let changed = indexed("已修改", "b", 199);
        let replaced = indexed("已替换", "c", 140);
        let hidden = indexed("已移除", "d", 160);
        files.upsert(&hidden).unwrap();
        files.upsert(&indexed("明天", "e", 200)).unwrap();
        files
            .replace_indexed_for_local_day(day, &[current.clone(), changed, replaced])
            .unwrap();
        for record in [
            current.clone(),
            indexed("已修改", "b", 198),
            indexed("已替换", "old", 140),
        ] {
            db.value_assessments()
                .save(&FileValueAssessmentInput {
                    canonical_path: record.canonical_path,
                    file_identity: record.file_identity,
                    modified_at_utc_ms: record.modified_at_utc_ms,
                    status: "valuable".to_owned(),
                    score: None,
                    confidence: None,
                    message: None,
                })
                .unwrap();
        }
        let (records, statuses) = files.list_workspace_for_local_day(day).unwrap();
        let id = files
            .get_by_identity(&current.canonical_path, "a")
            .unwrap()
            .unwrap()
            .id;
        assert_eq!(records.len(), 3);
        assert!(
            records
                .iter()
                .all(|r| r.modified_at_utc_ms < 200 && r.file_identity != "d")
        );
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[&id], "valuable");
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::{file_index::macos::MAC_INDEX_SOURCE, scan::file_filter::FileTypeFilter};

    #[test]
    fn macos_publication_keeps_identities_and_retires_only_covered_rows() {
        let database = Database::open(Path::new(":memory:")).expect("database");
        let files = database.files();
        let range = LocalDayRange::new(1000, 2000);
        let mut fixture = FileRecordInput {
            canonical_path: "/Work/报告.md".to_owned(),
            file_identity: "mac:volume:1".to_owned(),
            modified_at_utc_ms: 1000,
            size_bytes: 3,
            source: MAC_INDEX_SOURCE.to_owned(),
        };
        let first = files
            .publish_macos_index(
                range,
                &[fixture.clone()],
                &FileTypeFilter::default(),
                &["/Work"],
            )
            .unwrap();
        let untouched = FileRecordInput {
            canonical_path: "/WorkOld/旧记录.md".to_owned(),
            ..fixture.clone()
        };
        files.upsert(&untouched).unwrap();
        let legacy = FileRecordInput {
            canonical_path: "/Work/旧来源.md".to_owned(),
            source: "浏览历史".to_owned(),
            ..fixture.clone()
        };
        files.upsert(&legacy).unwrap();
        fixture.size_bytes = 12;
        let refreshed = files
            .publish_macos_index(
                range,
                &[fixture.clone()],
                &FileTypeFilter::default(),
                &["/Work"],
            )
            .unwrap();
        assert_eq!(refreshed[0].id, first[0].id);
        assert_eq!(refreshed[0].size_bytes, 12);
        files
            .publish_macos_index(range, &[], &FileTypeFilter::default(), &["/Work"])
            .unwrap();
        assert!(files.get_by_id(first[0].id).unwrap().is_none());
        fixture.file_identity = "mac:volume:2".to_owned();
        let replacement = files
            .publish_macos_index(range, &[fixture], &FileTypeFilter::default(), &["/Work"])
            .unwrap();
        assert_ne!(replacement[0].id, first[0].id);
        assert!(files.get_by_id(first[0].id).unwrap().is_none());
        assert_eq!(files.list_for_local_day(range).unwrap().len(), 3);
    }

    #[test]
    fn macos_business_id_is_not_reused_after_deletion_commits() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let files = database.files();
        let day = LocalDayRange::new(1, 100);
        let mut file = FileRecordInput {
            canonical_path: "/Work/替换.md".to_owned(),
            file_identity: "mac:volume:old".to_owned(),
            modified_at_utc_ms: 2,
            size_bytes: 7,
            source: MAC_INDEX_SOURCE.to_owned(),
        };
        let old_id = files
            .publish_macos_index(
                day,
                std::slice::from_ref(&file),
                &FileTypeFilter::default(),
                &["/Work"],
            )
            .unwrap()[0]
            .id;
        files
            .publish_macos_index(day, &[], &FileTypeFilter::default(), &["/Work"])
            .unwrap();
        file.file_identity = "mac:volume:new".to_owned();
        let new_id = files
            .publish_macos_index(day, &[file], &FileTypeFilter::default(), &["/Work"])
            .unwrap()[0]
            .id;
        assert_ne!(old_id, new_id);
        assert!(files.get_by_id(old_id).unwrap().is_none());
    }

    #[test]
    fn hiding_a_file_category_does_not_retire_its_existing_records() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let files = database.files();
        let day = LocalDayRange::new(1, 100);
        let image = FileRecordInput {
            canonical_path: "/Work/图片.png".to_owned(),
            file_identity: "mac:volume:img".to_owned(),
            modified_at_utc_ms: 2,
            size_bytes: 7,
            source: MAC_INDEX_SOURCE.to_owned(),
        };
        let image_filters =
            FileTypeFilter::new(vec![crate::scan::file_filter::FileCategory::Images]);
        let original = std::slice::from_ref(&image);
        let first = files
            .publish_macos_index(day, original, &image_filters, &["/Work"])
            .unwrap();
        assert!(
            files
                .publish_macos_index(day, original, &FileTypeFilter::default(), &["/Work"])
                .unwrap()
                .is_empty()
        );
        let enabled = files
            .publish_macos_index(day, original, &image_filters, &["/Work"])
            .unwrap();
        assert_eq!(enabled[0].id, first[0].id);
    }
}

impl FileRepository {
    pub(crate) fn new(database: Database) -> Self {
        Self { database }
    }

    pub fn upsert(&self, record: &FileRecordInput) -> Result<(), AppError> {
        self.database.with_connection(|connection| {
            connection.execute(
                "INSERT INTO file_records(canonical_path,file_identity,modified_at_utc_ms,size_bytes,source) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(canonical_path,file_identity) DO UPDATE SET modified_at_utc_ms=excluded.modified_at_utc_ms,size_bytes=excluded.size_bytes,source=excluded.source,present_in_index=1",
                (&record.canonical_path, &record.file_identity, record.modified_at_utc_ms, record.size_bytes, &record.source),
            )?;
            Ok(())
        })
    }

    #[cfg(any(windows, test))]
    fn has_index_on(
        connection: &rusqlite::Connection,
        day: LocalDayRange,
    ) -> rusqlite::Result<bool> {
        connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM file_records WHERE present_in_index=1
             AND ((modified_at_utc_ms>=?1 AND modified_at_utc_ms<?2)
               OR (previous_activity_utc_ms>=?1 AND previous_activity_utc_ms<?2))
             AND source='本机 NTFS 索引')",
            (day.start_utc_ms, day.next_start_utc_ms),
            |row| row.get(0),
        )
    }

    #[cfg(any(windows, test))]
    pub(crate) fn has_cached_index(&self, day: LocalDayRange) -> Result<bool, AppError> {
        self.database
            .with_connection(|connection| Self::has_index_on(connection, day))
    }

    #[cfg(any(windows, test))]
    pub(crate) fn publish_index_preview(
        &self,
        day: LocalDayRange,
        records: &[FileRecordInput],
    ) -> Result<usize, AppError> {
        self.database.with_transaction(|transaction| {
            // A concurrent full sync may have populated the day since the
            // initial cache check. Never overwrite it or move an observation
            // from another day if this sync subsequently fails.
            if Self::has_index_on(transaction, day)? {
                return Ok(0);
            }
            let mut insert = transaction.prepare_cached(
                "INSERT INTO file_records(canonical_path,file_identity,modified_at_utc_ms,size_bytes,source)
                 VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(canonical_path,file_identity) DO NOTHING",
            )?;
            let mut added = 0;
            let range = day.start_utc_ms..day.next_start_utc_ms;
            for record in records {
                if !range.contains(&record.modified_at_utc_ms) {
                    continue;
                }
                added += insert.execute((
                    &record.canonical_path,
                    &record.file_identity,
                    record.modified_at_utc_ms,
                    record.size_bytes,
                    &record.source,
                ))?;
            }
            Ok(added)
        })
    }

    // A cold upgrade may have thousands of retired observations. Publish
    // only a small, already verified batch without touching other windows,
    // a newer sync, or an identity that has changed in the meantime.
    #[cfg(windows)]
    pub(crate) fn publish_verified_preview(
        &self,
        day: LocalDayRange,
        records: &[FileRecordInput],
    ) -> Result<usize, AppError> {
        self.database.with_transaction(|transaction| {
            if Self::has_index_on(transaction, day)? {
                return Ok(0);
            }
            let mut activate = transaction.prepare_cached(
                "UPDATE file_records SET present_in_index=1, size_bytes=?1
                 WHERE canonical_path=?2 AND file_identity=?3 AND modified_at_utc_ms=?4
                   AND source='本机 NTFS 索引' AND present_in_index=0",
            )?;
            let mut added = 0;
            for record in records {
                if (day.start_utc_ms..day.next_start_utc_ms).contains(&record.modified_at_utc_ms) {
                    added += activate.execute((
                        record.size_bytes,
                        &record.canonical_path,
                        &record.file_identity,
                        record.modified_at_utc_ms,
                    ))?;
                }
            }
            Ok(added)
        })
    }

    // This is not a visible file list. Older versions retired genuine NTFS
    // observations after journal rotation. Callers must verify the current
    // path, policy and file reference before publishing any of these rows.
    #[cfg(windows)]
    pub(crate) fn ntfs_observations(
        &self,
        day: LocalDayRange,
        limit: Option<i64>,
    ) -> Result<Vec<FileRecordInput>, AppError> {
        self.database.with_connection(|connection| {
            let window=if limit.is_some() {"ORDER BY 4 DESC LIMIT ?3"} else {""};
            let mut statement = connection.prepare_cached(&format!(
                "SELECT canonical_path, file_identity, source,
                     CASE WHEN modified_at_utc_ms>=?2 THEN previous_activity_utc_ms ELSE modified_at_utc_ms END
                 FROM file_records WHERE source='本机 NTFS 索引'
                 AND ((modified_at_utc_ms>=?1 AND modified_at_utc_ms<?2)
                   OR (previous_activity_utc_ms>=?1 AND previous_activity_utc_ms<?2)) {window}",
            ))?;
            let parameters=rusqlite::params_from_iter([day.start_utc_ms,day.next_start_utc_ms].into_iter().chain(limit));
            statement.query_map(parameters,|row| Ok(FileRecordInput{
                canonical_path:row.get(0)?,file_identity:row.get(1)?,source:row.get(2)?,
                modified_at_utc_ms:row.get(3)?,size_bytes:0,
            }))?.collect()
        })
    }

    pub fn replace_indexed_for_local_day(
        &self,
        day: LocalDayRange,
        records: &[FileRecordInput],
    ) -> Result<(), AppError> {
        self.database.with_transaction(|transaction| {
            // The UI may still hold query IDs from before this refresh. Retire
            // stale rows without recycling their SQLite rowids for other files.
            transaction.execute(
                "UPDATE file_records SET present_in_index=0
                 WHERE present_in_index=1 AND modified_at_utc_ms >= ?1 AND modified_at_utc_ms < ?2
                 AND source IN ('本机文件','本机 NTFS 索引')",
                (day.start_utc_ms, day.next_start_utc_ms),
            )?;
            // One physical file may occur in both Today and Past. Keep its
            // latest observation for file actions, plus the most recent time
            // in the other window. Each refresh replaces only its own range.
            transaction.execute(
                "UPDATE file_records SET previous_activity_utc_ms=NULL
                 WHERE previous_activity_utc_ms>=?1 AND previous_activity_utc_ms<?2",
                (day.start_utc_ms, day.next_start_utc_ms),
            )?;
            let mut upsert = transaction.prepare_cached(
                "INSERT INTO file_records(canonical_path,file_identity,modified_at_utc_ms,size_bytes,source)
                 VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(canonical_path,file_identity) DO UPDATE SET
                 previous_activity_utc_ms=CASE
                   WHEN source!='本机 NTFS 索引' THEN NULL
                   WHEN present_in_index=1 AND modified_at_utc_ms>=?7 THEN excluded.modified_at_utc_ms
                   WHEN modified_at_utc_ms<?6 THEN modified_at_utc_ms
                   ELSE previous_activity_utc_ms END,
                 modified_at_utc_ms=CASE WHEN present_in_index=1 AND modified_at_utc_ms>=?7
                    THEN modified_at_utc_ms ELSE excluded.modified_at_utc_ms END,
                 size_bytes=excluded.size_bytes, source=excluded.source, present_in_index=1",
            )?;
            for record in records {
                upsert.execute((
                    &record.canonical_path,
                    &record.file_identity,
                    record.modified_at_utc_ms,
                    record.size_bytes,
                    &record.source,
                    day.start_utc_ms,
                    day.next_start_utc_ms,
                ))?;
            }
            Ok(())
        })
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn publish_macos_index(
        &self,
        day: LocalDayRange,
        records: &[FileRecordInput],
        filter: &crate::scan::file_filter::FileTypeFilter,
        complete_roots: &[&str],
    ) -> Result<Vec<FileRecord>, AppError> {
        use crate::file_index::macos::MAC_INDEX_SOURCE;
        use std::{collections::HashSet, path::Path};

        self.database.with_transaction(|transaction| {
            let mut write_record = transaction.prepare_cached(
                "INSERT INTO file_records (canonical_path,file_identity,modified_at_utc_ms,size_bytes,source)
                 VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(canonical_path,file_identity) DO UPDATE SET modified_at_utc_ms=excluded.modified_at_utc_ms,
                 size_bytes=excluded.size_bytes,source=excluded.source,present_in_index=1 RETURNING id",
            )?;
            let mut output = Vec::with_capacity(records.len());
            for record in records.iter().filter(|record| filter.allows(Path::new(&record.canonical_path))) {
                let id = write_record.query_row(
                    (&record.canonical_path, &record.file_identity, record.modified_at_utc_ms, record.size_bytes, MAC_INDEX_SOURCE),
                    |row| row.get(0),
                )?;
                output.push(FileRecord {
                    id,
                    canonical_path: record.canonical_path.clone(),
                    file_identity: record.file_identity.clone(),
                    modified_at_utc_ms: record.modified_at_utc_ms,
                    size_bytes: record.size_bytes,
                    source: MAC_INDEX_SOURCE.to_owned(),
                });
            }
            if !complete_roots.is_empty() {
                let current = records.iter().map(|record| (record.canonical_path.as_str(), record.file_identity.as_str())).collect::<HashSet<_>>();
                let mut previous = transaction.prepare_cached(
                    "SELECT id, canonical_path, file_identity FROM file_records WHERE source=?1 AND present_in_index=1 AND modified_at_utc_ms >= ?2 AND modified_at_utc_ms < ?3",
                )?;
                let stale = previous.query_map((MAC_INDEX_SOURCE, day.start_utc_ms, day.next_start_utc_ms), |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?))
                })?.collect::<rusqlite::Result<Vec<_>>>()?;
                let mut retire = transaction.prepare_cached("UPDATE file_records SET present_in_index=0 WHERE id=?1")?;
                for (id, path, identity) in stale {
                    if !current.contains(&(path.as_str(), identity.as_str())) && complete_roots.iter().any(|root| Path::new(&path).starts_with(root)) {
                        retire.execute([id])?;
                    }
                }
            }
            Ok(output)
        })
    }

    pub fn count(&self) -> Result<i64, AppError> {
        self.database.with_connection(|connection| {
            connection.query_row(
                "SELECT COUNT(*) FROM file_records WHERE present_in_index=1",
                [],
                |row| row.get(0),
            )
        })
    }

    pub fn list_for_local_day(&self, day: LocalDayRange) -> Result<Vec<FileRecord>, AppError> {
        self.database.with_connection(|connection| {
            let mut statement = connection.prepare("SELECT id,canonical_path,file_identity,
                CASE WHEN modified_at_utc_ms>=?2 THEN previous_activity_utc_ms ELSE modified_at_utc_ms END AS observed,
                size_bytes,source FROM file_records WHERE present_in_index=1
                AND ((modified_at_utc_ms>=?1 AND modified_at_utc_ms<?2)
                    OR (previous_activity_utc_ms>=?1 AND previous_activity_utc_ms<?2))
                ORDER BY observed ASC")?;
            statement.query_map((day.start_utc_ms, day.next_start_utc_ms), |row| Ok(FileRecord { id: row.get(0)?, canonical_path: row.get(1)?, file_identity: row.get(2)?, modified_at_utc_ms: row.get(3)?, size_bytes: row.get(4)?, source: row.get(5)? }))?.collect()
        })
    }

    /// Build the tree from a single SQLite snapshot. The tree sorts its own
    /// entries, so there is no need to sort all matching records here.
    pub(crate) fn list_workspace_for_local_day(
        &self,
        day: LocalDayRange,
    ) -> Result<WorkspaceRecords, AppError> {
        self.database.with_connection(|connection| {
            let mut statement = connection.prepare_cached(
                "SELECT f.id, f.canonical_path, f.file_identity,
                        CASE WHEN f.modified_at_utc_ms>=?2 THEN f.previous_activity_utc_ms ELSE f.modified_at_utc_ms END,
                        f.size_bytes, f.source, a.status
                 FROM file_records f
                 LEFT JOIN file_value_assessments a
                   ON a.canonical_path=f.canonical_path AND a.file_identity=f.file_identity
                   AND a.modified_at_utc_ms=f.modified_at_utc_ms
                 WHERE f.present_in_index=1
                   AND ((f.modified_at_utc_ms>=?1 AND f.modified_at_utc_ms<?2)
                     OR (f.previous_activity_utc_ms>=?1 AND f.previous_activity_utc_ms<?2))",
            )?;
            let mut files = Vec::new();
            let mut statuses = HashMap::new();
            let mut rows = statement.query((day.start_utc_ms, day.next_start_utc_ms))?;
            while let Some(row) = rows.next()? {
                let id = row.get(0)?;
                if let Some(status) = row.get::<_, Option<String>>(6)? {
                    statuses.insert(id, status);
                }
                files.push(FileRecord {
                    id,
                    canonical_path: row.get(1)?,
                    file_identity: row.get(2)?,
                    modified_at_utc_ms: row.get(3)?,
                    size_bytes: row.get(4)?,
                    source: row.get(5)?,
                });
            }
            Ok((files, statuses))
        })
    }

    pub fn get_by_id(&self, id: i64) -> Result<Option<FileRecord>, AppError> {
        self.database.with_connection(|connection| {
            connection.query_row("SELECT id,canonical_path,file_identity,modified_at_utc_ms,size_bytes,source FROM file_records WHERE present_in_index=1 AND id = ?1", [id], |row| Ok(FileRecord { id: row.get(0)?, canonical_path: row.get(1)?, file_identity: row.get(2)?, modified_at_utc_ms: row.get(3)?, size_bytes: row.get(4)?, source: row.get(5)? })).optional()
        })
    }

    pub fn get_by_identity(
        &self,
        canonical_path: &str,
        file_identity: &str,
    ) -> Result<Option<FileRecord>, AppError> {
        self.database.with_connection(|connection| {
            connection.query_row("SELECT id,canonical_path,file_identity,modified_at_utc_ms,size_bytes,source FROM file_records WHERE present_in_index=1 AND canonical_path = ?1 AND file_identity = ?2", (canonical_path, file_identity), |row| Ok(FileRecord { id: row.get(0)?, canonical_path: row.get(1)?, file_identity: row.get(2)?, modified_at_utc_ms: row.get(3)?, size_bytes: row.get(4)?, source: row.get(5)? })).optional()
        })
    }

    pub fn delete_by_id(&self, id: i64) -> Result<(), AppError> {
        self.database.with_connection(|connection| {
            #[cfg(target_os = "macos")]
            let indexed_source = crate::file_index::macos::MAC_INDEX_SOURCE;
            #[cfg(not(target_os = "macos"))]
            let indexed_source = "本机 NTFS 索引";
            if connection.execute(
                "UPDATE file_records SET present_in_index=0 WHERE id=?1 AND source=?2",
                (id, indexed_source),
            )? > 0
            {
                return Ok(());
            }
            connection.execute("DELETE FROM file_records WHERE id = ?1", [id])?;
            Ok(())
        })
    }
}
