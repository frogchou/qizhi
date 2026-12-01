#[cfg(windows)]
use crate::ntfs::{
    indexer::ReplayStatus,
    usn::{UsnParseError, UsnReadPage, parse_usn_page},
    win32::{JournalMetadata, VolumeHandle, Win32Failure, read_usn_page},
};
#[cfg(windows)]
use windows_sys::Win32::Foundation::ERROR_JOURNAL_ENTRY_DELETED;

#[cfg(windows)]
pub(crate) fn retained_cursor(
    journal: &JournalMetadata,
    expected_id: &str,
    cursor: i64,
    required_from: i64,
) -> Option<i64> {
    // Only the pre-snapshot history is optional. Never skip an unobserved change.
    (journal.journal_id == expected_id
        && journal.first_usn <= cursor.max(required_from)
        && cursor <= journal.next_usn)
        .then_some(cursor.max(journal.first_usn))
}

#[cfg(windows)]
#[derive(Debug)]
pub enum ReplayError {
    Windows(Win32Failure),
    Parse(UsnParseError),
}

#[cfg(windows)]
impl From<Win32Failure> for ReplayError {
    fn from(value: Win32Failure) -> Self {
        Self::Windows(value)
    }
}

#[cfg(windows)]
impl From<UsnParseError> for ReplayError {
    fn from(value: UsnParseError) -> Self {
        Self::Parse(value)
    }
}

#[cfg(windows)]
pub fn read_replay_page(
    handle: &VolumeHandle,
    start_usn: i64,
    journal_id: u64,
) -> Result<UsnReadPage, ReplayError> {
    let bytes = read_usn_page(handle, start_usn, journal_id)?;
    Ok(parse_usn_page(&bytes)?)
}

#[cfg(windows)]
pub(crate) fn replay_retained_pages(
    expected_id: &str,
    mut cursor: i64,
    required_from: i64,
    mut query: impl FnMut() -> Result<JournalMetadata, String>,
    mut read: impl FnMut(i64) -> Result<UsnReadPage, ReplayError>,
    mut on_page: impl FnMut(UsnReadPage) -> Result<(), String>,
) -> Result<ReplayStatus, String> {
    // Writing index pages can generate more USN records on this volume.
    // Use a fixed finish line instead of chasing the journal tail.
    let mut journal = query()?;
    let replay_end = journal.next_usn;
    for _ in 0..1_000_000 {
        let Some(start) = retained_cursor(&journal, expected_id, cursor, required_from) else {
            return Ok(ReplayStatus::HistoryLost);
        };
        cursor = start;
        if cursor >= replay_end {
            return Ok(ReplayStatus::Complete);
        }
        let page = match read(cursor) {
            Ok(page) => page,
            Err(ReplayError::Windows(error)) if error.code == ERROR_JOURNAL_ENTRY_DELETED => {
                journal = query()?;
                if journal.first_usn <= cursor {
                    return Ok(ReplayStatus::HistoryLost);
                }
                continue;
            }
            Err(error) => return Err(format!("无法读取 NTFS 变更日志: {error:?}")),
        };
        let next_usn = page
            .next_usn
            .parse::<i64>()
            .map_err(|_| "Windows 返回了无效的 USN 检查点".to_owned())?;
        if next_usn <= cursor {
            return Err("NTFS 变更日志未推进，请重试。".to_owned());
        }
        cursor = next_usn;
        on_page(page)?;
        // The kernel can return records appended after replay_end was captured.
        // Once that page is stored, the fresh cursor has satisfied this pass.
        if cursor >= replay_end {
            return Ok(ReplayStatus::Complete);
        }
    }
    Err("NTFS 日志回放超出单次同步范围，请重试。".to_owned())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn recovers_trimmed_history_only_up_to_the_snapshot_boundary() {
        let journal = JournalMetadata {
            journal_id: "1".into(),
            first_usn: 20,
            next_usn: 80,
            lowest_valid_usn: 0,
        };
        assert_eq!(retained_cursor(&journal, "1", 10, 30), Some(20));
        assert_eq!(retained_cursor(&journal, "1", 10, 20), Some(20));
        assert_eq!(retained_cursor(&journal, "1", 10, 19), None);
        assert_eq!(retained_cursor(&journal, "1", 10, 10), None);
        assert_eq!(retained_cursor(&journal, "1", 40, 30), Some(40));
        assert_eq!(retained_cursor(&journal, "2", 40, 40), None);
        assert_eq!(retained_cursor(&journal, "1", 81, 81), None);
    }

    #[test]
    fn commits_the_last_page_when_windows_advances_past_the_captured_tail() {
        let mut committed = Vec::new();
        let outcome = replay_retained_pages(
            "1",
            40,
            40,
            || {
                Ok(JournalMetadata {
                    journal_id: "1".into(),
                    first_usn: 20,
                    next_usn: 80,
                    lowest_valid_usn: 0,
                })
            },
            |cursor| {
                let next = match cursor {
                    40 => "60",
                    60 => "88",
                    _ => panic!("unexpected replay cursor: {cursor}"),
                };
                Ok(UsnReadPage {
                    next_usn: next.into(),
                    records: Vec::new(),
                })
            },
            |page| {
                committed.push(page.next_usn);
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(committed, ["60", "88"]);
        assert_eq!(outcome, ReplayStatus::Complete);
    }
}
