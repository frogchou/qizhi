#[cfg(windows)]
use crate::ntfs::{
    usn::{UsnParseError, UsnReadPage, parse_usn_page},
    win32::{JournalMetadata, VolumeHandle, Win32Failure, read_usn_page},
};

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
}
