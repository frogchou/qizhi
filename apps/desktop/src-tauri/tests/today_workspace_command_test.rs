use std::{fs, path::Path, time::Duration};

use qizhi_desktop_lib::{
    app_state::AppState,
    codex::{CodexHandoffPreparationStore, CodexHandoffService, CodexProjectFiles, CodexRuntime},
    commands::today::{
        WorkspaceQueryInput, WorkspaceScope, WorkspaceSelectionInput, expand_workspace_query,
        query_workspace, resolve_workspace_selection,
    },
    commands::value::workspace_evaluation_candidate_ids,
    contracts::FileRecordInput,
    database::Database,
    scan::{
        configuration::{ScanRuleStore, ScanRules},
        file_filter::FileCategory,
        progress::TodayScanProgress,
    },
    telemetry::AppLogger,
    today_workspace::{WorkspaceCategory, WorkspaceQueryStore, WorkspaceSort},
};

struct Fixture {
    state: AppState,
    root: tempfile::TempDir,
}

fn fixture() -> Fixture {
    let target = std::env::current_dir()
        .expect("current directory")
        .join("target");
    fs::create_dir_all(&target).expect("test target directory");
    let directory = tempfile::Builder::new()
        .prefix("qizhi-workspace-command-")
        .tempdir_in(target)
        .expect("unique workspace fixture");
    let root = directory.path();
    let project = root.join("ProjectA").join("src");
    fs::create_dir_all(&project).expect("fixture directories");
    let database = Database::open(&root.join("qizhi.db")).expect("database");
    let (start, _) = qizhi_desktop_lib::commands::today::current_day_bounds();
    for (offset, name) in [(1, "one.md"), (2, "two.md"), (3, "three.md")] {
        let path = project.join(name);
        fs::write(&path, format!("document {offset}")).expect("fixture file");
        database
            .files()
            .upsert(&FileRecordInput {
                canonical_path: path.to_string_lossy().to_string(),
                file_identity: format!("fixture-{offset}"),
                modified_at_utc_ms: start + offset,
                size_bytes: 10,
                source: "本机 NTFS 索引".to_owned(),
            })
            .expect("indexed fixture");
    }
    let rules = ScanRuleStore::open(
        &root.join("scan-rules.json"),
        ScanRules {
            allowed_roots: vec![root.to_string_lossy().to_string()],
            custom_exclusions: vec![],
            file_categories: vec![FileCategory::Documents, FileCategory::SourceCode],
            directory_group_threshold: 2,
        },
    )
    .expect("rules");
    let project_files = CodexProjectFiles::new(root.join("codex-projects"));
    let workspace_queries = WorkspaceQueryStore::new();
    let codex_handoffs = CodexHandoffService::new(
        database.clone(),
        project_files.clone(),
        workspace_queries.clone(),
        rules.clone(),
        CodexHandoffPreparationStore::new(),
    );
    let codex_runtime = CodexRuntime::new(database.clone(), project_files);
    Fixture {
        state: AppState {
            database,
            scan_rules: rules,
            file_index: Default::default(),
            today_scan_progress: TodayScanProgress::new(),
            logger: AppLogger::new(root),
            workspace_queries,
            codex_runtime,
            codex_handoffs,
            knowledge_selections:
                qizhi_desktop_lib::knowledge_selection::KnowledgeSelectionStore::default(),
        },
        root: directory,
    }
}

fn query_input() -> WorkspaceQueryInput {
    WorkspaceQueryInput {
        scope: WorkspaceScope::Today,
        days: None,
        category: WorkspaceCategory::Documents,
        search: String::new(),
        sort: WorkspaceSort::NameAsc,
    }
}

#[test]
fn excluding_every_root_returns_an_empty_workspace_until_reenabled() {
    let fixture = fixture();
    let mut rules = fixture.state.scan_rules.get().unwrap();
    rules.custom_exclusions = rules.allowed_roots.clone();
    fixture.state.scan_rules.save(rules.clone()).unwrap();
    for scope in [WorkspaceScope::Today, WorkspaceScope::Recent] {
        let page = query_workspace(
            &fixture.state,
            WorkspaceQueryInput {
                scope,
                ..query_input()
            },
        )
        .expect("all configured roots excluded");
        assert!(!page.query_id.is_empty());
        assert_eq!(page.total_file_count, 0);
        assert!(page.entries.is_empty());
        assert_eq!(page.next_cursor, None);
    }
    rules.custom_exclusions.clear();
    fixture.state.scan_rules.save(rules).unwrap();
    let restored = query_workspace(&fixture.state, query_input()).unwrap();
    assert_eq!(restored.total_file_count, 3);
}

