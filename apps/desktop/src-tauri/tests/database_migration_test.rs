use std::time::{SystemTime, UNIX_EPOCH};

use qizhi_desktop_lib::{
    contracts::{FileRecordInput, LocalDayRange},
    database::Database,
};

fn temporary_database_path(name: &str) -> std::path::PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock should be after epoch")
        .as_nanos();

    std::env::temp_dir().join(format!("qizhi-{name}-{nonce}.sqlite"))
}

#[test]
fn migrates_a_fresh_database_and_upserts_one_file_identity() {
    let path = temporary_database_path("migration");
    let database = Database::open(&path).expect("database opens and migrates");
    let repository = database.files();
    let record = FileRecordInput {
        canonical_path: r"D:\\work\\weekly-report.docx".to_owned(),
        file_identity: "volume-a:file-42".to_owned(),
        modified_at_utc_ms: 1_793_189_400_000,
        size_bytes: 1024,
        source: "本机 NTFS 索引".to_owned(),
    };

    repository.upsert(&record).expect("first upsert succeeds");
    repository.upsert(&record).expect("second upsert succeeds");

    assert_eq!(database.schema_version().expect("schema version reads"), 20);
    assert_eq!(repository.count().expect("record count reads"), 1);

    let _ = std::fs::remove_file(path);
}

#[test]
fn version_19_upgrade_preserves_active_and_retired_file_ids_and_can_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("desktop-v19.db");
    drop(Database::open(&path).unwrap());
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("DROP INDEX idx_file_records_modified;
        DROP INDEX idx_file_records_previous;
        DROP INDEX idx_ntfs_live_modified;
        DROP INDEX idx_ntfs_activity_day;
        ALTER TABLE file_records DROP COLUMN previous_activity_utc_ms;
        DELETE FROM schema_migrations WHERE version=20;
        INSERT INTO file_records(id,canonical_path,file_identity,modified_at_utc_ms,size_bytes,source,present_in_index)
        VALUES(41,'report.md','1',11,100,'本机 NTFS 索引',1),(42,'old.md','2',12,50,'本机 NTFS 索引',0);").unwrap();
    drop(conn);
    for _ in 0..2 {
        let db = Database::open(&path).unwrap();
        assert_eq!(db.schema_version().unwrap(), 20);
        assert_eq!(
            db.files()
                .get_by_id(41)
                .unwrap()
                .unwrap()
                .modified_at_utc_ms,
            11
        );
        assert!(db.files().get_by_id(42).unwrap().is_none());
        assert_eq!(
            db.files()
                .list_for_local_day(LocalDayRange::new(10, 20))
                .unwrap()
                .len(),
            1
        );
    }
}

#[test]
fn lists_records_inclusive_of_day_start_and_exclusive_of_next_day_start() {
    let path = temporary_database_path("day-boundary");
    let database = Database::open(&path).expect("database opens and migrates");
    let repository = database.files();
    let day = LocalDayRange::new(1_793_145_600_000, 1_793_232_000_000);

    for (identity, timestamp) in [
        ("at-start", 1_793_145_600_000),
        ("before-end", 1_793_231_999_999),
        ("at-next-start", 1_793_232_000_000),
    ] {
        repository
            .upsert(&FileRecordInput {
                canonical_path: format!(r"D:\\work\\{identity}.txt"),
                file_identity: identity.to_owned(),
                modified_at_utc_ms: timestamp,
                size_bytes: 1,
                source: "本机 NTFS 索引".to_owned(),
            })
            .expect("upsert succeeds");
    }

    let results = repository
        .list_for_local_day(day)
        .expect("day query succeeds");

    assert_eq!(results.len(), 2);
    assert_eq!(results[0].file_identity, "at-start");
    assert_eq!(results[1].file_identity, "before-end");

    let _ = std::fs::remove_file(path);
}

#[test]
fn migrates_existing_database_to_the_ntfs_index_schema() {
    let path = temporary_database_path("ntfs-index");
    let database = Database::open(&path).expect("database opens");

    assert_eq!(database.schema_version().expect("schema version"), 20);

    drop(database);
    let _ = std::fs::remove_file(path);
}

