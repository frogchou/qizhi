use super::{IndexRefresh, IndexSnapshot};
use crate::{
    contracts::FileRecordInput,
    database::{AppError, repositories::FileRepository},
    scan::{file_filter::FileTypeFilter, policy::ScanPolicy},
};
use std::{
    collections::{HashMap, HashSet},
    fs::OpenOptions,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FileIdInfo,
    GetFileInformationByHandle, GetFileInformationByHandleEx,
};

// Compare against the same V2/V3 reference encoding as the USN reader.
// Only metadata is requested. Never follow a replacement symlink.
fn verified_size(path: &Path, expected: &str) -> Option<i64> {
    let file = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle stays open and the output buffer has the API's type.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) != 0
    {
        return None;
    }
    let matches = if expected.len() == 32 {
        let mut id = FILE_ID_INFO::default();
        // SAFETY: FileIdInfo expects FILE_ID_INFO, with its exact size in bytes.
        let ok = unsafe {
            GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileIdInfo,
                (&raw mut id).cast(),
                size_of::<FILE_ID_INFO>() as u32,
            )
        };
        ok != 0
            && u128::from_str_radix(expected, 16).ok()
                == Some(u128::from_le_bytes(id.FileId.Identifier))
    } else {
        expected.parse::<u64>().ok()
            == Some((u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow))
    };
    matches.then_some((i64::from(info.nFileSizeHigh) << 32) | i64::from(info.nFileSizeLow))
}

fn verified_observations(
    candidates: impl Iterator<Item = FileRecordInput>,
    policy: &ScanPolicy,
) -> Vec<FileRecordInput> {
    let mut parents = HashMap::<PathBuf, bool>::new();
    candidates
        .filter_map(|mut old| {
            let path = Path::new(&old.canonical_path);
            let parent = path.parent()?;
            if !*parents
                .entry(parent.to_path_buf())
                .or_insert_with(|| policy.is_allowed_directory(parent))
            {
                return None;
            }
            old.size_bytes = verified_size(path, &old.file_identity)?;
            Some(old)
        })
        .collect()
}

// Run before contacting the service. On upgrade, even a full NTFS rebuild
// should not hold back files already verified against the live filesystem.
pub(crate) fn preview_verified(
    files: &FileRepository,
    request: &IndexRefresh<'_>,
) -> Result<usize, AppError> {
    let candidates = files.ntfs_observations(request.range, Some(128))?;
    if candidates.is_empty() {
        return Ok(0);
    }
    let filter = FileTypeFilter::new(request.categories.to_vec());
    let policy = ScanPolicy::for_roots(request.exclusions.to_vec(), request.roots.to_vec());
    let allowed = candidates
        .into_iter()
        .filter(|old| {
            let path = Path::new(&old.canonical_path);
            filter.allows(path) && policy.is_cached_path_allowed(path)
        })
        .take(64);
    let verified = verified_observations(allowed, &policy);
    files.publish_verified_preview(request.range, &verified)
}