#[test]
fn root_query_expands_and_mixed_selection_is_deduplicated() {
    let fixture = fixture();
    let root = query_workspace(&fixture.state, query_input()).expect("root query");
    assert!(!root.query_id.is_empty());
    assert_eq!(root.total_file_count, 3);
    assert_eq!(root.entries.len(), 1);

    let child = expand_workspace_query(&fixture.state, &root.query_id, &root.entries[0].id, 0)
        .expect("expand parent");
    assert_eq!(child.entries.len(), 1);
    let directory_id = child.entries[0].id.clone();
    let nested = expand_workspace_query(&fixture.state, &root.query_id, &directory_id, 0)
        .expect("expand grouped directory");
    let explicit = nested.entries[0].file_id.expect("file row");

    let selected = resolve_workspace_selection(
        &fixture.state,
        WorkspaceSelectionInput {
            query_id: root.query_id,
            file_ids: vec![explicit],
            directory_ids: vec![directory_id],
        },
    )
    .expect("resolve selection");
    assert_eq!(selected.file_count, 3);
    assert_eq!(selected.batch_count, 1);
    assert_eq!(selected.file_ids.len(), 3);
}

#[cfg(target_os = "macos")]
#[test]
fn macos_expansion_rejects_a_query_created_before_a_directory_was_excluded() {
    let fixture = fixture();
    let root = query_workspace(&fixture.state, query_input()).expect("initial query");
    let parent_id = &root.entries[0].id;
    assert!(
        !expand_workspace_query(&fixture.state, &root.query_id, parent_id, 0)
            .expect("initial expansion")
            .entries
            .is_empty()
    );

    let mut rules = fixture.state.scan_rules.get().expect("read rules");
    rules.custom_exclusions.push(
        fixture
            .root
            .path()
            .join("ProjectA/src")
            .to_string_lossy()
            .into_owned(),
    );
    fixture
        .state
        .scan_rules
        .save(rules)
        .expect("exclude nested directory");

    assert!(expand_workspace_query(&fixture.state, &root.query_id, parent_id, 0).is_err());
    assert_eq!(
        query_workspace(&fixture.state, query_input())
            .unwrap()
            .total_file_count,
        0
    );
}

#[cfg(target_os = "macos")]
#[test]
fn macos_expansion_rechecks_directory_permissions_after_the_query() {
    use std::os::unix::fs::PermissionsExt;

    let fixture = fixture();
    let page = query_workspace(&fixture.state, query_input()).unwrap();
    let child =
        expand_workspace_query(&fixture.state, &page.query_id, &page.entries[0].id, 0).unwrap();
    let blocked = fixture.root.path().join("ProjectA/src");
    let permissions = fs::metadata(&blocked).unwrap().permissions();
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o111)).unwrap();
    let result = expand_workspace_query(&fixture.state, &page.query_id, &child.entries[0].id, 0);
    let selected = resolve_workspace_selection(
        &fixture.state,
        WorkspaceSelectionInput {
            query_id: page.query_id.clone(),
            file_ids: vec![],
            directory_ids: vec![child.entries[0].id.clone()],
        },
    );
    fs::set_permissions(&blocked, permissions).unwrap();
    assert!(result.is_err());
    assert!(selected.unwrap().file_ids.is_empty());

    let work_root = fixture.root.path();
    let permissions = fs::metadata(work_root).unwrap().permissions();
    fs::set_permissions(work_root, fs::Permissions::from_mode(0o111)).unwrap();
    let root_expansion =
        expand_workspace_query(&fixture.state, &page.query_id, &page.entries[0].id, 0);
    let root_selection = resolve_workspace_selection(
        &fixture.state,
        WorkspaceSelectionInput {
            query_id: page.query_id,
            file_ids: vec![],
            directory_ids: vec![page.entries[0].id.clone()],
        },
    );
    fs::set_permissions(work_root, permissions).unwrap();
    assert!(root_expansion.is_err());
    assert!(root_selection.unwrap().file_ids.is_empty());
}