#[test]
fn upgrading_from_17_keeps_the_factory_connection_and_starts_assembly_unconfigured() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("release-0.1.19.sqlite");
    drop(Database::open(&path).unwrap());
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch(
        "DROP TABLE assembly_connection;
         DELETE FROM schema_migrations WHERE version = 18;
         INSERT INTO factory_connection (id, mode, endpoint, credential_reference)
         VALUES (1, 'live', 'https://factory.example', 'qizhi/factory/existing');",
    )
    .unwrap();
    drop(conn);

    let upgraded = Database::open(&path).unwrap();
    assert_eq!(upgraded.schema_version().unwrap(), 20);
    let conn = rusqlite::Connection::open(&path).unwrap();
    let (endpoint, reference, assembly_rows): (String, String, i64) = conn
        .query_row(
            "SELECT endpoint, credential_reference, (SELECT count(*) FROM assembly_connection)
             FROM factory_connection WHERE id = 1 AND mode = 'live'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(endpoint, "https://factory.example");
    assert_eq!(reference, "qizhi/factory/existing");
    assert_eq!(assembly_rows, 0);
}

#[test]
fn basket_upgrade_preserves_existing_codex_handoffs_and_foreign_keys() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.sqlite");
    let database = Database::open(&path).unwrap();
    let project = database
        .codex()
        .create_project("已有项目", None, "managed", 1)
        .unwrap();
    let chat = database
        .codex()
        .create_conversation(&project.id, "已有会话", 1)
        .unwrap();
    let original = database
        .codex()
        .create_handoff("legacy-linked", "today", &project.id, &chat.id, 1)
        .unwrap();
    let material =
        qizhi_desktop_lib::database::repositories::codex_repository::CommitHandoffMaterialInput {
            kind: "local".into(),
            origin_reference: "fixture:doc".into(),
            display_name: "报告.md".into(),
            source_metadata_json: "{}".into(),
            original_snapshot_path: "materials/local/report.md".into(),
            derived_snapshot_path: None,
            content_hash: "test".into(),
            size_bytes: 4,
            mime_type: "text/markdown".into(),
            extractor_version: "qizhi-1".into(),
            created_at_utc_ms: 1,
            display_order: 0,
        };
    database
        .codex()
        .commit_handoff_materials(&original.id, &project.id, &[material])
        .unwrap();
    drop(database);
    {
        let conn = rusqlite::Connection::open(&path).unwrap();
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='codex_handoffs'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        // Recreate the pre-basket CHECK constraint while preserving the existing turn/material links.
        let previous = sql.replace(",'basket'", "");
        conn.execute_batch(&format!("PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON; BEGIN; ALTER TABLE codex_handoffs RENAME TO old_handoffs; {previous}; INSERT INTO codex_handoffs SELECT * FROM old_handoffs; DROP TABLE old_handoffs; CREATE INDEX idx_codex_handoffs_conversation_status ON codex_handoffs(conversation_id,status,created_at_utc_ms,id); DROP TABLE material_basket; DELETE FROM schema_migrations WHERE version=14; COMMIT;")).unwrap();
    }
    let reopened = Database::open(&path).unwrap();
    let queue = reopened.codex().list_pending_handoffs(&chat.id).unwrap();
    assert_eq!(queue[0].handoff.id, original.id);
    assert_eq!(queue[0].items[0].display_name, "报告.md");
    let references = rusqlite::Connection::open(&path)
        .unwrap()
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap();
    assert_eq!(references, 0);
    drop(reopened);
    assert_eq!(Database::open(&path).unwrap().schema_version().unwrap(), 20);
}

#[test]
fn jev_defaults_follow_existing_credentials_and_the_opt_out_survives_restart() {
    use qizhi_desktop_lib::contracts::MaskedServiceConfig;
    let path = temporary_database_path("jev-enabled");
    let db = Database::open(&path).unwrap();
    assert!(!db.jev_value_policy().enabled().unwrap());
    db.configs()
        .save(&MaskedServiceConfig {
            service: "jev".into(),
            endpoint: "https://example.org".into(),
            api_key_mask: "****".into(),
            credential_reference: "jev-key".into(),
        })
        .unwrap();
    assert!(db.jev_value_policy().enabled().unwrap());
    db.jev_value_policy().set_enabled(false).unwrap();
    drop(db);
    let db = Database::open(&path).unwrap();
    assert!(!db.jev_value_policy().enabled().unwrap());
    db.jev_value_policy().set_enabled(true).unwrap();
    assert!(db.jev_value_policy().enabled().unwrap());
}