pub(crate) fn store_snapshot(
    files: &FileRepository,
    request: &IndexRefresh<'_>,
    mut snapshot: IndexSnapshot,
) -> Result<usize, AppError> {
    // An empty *or partial* retained journal isn't proof of deletion. Prefer
    // the service at every reported path. Validate missing observations under
    // the current user's permissions, outside the SQLite transaction.
    let filter = FileTypeFilter::new(request.categories.to_vec());
    let policy = ScanPolicy::for_roots(request.exclusions.to_vec(), request.roots.to_vec());
    let indexed = snapshot
        .records
        .iter()
        .map(|r| r.canonical_path.to_ascii_lowercase())
        .collect::<HashSet<_>>();
    let mut missing = files.ntfs_observations(request.range, None)?;
    missing.retain(|old| {
        let path = Path::new(&old.canonical_path);
        !indexed.contains(&old.canonical_path.to_ascii_lowercase())
            && filter.allows(path)
            && policy.is_cached_path_allowed(path)
    });
    // Keep verification outside the DB lock and bound concurrency, even for
    // very large previous windows. The final write remains a single snapshot.
    if missing.len() < 256 {
        snapshot
            .records
            .extend(verified_observations(missing.into_iter(), &policy));
    } else {
        missing.sort_unstable_by(|a, b| a.canonical_path.cmp(&b.canonical_path));
        let chunk_size = missing.len().div_ceil(4);
        std::thread::scope(|scope| {
            let policy = &policy;
            let mut tasks = Vec::new();
            let mut candidates = missing.into_iter();
            while candidates.len() > 0 {
                let batch = candidates.by_ref().take(chunk_size).collect::<Vec<_>>();
                tasks.push(scope.spawn(move || verified_observations(batch.into_iter(), policy)));
            }
            for task in tasks {
                snapshot
                    .records
                    .extend(task.join().expect("metadata verification"));
            }
        });
    }
    files.replace_indexed_for_local_day(request.range, &snapshot.records)?;
    Ok(snapshot.records.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        contracts::{FileRecordInput, LocalDayRange},
        database::Database,
        file_index::IndexPeriod,
        scan::{
            file_filter::FileCategory,
            policy::{AllowedRoot, display_path},
        },
    };
    use std::{fs, os::windows::io::AsRawHandle, path::Path};
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };

    fn fixture(root: &Path, name: &str, time: i64) -> FileRecordInput {
        let path = root.join(name);
        fs::write(&path, b"metadata").unwrap();
        let f = fs::File::open(&path).unwrap();
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        assert_ne!(
            unsafe { GetFileInformationByHandle(f.as_raw_handle(), &mut info) },
            0
        );
        let id = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        FileRecordInput {
            canonical_path: display_path(&path),
            file_identity: id.to_string(),
            size_bytes: 1,
            modified_at_utc_ms: time,
            source: "本机 NTFS 索引".to_owned(),
        }
    }

    #[test]
    fn previews_verified_files_without_losing_other_days_or_waiting_for_all_records() {
        let dir = tempfile::tempdir_in("target").unwrap();
        let root = dir.path().canonicalize().unwrap();
        let db = Database::open(Path::new(":memory:")).unwrap();
        let files = db.files();
        let range = LocalDayRange::new(100, 400);
        let records: Vec<_> = (100..400)
            .map(|i| fixture(&root, &format!("recent-{i}.md"), i))
            .collect();
        files
            .replace_indexed_for_local_day(range, &records)
            .unwrap();
        files.replace_indexed_for_local_day(range, &[]).unwrap();
        let today = LocalDayRange::new(400, 500);
        files
            .replace_indexed_for_local_day(today, &[fixture(&root, "today.md", 410)])
            .unwrap();
        let request = IndexRefresh {
            period: IndexPeriod::Recent,
            range,
            roots: &[AllowedRoot(root.clone())],
            exclusions: &[],
            categories: &[FileCategory::Documents],
        };
        assert_eq!(preview_verified(&files, &request).unwrap(), 64);
        let visible = files.list_for_local_day(range).unwrap();
        assert_eq!(visible.len(), 64);
        assert_eq!(visible.last().unwrap().modified_at_utc_ms, 399);
        assert_eq!(files.list_for_local_day(today).unwrap().len(), 1);
        assert_eq!(preview_verified(&files, &request).unwrap(), 0);
        let count = store_snapshot(&files, &request, IndexSnapshot { records: vec![] }).unwrap();
        assert_eq!(count, 300);
        assert_eq!(files.list_for_local_day(range).unwrap().len(), 300);
        assert_eq!(files.list_for_local_day(today).unwrap().len(), 1);
    }

    #[test]
    fn recovers_only_live_authorized_observations_after_an_empty_or_partial_sync() {
        let dir = tempfile::tempdir_in("target").unwrap();
        let base = dir.path().canonicalize().unwrap();
        let root = base.join("work");
        let excluded = root.join("excluded");
        fs::create_dir_all(&excluded).unwrap();
        let kept = fixture(&root, "kept.md", 101);
        let changed = fixture(&root, "changed.md", 102);
        let deleted = fixture(&root, "deleted.md", 103);
        let mut replaced = fixture(&root, "replaced.md", 104);
        replaced.file_identity = "998877".into();
        let mut legacy = fixture(&root, "legacy.md", 105);
        legacy.source = "本机文件".into();
        let db = Database::open(Path::new(":memory:")).unwrap();
        let files = db.files();
        for record in [
            kept.clone(),
            changed.clone(),
            deleted.clone(),
            replaced,
            legacy,
            fixture(&root, "no.exe", 106),
            fixture(&excluded, "private.md", 107),
            fixture(&base, "outside.md", 108),
            fixture(&root, "outside-day.md", 201),
        ] {
            files.upsert(&record).unwrap();
        }
        fs::remove_file(&deleted.canonical_path).unwrap();
        let range = LocalDayRange::new(100, 200);
        let request = IndexRefresh {
            period: IndexPeriod::Recent,
            range,
            roots: &[AllowedRoot(root.canonicalize().unwrap())],
            exclusions: &[excluded],
            categories: &[FileCategory::Documents],
        };
        files.replace_indexed_for_local_day(range, &[]).unwrap();
        assert!(files.list_for_local_day(range).unwrap().is_empty());
        let count = store_snapshot(&files, &request, IndexSnapshot { records: vec![] }).unwrap();
        assert_eq!(count, 2);
        let list = files.list_for_local_day(range).unwrap();
        assert_eq!(list[0].file_identity, kept.file_identity);
        assert_eq!(list[0].size_bytes, 8);
        let service = FileRecordInput {
            modified_at_utc_ms: 122,
            ..changed
        };
        assert_eq!(
            store_snapshot(
                &files,
                &request,
                IndexSnapshot {
                    records: vec![service]
                }
            )
            .unwrap(),
            2
        );
        assert_eq!(
            files.list_for_local_day(range).unwrap()[1].modified_at_utc_ms,
            122
        );
        fs::remove_file(&kept.canonical_path).unwrap();
        assert_eq!(
            store_snapshot(&files, &request, IndexSnapshot { records: vec![] }).unwrap(),
            1
        );
    }
}