#[test]
fn searches_chinese_fragments_and_wildcards_in_a_nested_work_root() {
    let fixture = fixture();
    let work_root = fixture.root.path().join("ProjectA").join("src");
    let mut rules = fixture.state.scan_rules.get().expect("scan rules");
    rules.allowed_roots = vec![work_root.to_string_lossy().into_owned()];
    fixture.state.scan_rules.save(rules).expect("set work root");
    let (start, _) = qizhi_desktop_lib::commands::today::current_day_bounds();
    for name in ["测试测试1124.docx", "周报.docx"] {
        let path = work_root.join(name);
        fs::write(&path, b"test").expect("write fixture");
        fixture
            .state
            .database
            .files()
            .upsert(&FileRecordInput {
                canonical_path: path.to_string_lossy().into_owned(),
                file_identity: name.to_owned(),
                modified_at_utc_ms: start + 10,
                size_bytes: 4,
                source: "本机 NTFS 索引".to_owned(),
            })
            .expect("index fixture");
    }

    for (search, expected) in [("测试", "测试测试1124.docx"), ("周*.docx", "周报.docx")] {
        let page = query_workspace(
            &fixture.state,
            WorkspaceQueryInput {
                search: search.to_owned(),
                ..query_input()
            },
        )
        .expect("search indexed work files");
        assert_eq!(page.total_file_count, 1);
        assert_eq!(page.entries.len(), 1);
        assert_eq!(page.entries[0].name, expected);
    }
}

#[test]
fn selection_rechecks_deleted_and_newly_excluded_files() {
    let fixture = fixture();
    let root = query_workspace(&fixture.state, query_input()).expect("root query");
    let parent = &root.entries[0];

    fs::remove_file(fixture.root.path().join("ProjectA/src/one.md")).expect("delete fixture");
    let mut rules = fixture.state.scan_rules.get().expect("rules");
    rules.custom_exclusions = vec![
        fixture
            .root
            .path()
            .join("ProjectA/src")
            .to_string_lossy()
            .to_string(),
    ];
    fixture
        .state
        .scan_rules
        .save(rules)
        .expect("save exclusion");

    let selected = resolve_workspace_selection(
        &fixture.state,
        WorkspaceSelectionInput {
            query_id: root.query_id,
            file_ids: vec![],
            directory_ids: vec![parent.id.clone()],
        },
    )
    .expect("safe empty selection");
    assert!(selected.file_ids.is_empty());
    assert_eq!(selected.file_count, 0);
}

#[test]
fn unknown_and_expired_queries_are_rejected() {
    let fixture = fixture();
    assert!(expand_workspace_query(&fixture.state, "missing", "missing", 0).is_err());

    let store = WorkspaceQueryStore::with_limits(8, Duration::from_millis(20));
    let state = AppState {
        workspace_queries: store,
        ..fixture.state.clone()
    };
    let page = query_workspace(&state, query_input()).expect("create expiring query");
    std::thread::sleep(Duration::from_millis(30));
    assert!(expand_workspace_query(&state, &page.query_id, "missing", 0).is_err());
}

#[test]
fn opening_paths_never_requires_a_visible_scan_root_node() {
    let fixture = fixture();
    let root = query_workspace(&fixture.state, query_input()).expect("root query");
    assert!(
        root.entries
            .iter()
            .all(|entry| Path::new(&entry.canonical_path) != fixture.root.path())
    );
}

#[test]
fn folded_documents_are_discovered_for_value_evaluation() {
    let fixture = fixture();
    let root = query_workspace(&fixture.state, query_input()).expect("root query");
    assert_eq!(
        root.entries.len(),
        1,
        "documents are folded into a directory"
    );

    let candidates = workspace_evaluation_candidate_ids(&fixture.state, &root.query_id)
        .expect("evaluation candidates");
    assert_eq!(candidates.len(), 3);
}
