use chrono::{Datelike, Local, TimeZone};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::State;

use crate::{
    app_state::AppState,
    contracts::{FileRecord, LocalDayRange},
    file_index::resolved_size_bytes,
    scan::{
        configuration::ScanRules,
        file_filter::{FileCategory, FileTypeFilter},
        policy::{AllowedRoot, ScanPolicy, active_roots, display_path, live_scan_roots},
        progress::TodayScanStatus,
    },
    system::explorer::{ExplorerLauncher, SystemProcessLauncher},
    today_workspace::{
        WorkspaceBuildInput, WorkspaceCategory, WorkspacePage, WorkspaceSort, WorkspaceTree,
    },
};

#[cfg(any(not(target_os = "macos"), test))]
use crate::database::{AppError, repositories::FileRepository};
#[cfg(target_os = "macos")]
use crate::file_index::macos::{MacRootCoverage, MacRootState};
#[cfg(windows)]
use crate::file_index::recovery::store_snapshot;
#[cfg(not(target_os = "macos"))]
use crate::file_index::{IndexPeriod, IndexRefresh};
#[cfg(not(any(windows, target_os = "macos")))]
fn store_snapshot(
    files: &FileRepository,
    request: &IndexRefresh<'_>,
    snapshot: crate::file_index::IndexSnapshot,
) -> Result<usize, AppError> {
    files.replace_indexed_for_local_day(request.range, &snapshot.records)?;
    Ok(snapshot.records.len())
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WorkspaceScope {
    Today,
    Recent,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceQueryInput {
    pub scope: WorkspaceScope,
    pub days: Option<u8>,
    pub category: WorkspaceCategory,
    pub search: String,
    pub sort: WorkspaceSort,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSelectionInput {
    pub query_id: String,
    pub file_ids: Vec<i64>,
    pub directory_ids: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSelectionOutput {
    pub file_ids: Vec<i64>,
    pub file_count: usize,
    pub batch_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayFile {
    id: i64,
    canonical_path: String,
    modified_at_utc_ms: i64,
    size_bytes: i64,
    source: String,
    status: &'static str,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayCluster {
    label: String,
    file_ids: Vec<i64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayReady {
    state: &'static str,
    files: Vec<TodayFile>,
    clusters: Vec<TodayCluster>,
    #[cfg(target_os = "macos")]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    coverage: Vec<MacRootCoverage>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayUnavailable {
    state: &'static str,
    pub(crate) remediation: String,
    files: Vec<TodayFile>,
    clusters: Vec<TodayCluster>,
}

fn unavailable(message: impl Into<String>) -> TodayUnavailable {
    TodayUnavailable {
        state: "unavailable",
        remediation: message.into(),
        files: vec![],
        clusters: vec![],
    }
}
pub(crate) type ActiveRules = (Vec<AllowedRoot>, Vec<PathBuf>, Vec<FileCategory>);
pub(crate) fn rules(state: &AppState) -> Result<ActiveRules, TodayUnavailable> {
    let rules = state
        .scan_rules
        .get()
        .map_err(|_| unavailable("无法读取本地扫描规则。"))?;
    let crate::scan::configuration::ScanRules {
        allowed_roots,
        custom_exclusions,
        file_categories,
        ..
    } = rules;
    let exclusions = custom_exclusions
        .into_iter()
        .map(PathBuf::from)
        .collect::<Vec<_>>();
    if allowed_roots.is_empty() {
        return Err(unavailable("请先在设置中添加允许扫描的工作目录。"));
    }
    let roots = live_scan_roots(&allowed_roots, &exclusions)
        .map_err(|_| unavailable("扫描目录无效，请在设置中重新保存。"))?;
    Ok((roots, exclusions, file_categories))
}

fn workspace_day_range(scope: WorkspaceScope, days: Option<u8>) -> LocalDayRange {
    let (start, end) = match scope {
        WorkspaceScope::Today => current_day_bounds(),
        WorkspaceScope::Recent => recent_day_bounds(days.unwrap_or(5)),
    };
    LocalDayRange::new(start, end)
}

#[cfg(target_os = "macos")]
fn macos_workspace_files(
    state: &AppState,
    range: LocalDayRange,
    flush: bool,
) -> Result<(Vec<FileRecord>, Vec<MacRootCoverage>), TodayUnavailable> {
    let _publication = state
        .scan_rules
        .workspace_publication()
        .map_err(|_| unavailable("无法同步扫描规则，请重试。"))?;
    let rules = state
        .scan_rules
        .get()
        .map_err(|_| unavailable("无法读取本地扫描规则。"))?;
    if rules.allowed_roots.is_empty() {
        return Err(unavailable("请先在设置中添加允许扫描的工作目录。"));
    }
    let snapshot = state
        .file_index
        .snapshot(range, flush)
        .map_err(|error| unavailable(error.to_string()))?;
    let filter = FileTypeFilter::new(rules.file_categories.clone());
    let covered = snapshot
        .coverage
        .iter()
        .filter(|root| root.state == MacRootState::Ready)
        .map(|root| root.path.as_str())
        .collect::<Vec<_>>();
    let files = state
        .database
        .files()
        .publish_macos_index(range, &snapshot.records, &filter, &covered)
        .map_err(|_| unavailable("无法更新本地工作文件。"))?;
    Ok((files, snapshot.coverage))
}

#[cfg(target_os = "macos")]
fn macos_today_ready(
    state: &AppState,
    range: LocalDayRange,
    flush: bool,
) -> Result<TodayReady, TodayUnavailable> {
    let (files, coverage) = macos_workspace_files(state, range, flush)?;
    let mut ready = ready_from_files(files);
    ready.coverage = coverage;
    Ok(ready)
}

fn exclude_parent_from_rules(mut rules: ScanRules, file: &FileRecord) -> Result<ScanRules, String> {
    let parent = std::path::Path::new(&file.canonical_path)
        .parent()
        .filter(|path| path.is_absolute())
        .ok_or_else(|| "无法识别该文件所在目录。".to_owned())?;
    let parent = display_path(parent);
    if !rules.custom_exclusions.iter().any(|existing| {
        if cfg!(windows) {
            existing.eq_ignore_ascii_case(&parent)
        } else {
            Path::new(existing) == Path::new(&parent)
        }
    }) {
        rules.custom_exclusions.push(parent);
    }
    Ok(rules)
}

fn configure_indexer_after_rule_change(state: &AppState, rules: &ScanRules) {
    match state.file_index.configure(rules) {
        Ok(()) => state.logger.info(
            "today-index",
            "directory exclusion synchronized to the local index",
        ),
        Err(error) => state.logger.error(
            "today-index",
            &format!("directory exclusion saved locally but index synchronization failed: {error}"),
        ),
    }
}

pub fn current_day_bounds() -> (i64, i64) {
    let now = Local::now();
    let today = now.date_naive();
    let start = Local
        .with_ymd_and_hms(today.year(), today.month(), today.day(), 0, 0, 0)
        .earliest()
        .expect("local midnight is representable");
    let tomorrow = today.succ_opt().expect("tomorrow is representable");
    let end = Local
        .with_ymd_and_hms(tomorrow.year(), tomorrow.month(), tomorrow.day(), 0, 0, 0)
        .earliest()
        .expect("next local midnight is representable");
    (start.timestamp_millis(), end.timestamp_millis())
}

fn recent_day_bounds(days: u8) -> (i64, i64) {
    recent_day_bounds_at(Local::now().date_naive(), days)
}

fn recent_day_bounds_at(today: chrono::NaiveDate, days: u8) -> (i64, i64) {
    let start = today
        .checked_sub_days(chrono::Days::new(u64::from(days.clamp(1, 5))))
        .expect("past local calendar day");
    let midnight = |date: chrono::NaiveDate| {
        Local
            .with_ymd_and_hms(date.year(), date.month(), date.day(), 0, 0, 0)
            .earliest()
            .expect("local midnight is representable")
            .timestamp_millis()
    };
    (midnight(start), midnight(today))
}

#[cfg(test)]
fn bounds() -> (i64, i64) {
    current_day_bounds()
}
fn refresh(state: &AppState) -> Result<TodayReady, TodayUnavailable> {
    if !state.today_scan_progress.start() {
        return Err(unavailable("已有今日扫描正在进行，请等待它完成。"));
    }
    state
        .logger
        .info("today-index", "today file index synchronization started");
    #[cfg(target_os = "macos")]
    let result = {
        let (start, end) = current_day_bounds();
        macos_today_ready(state, LocalDayRange::new(start, end), true)
    };
    #[cfg(not(target_os = "macos"))]
    let result: Result<TodayReady, TodayUnavailable> = (|| {
        let (roots, exclusions, file_categories) = rules(state)?;
        let (start, end) = current_day_bounds();
        if roots.is_empty() {
            state
                .database
                .files()
                .replace_indexed_for_local_day(LocalDayRange::new(start, end), &[])
                .map_err(|_| unavailable("无法更新本地 NTFS 索引结果。"))?;
            return cached_snapshot_for_range(
                state.database.files(),
                start,
                end,
                &FileTypeFilter::new(file_categories),
                &ScanPolicy::for_roots(exclusions, roots),
            )
            .map_err(|_| unavailable("无法读取本地 NTFS 索引结果。"));
        }
        let range = LocalDayRange::new(start, end);
        let request = IndexRefresh {
            period: IndexPeriod::Today,
            range,
            roots: &roots,
            exclusions: &exclusions,
            categories: &file_categories,
        };
        let snapshot = state
            .file_index
            .refresh_range(request)
            .map_err(|error| unavailable(error.to_string()))?;
        store_snapshot(&state.database.files(), &request, snapshot)
            .map_err(|_| unavailable("无法保存本地 NTFS 索引结果。"))?;
        cached_snapshot_for_range(
            state.database.files(),
            start,
            end,
            &FileTypeFilter::new(file_categories),
            &ScanPolicy::for_roots(exclusions, roots),
        )
        .map_err(|_| unavailable("无法读取本地 NTFS 索引结果。"))
    })();
    match &result {
        Ok(snapshot) => {
            state.today_scan_progress.complete();
            state.logger.info(
                "today-index",
                &format!(
                    "today file index synchronization completed with {} files",
                    snapshot.files.len()
                ),
            );
        }
        Err(error) => {
            state.today_scan_progress.fail(&error.remediation);
            state.logger.error(
                "today-index",
                &format!(
                    "today file index synchronization failed: {}",
                    error.remediation
                ),
            );
        }
    }
    result
}

#[cfg(any(not(target_os = "macos"), test))]
fn cached_snapshot_for_range(
    files: FileRepository,
    start_utc_ms: i64,
    end_utc_ms: i64,
    file_filter: &FileTypeFilter,
    policy: &ScanPolicy,
) -> Result<TodayReady, AppError> {
    let files = files
        .list_for_local_day(LocalDayRange::new(start_utc_ms, end_utc_ms))?
        .into_iter()
        // `本机文件` identifies the retired recursive scanner. Do not surface
        // its stale cache as if it were produced by the NTFS indexer.
        .filter(|file| is_visible_today_file(file, file_filter, policy))
        .collect();
    Ok(ready_from_files(files))
}

pub(crate) fn is_visible_today_file(
    file: &FileRecord,
    file_filter: &FileTypeFilter,
    policy: &ScanPolicy,
) -> bool {
    file.source != "本机文件"
        && file_filter.allows(std::path::Path::new(&file.canonical_path))
        && policy.is_cached_path_allowed(std::path::Path::new(&file.canonical_path))
}

fn ready_from_files(files: Vec<FileRecord>) -> TodayReady {
    let mut groups = BTreeMap::<String, Vec<i64>>::new();
    for file in &files {
        groups.entry(file.source.clone()).or_default().push(file.id);
    }
    TodayReady {
        state: "ready",
        #[cfg(target_os = "macos")]
        coverage: vec![],
        files: files
            .into_iter()
            .map(|file| {
                // Older index snapshots did not contain a size. Enrich them on
                // read so an upgrade fixes the UI immediately, even before the
                // next full index synchronization has completed.
                let size_bytes =
                    resolved_size_bytes(Path::new(&file.canonical_path), Some(file.size_bytes));
                TodayFile {
                    id: file.id,
                    canonical_path: file.canonical_path,
                    modified_at_utc_ms: file.modified_at_utc_ms,
                    size_bytes,
                    source: file.source,
                    status: "待分析",
                }
            })
            .collect(),
        clusters: groups
            .into_iter()
            .map(|(label, file_ids)| TodayCluster { label, file_ids })
            .collect(),
    }
}

pub fn query_workspace(
    state: &AppState,
    input: WorkspaceQueryInput,
) -> Result<WorkspacePage, String> {
    build_workspace_query(state, input, None)
}

fn build_workspace_query(
    state: &AppState,
    input: WorkspaceQueryInput,
    indexed: Option<Vec<FileRecord>>,
) -> Result<WorkspacePage, String> {
    let saved_rules = state
        .scan_rules
        .get()
        .map_err(|_| "无法读取本地扫描规则。".to_owned())?;
    if saved_rules.allowed_roots.is_empty() {
        return Err("请先在设置中添加允许扫描的工作目录。".to_owned());
    }
    let exclusions = saved_rules
        .custom_exclusions
        .iter()
        .map(PathBuf::from)
        .collect::<Vec<_>>();
    let roots = if indexed.is_some() {
        live_scan_roots(&saved_rules.allowed_roots, &exclusions)
    } else {
        active_roots(&saved_rules.allowed_roots, &exclusions)
    }
    .map_err(|_| "扫描目录无效，请在设置中重新保存。".to_owned())?;
    let policy = ScanPolicy::for_roots(exclusions, roots.clone());
    let file_filter = FileTypeFilter::new(saved_rules.file_categories.clone());
    let (records, mut value_statuses) = match indexed {
        Some(records) => {
            // macOS can publish only partially covered roots. Keep its supplied
            // records authoritative rather than reviving other cached paths.
            let statuses = state
                .database
                .value_assessments()
                .list_current_for_files(&records)
                .map_err(|_| "无法读取文件价值评估状态。".to_owned())?
                .into_iter()
                .map(|(file_id, assessment)| (file_id, assessment.status))
                .collect();
            (records, statuses)
        }
        None => state
            .database
            .files()
            .list_workspace_for_local_day(workspace_day_range(input.scope, input.days))
            .map_err(|_| "无法读取本地工作文件索引。".to_owned())?,
    };
    let files = records
        .into_iter()
        .filter(|file| is_visible_today_file(file, &file_filter, &policy))
        .collect::<Vec<_>>();
    let allowed_roots = if roots.is_empty() {
        // With every configured root excluded or unavailable, the active
        // policy above rejects all files. Only the empty tree needs roots.
        saved_rules.allowed_roots.clone()
    } else {
        roots.iter().map(|root| display_path(&root.0)).collect()
    };
    let document_filter = FileTypeFilter::new(vec![FileCategory::Documents]);
    for file in &files {
        if !document_filter.allows(Path::new(&file.canonical_path)) {
            value_statuses.insert(file.id, "unsupported".to_owned());
        }
    }
    let tree = WorkspaceTree::build(WorkspaceBuildInput {
        files,
        allowed_roots,
        threshold: saved_rules.directory_group_threshold,
        category: input.category,
        search: input.search,
        value_statuses,
    })
    .map_err(|_| "无法整理工作文件目录，请检查扫描范围设置。".to_owned())?;
    let query_id = state.workspace_queries.insert(
        tree,
        input.sort,
        cfg!(target_os = "macos").then_some(saved_rules),
    )?;
    page_with_current_scan_rules(state, &query_id, None, 0)
}

pub fn expand_workspace_query(
    state: &AppState,
    query_id: &str,
    directory_id: &str,
    cursor: usize,
) -> Result<WorkspacePage, String> {
    expand_workspace_page(state, query_id, Some(directory_id), cursor)
}

fn expand_workspace_page(
    state: &AppState,
    query_id: &str,
    directory_id: Option<&str>,
    cursor: usize,
) -> Result<WorkspacePage, String> {
    let page = page_with_current_scan_rules(state, query_id, directory_id, cursor)?;
    #[cfg(target_os = "macos")]
    {
        use crate::file_index::macos::can_list_parents;
        use crate::today_workspace::WorkspaceEntryKind;

        let (roots, exclusions, _) = rules(state).map_err(|error| error.remediation)?;
        let policy = ScanPolicy::for_roots(exclusions, roots.clone());
        let mut readable = BTreeMap::new();
        for entry in &page.entries {
            let path = Path::new(&entry.canonical_path);
            if !policy.is_cached_path_allowed(path)
                || !roots.iter().any(|root| {
                    path.starts_with(&root.0) && can_list_parents(path, &root.0, &mut readable)
                })
                || (entry.kind == WorkspaceEntryKind::Directory && std::fs::read_dir(path).is_err())
            {
                return Err("文件夹已无法访问或已被排除，请刷新文件列表。".to_owned());
            }
        }
    }
    Ok(page)
}

fn page_with_current_scan_rules(
    state: &AppState,
    query_id: &str,
    parent_id: Option<&str>,
    cursor: usize,
) -> Result<WorkspacePage, String> {
    #[cfg(target_os = "macos")]
    let current = Some(
        state
            .scan_rules
            .get()
            .map_err(|_| "无法读取本地扫描规则。".to_owned())?,
    );
    #[cfg(not(target_os = "macos"))]
    let current = None::<ScanRules>;
    state
        .workspace_queries
        .page(query_id, parent_id, cursor, current.as_ref())
}

pub fn resolve_workspace_selection(
    state: &AppState,
    input: WorkspaceSelectionInput,
) -> Result<WorkspaceSelectionOutput, String> {
    let candidate_ids =
        state
            .workspace_queries
            .resolve(&input.query_id, &input.file_ids, &input.directory_ids)?;
    let (roots, exclusions, file_categories) = rules(state).map_err(|error| error.remediation)?;
    #[cfg(target_os = "macos")]
    let readable_roots = roots.clone();
    let policy = ScanPolicy::for_roots(exclusions, roots);
    let filter = FileTypeFilter::new(file_categories);
    let repository = state.database.files();
    let mut safe_ids = BTreeSet::new();
    #[cfg(target_os = "macos")]
    let mut readable = BTreeMap::new();
    for file_id in candidate_ids {
        let Some(file) = repository
            .get_by_id(file_id)
            .map_err(|_| "无法重新核对所选文件。".to_owned())?
        else {
            continue;
        };
        let path = Path::new(&file.canonical_path);
        if filter.allows(path) && policy.is_allowed_record(&file) {
            #[cfg(target_os = "macos")]
            if !readable_roots.iter().any(|root| {
                path.starts_with(&root.0)
                    && crate::file_index::macos::can_list_parents(path, &root.0, &mut readable)
            }) {
                continue;
            }
            safe_ids.insert(file.id);
        }
    }
    let file_ids = safe_ids.into_iter().collect::<Vec<_>>();
    Ok(WorkspaceSelectionOutput {
        file_count: file_ids.len(),
        batch_count: file_ids.len().div_ceil(20),
        file_ids,
    })
}

pub fn workspace_directory_path(
    state: &AppState,
    query_id: &str,
    directory_id: &str,
) -> Result<PathBuf, String> {
    let path = PathBuf::from(
        state
            .workspace_queries
            .directory_path(query_id, directory_id)?,
    );
    let (roots, exclusions, _) = rules(state).map_err(|error| error.remediation)?;
    let policy = ScanPolicy::for_roots(exclusions, roots);
    if !policy.is_allowed_directory(&path) {
        return Err("该目录已不存在或已被排除，请刷新列表。".to_owned());
    }
    Ok(path)
}

/// The Windows tree view reads paged queries directly. Do not build or send a
/// second copy of every file (and its clusters) just to signal completion.
#[tauri::command]
pub async fn sync_workspace_index(
    state: State<'_, AppState>,
    scope: WorkspaceScope,
    preview: tauri::ipc::Channel<usize>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = (state, scope, preview);
        Err("此平台使用工作目录快照。".to_owned())
    }
    #[cfg(windows)]
    {
        let state = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            let (roots, exclusions, categories) =
                rules(&state).map_err(|error| error.remediation)?;
            let range = workspace_day_range(scope, Some(5));
            let files = state.database.files();
            let save_error = |_| "无法保存本地 NTFS 索引结果。".to_owned();
            if roots.is_empty() {
                return files
                    .replace_indexed_for_local_day(range, &[])
                    .map_err(save_error);
            }
            let request = IndexRefresh {
                period: match scope {
                    WorkspaceScope::Today => IndexPeriod::Today,
                    WorkspaceScope::Recent => IndexPeriod::Recent,
                },
                range,
                roots: &roots,
                exclusions: &exclusions,
                categories: &categories,
            };
            let cold = !files
                .has_cached_index(range)
                .map_err(|_| "无法读取本地 NTFS 索引。".to_owned())?;
            state.logger.info(
                "today-index",
                &format!("synchronizing {scope:?} workspace, cold={cold}"),
            );
            let restored = if cold {
                crate::file_index::recovery::preview_verified(&files, &request).unwrap_or_default()
            } else {
                0
            };
            if restored > 0 {
                let _ = preview.send(restored);
            }
            let result = if cold && restored == 0 {
                state.file_index.refresh_with_preview(request, |partial| {
                    let added = files
                        .publish_index_preview(range, &partial.records)
                        .unwrap_or_default();
                    if added > 0 {
                        let _ = preview.send(added);
                    }
                })
            } else {
                state.file_index.refresh_range(request)
            };
            let snapshot = result.map_err(|error| {
                state.logger.error("today-index", &error.to_string());
                error.to_string()
            })?;
            let observed = snapshot.records.len();
            let total = store_snapshot(&files, &request, snapshot).map_err(save_error)?;
            state.logger.info(
                "today-index",
                &format!(
                    "synchronized {scope:?} workspace, {total} files ({observed} from service)"
                ),
            );
            Ok(())
        })
        .await
        .map_err(|_| "更新本地索引时发生意外错误。".to_owned())?
    }
}

#[tauri::command]
pub async fn query_today_workspace(
    state: State<'_, AppState>,
    input: WorkspaceQueryInput,
) -> Result<WorkspacePage, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let range = workspace_day_range(input.scope, input.days);
            let (files, _) =
                macos_workspace_files(&state, range, false).map_err(|error| error.remediation)?;
            build_workspace_query(&state, input, Some(files))
        }
        #[cfg(not(target_os = "macos"))]
        query_workspace(&state, input)
    })
    .await
    .map_err(|_| "整理工作文件时发生意外错误。".to_owned())?
}

#[tauri::command]
pub async fn expand_today_workspace(
    state: State<'_, AppState>,
    query_id: String,
    directory_id: Option<String>,
    cursor: usize,
) -> Result<WorkspacePage, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        expand_workspace_page(&state, &query_id, directory_id.as_deref(), cursor)
    })
    .await
    .map_err(|_| "无法展开工作文件目录。".to_owned())?
}

#[tauri::command]
pub fn resolve_today_workspace_selection(
    state: State<'_, AppState>,
    input: WorkspaceSelectionInput,
) -> Result<WorkspaceSelectionOutput, String> {
    resolve_workspace_selection(&state, input)
}

#[tauri::command]
pub fn open_today_workspace_directory(
    state: State<'_, AppState>,
    query_id: String,
    directory_id: String,
) -> Result<(), String> {
    let path = workspace_directory_path(&state, &query_id, &directory_id)?;
    launcher(&state)?
        .open_directory_path(&path)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub async fn get_today_snapshot(
    state: State<'_, AppState>,
) -> Result<TodayReady, TodayUnavailable> {
    let (start, end) = current_day_bounds();
    #[cfg(target_os = "macos")]
    {
        let state = state.inner().clone();
        tauri::async_runtime::spawn_blocking(move || {
            macos_today_ready(&state, LocalDayRange::new(start, end), false)
        })
        .await
        .map_err(|_| unavailable("读取今日文件时发生意外错误。"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let (roots, exclusions, file_categories) = rules(&state)?;
        let file_filter = FileTypeFilter::new(file_categories);
        let policy = ScanPolicy::for_roots(exclusions, roots);
        cached_snapshot_for_range(state.database.files(), start, end, &file_filter, &policy)
            .map_err(|_| unavailable("无法读取已发现的今日文件。"))
    }
}

#[tauri::command]
pub async fn get_recent_snapshot(
    state: State<'_, AppState>,
    days: u8,
) -> Result<TodayReady, TodayUnavailable> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || recent_snapshot(&state, days))
        .await
        .map_err(|_| unavailable("读取过去文件时发生意外错误。"))?
}

fn recent_snapshot(state: &AppState, days: u8) -> Result<TodayReady, TodayUnavailable> {
    state.logger.info(
        "today-index",
        &format!("past file index synchronization started for {days} days"),
    );
    #[cfg(target_os = "macos")]
    let result = {
        let (start, end) = recent_day_bounds(days);
        macos_today_ready(state, LocalDayRange::new(start, end), true)
    };
    #[cfg(not(target_os = "macos"))]
    let result = (|| {
        let (roots, exclusions, file_categories) = rules(state)?;
        let (start, end) = recent_day_bounds(days);
        let range = LocalDayRange::new(start, end);
        let request = IndexRefresh {
            period: IndexPeriod::Recent,
            range,
            roots: &roots,
            exclusions: &exclusions,
            categories: &file_categories,
        };
        let snapshot = state
            .file_index
            .refresh_range(request)
            .map_err(|error| unavailable(error.to_string()))?;
        store_snapshot(&state.database.files(), &request, snapshot)
            .map_err(|_| unavailable("无法保存过去的本地 NTFS 索引结果。"))?;
        cached_snapshot_for_range(
            state.database.files(),
            start,
            end,
            &FileTypeFilter::new(file_categories),
            &ScanPolicy::for_roots(exclusions, roots),
        )
        .map_err(|_| unavailable("无法读取过去的本地 NTFS 索引结果。"))
    })();
    match &result {
        Ok(snapshot) => state.logger.info(
            "today-index",
            &format!(
                "past file index synchronization completed with {} files",
                snapshot.files.len()
            ),
        ),
        Err(error) => state.logger.error(
            "today-index",
            &format!(
                "past file index synchronization failed: {}",
                error.remediation
            ),
        ),
    }
    result
}
#[tauri::command]
pub fn get_today_scan_status(state: State<'_, AppState>) -> TodayScanStatus {
    state.today_scan_progress.snapshot()
}
#[tauri::command]
pub async fn refresh_today(state: State<'_, AppState>) -> Result<TodayReady, TodayUnavailable> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || refresh(&state))
        .await
        .map_err(|_| unavailable("刷新今日文件时发生意外错误。"))?
}
#[tauri::command]
pub fn reveal_in_explorer(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    launcher(&state)?
        .reveal(id)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub fn open_file(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    launcher(&state)?
        .open(id)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub fn open_file_in_text_editor(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    launcher(&state)?
        .open_in_text_editor(id)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub fn copy_file_to_clipboard(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    launcher(&state)?
        .copy_to_clipboard(id)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub fn delete_file(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    launcher(&state)?
        .delete(id)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub async fn exclude_file_directory(
    state: State<'_, AppState>,
    id: i64,
) -> Result<TodayReady, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let file = state
            .database
            .files()
            .get_by_id(id)
            .map_err(|_| "无法读取所选文件。".to_owned())?
            .ok_or_else(|| "所选文件已不在今日列表中。".to_owned())?;
        let (roots, exclusions, _) = rules(&state).map_err(|error| error.remediation)?;
        if !ScanPolicy::for_roots(exclusions, roots)
            .is_cached_path_allowed(std::path::Path::new(&file.canonical_path))
        {
            return Err("该文件已不在允许扫描范围内，无法更新屏蔽目录。".to_owned());
        }
        let saved = state
            .scan_rules
            .get()
            .map_err(|_| "无法读取扫描规则。".to_owned())
            .and_then(|rules| exclude_parent_from_rules(rules, &file))
            .and_then(|rules| {
                state
                    .scan_rules
                    .save(rules)
                    .map_err(|_| "无法保存屏蔽目录。".to_owned())
            })?;
        #[cfg(target_os = "macos")]
        {
            configure_indexer_after_rule_change(&state, &saved);
            let (start, end) = current_day_bounds();
            macos_today_ready(&state, LocalDayRange::new(start, end), false)
                .map_err(|error| error.remediation)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let (start, end) = current_day_bounds();
            let exclusions = saved
                .custom_exclusions
                .iter()
                .map(PathBuf::from)
                .collect::<Vec<_>>();
            let roots = active_roots(&saved.allowed_roots, &exclusions)
                .map_err(|_| "保存的扫描目录无效，请在设置中重新保存。".to_owned())?;
            let snapshot = cached_snapshot_for_range(
                state.database.files(),
                start,
                end,
                &FileTypeFilter::new(saved.file_categories.clone()),
                &ScanPolicy::for_roots(exclusions, roots),
            )
            .map_err(|_| "屏蔽目录后无法刷新今日列表。".to_owned())?;
            let sync_state = state.clone();
            std::thread::spawn(move || configure_indexer_after_rule_change(&sync_state, &saved));
            Ok(snapshot)
        }
    })
    .await
    .map_err(|_| "屏蔽目录时发生意外错误。".to_owned())?
}

fn launcher(state: &AppState) -> Result<ExplorerLauncher, String> {
    let (roots, exclusions, _) = rules(state).map_err(|value| value.remediation)?;
    Ok(ExplorerLauncher::new(
        state.database.files(),
        ScanPolicy::for_roots(exclusions, roots),
        Arc::new(SystemProcessLauncher),
    ))
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use chrono::{Local, TimeZone, Timelike};

    use crate::{
        contracts::{FileRecord, FileRecordInput},
        database::Database,
        scan::{configuration::ScanRules, file_filter::FileTypeFilter, policy::ScanPolicy},
    };

    use super::{
        bounds, cached_snapshot_for_range, exclude_parent_from_rules, ready_from_files,
        resolved_size_bytes,
    };

    fn test_work_path(path: &str) -> String {
        if cfg!(windows) {
            format!(r"D:\work{}", path.replace('/', "\\"))
        } else {
            format!("/Users/test/work{path}")
        }
    }

    #[test]
    fn resolves_missing_ntfs_size_from_file_metadata() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("qizhi-size-{nonce}.txt"));
        std::fs::write(&path, b"qizhi-size").expect("write fixture");

        assert_eq!(resolved_size_bytes(&path, None), 10);

        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn uses_local_calendar_midnights_for_today() {
        let (start, end) = bounds();
        let start = Local
            .timestamp_millis_opt(start)
            .single()
            .expect("valid local start");
        let end = Local
            .timestamp_millis_opt(end)
            .single()
            .expect("valid local end");
        assert_eq!((start.hour(), start.minute(), start.second()), (0, 0, 0));
        assert_eq!((end.hour(), end.minute(), end.second()), (0, 0, 0));
        assert!(end > start);
    }

    #[test]
    fn past_range_uses_calendar_midnight_across_daylight_saving() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 3, 9).unwrap();
        let (start, end) = super::recent_day_bounds_at(today, 1);
        let start = Local.timestamp_millis_opt(start).single().unwrap();
        let end = Local.timestamp_millis_opt(end).single().unwrap();
        assert_eq!(start.date_naive(), today.pred_opt().unwrap());
        assert_eq!(end.date_naive(), today);
        assert_eq!((start.hour(), end.hour()), (0, 0));
    }

    #[test]
    fn past_range_covers_at_most_five_completed_dates_across_new_year() {
        let today = chrono::NaiveDate::from_ymd_opt(2027, 1, 3).unwrap();
        for (days, first) in [(0, "2027-01-02"), (5, "2026-12-29"), (9, "2026-12-29")] {
            let (start, end) = super::recent_day_bounds_at(today, days);
            let first = first.parse::<chrono::NaiveDate>().unwrap();
            let start = Local.timestamp_millis_opt(start).single().unwrap();
            let end = Local.timestamp_millis_opt(end).single().unwrap();
            assert_eq!(start.naive_local(), first.and_hms_opt(0, 0, 0).unwrap());
            assert_eq!(end.naive_local(), today.and_hms_opt(0, 0, 0).unwrap());
        }
    }

    #[test]
    fn an_empty_index_result_is_a_ready_empty_snapshot() {
        let snapshot = ready_from_files(Vec::new());

        assert_eq!(snapshot.state, "ready");
        assert!(snapshot.files.is_empty());
        assert!(snapshot.clusters.is_empty());
    }

    #[test]
    fn cached_snapshot_returns_persisted_today_records_without_discovery() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("qizhi-today-cache-{nonce}.sqlite"));
        let database = Database::open(&path).expect("database opens");
        let (start, end) = bounds();
        database
            .files()
            .upsert(&FileRecordInput {
                canonical_path: test_work_path("/today.txt"),
                file_identity: "today-file".to_owned(),
                modified_at_utc_ms: start + 1,
                size_bytes: 12,
                source: "本机 NTFS 索引".to_owned(),
            })
            .expect("persist today file");

        let snapshot = cached_snapshot_for_range(
            database.files(),
            start,
            end,
            &FileTypeFilter::default(),
            &ScanPolicy::new(vec![]),
        )
        .expect("read persisted snapshot");

        assert_eq!(snapshot.files.len(), 1);
        assert_eq!(
            snapshot.files[0].canonical_path,
            test_work_path("/today.txt")
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn cached_snapshot_hides_binary_files_saved_before_a_type_rule_change() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("qizhi-today-filter-{nonce}.sqlite"));
        let database = Database::open(&path).expect("database opens");
        let (start, end) = bounds();
        for (canonical_path, identity) in [
            (test_work_path("/old.o"), "old-object"),
            (test_work_path("/notes.md"), "notes"),
        ] {
            database
                .files()
                .upsert(&FileRecordInput {
                    canonical_path,
                    file_identity: identity.to_owned(),
                    modified_at_utc_ms: start + 1,
                    size_bytes: 12,
                    source: "本机 NTFS 索引".to_owned(),
                })
                .expect("persist today file");
        }

        let snapshot = cached_snapshot_for_range(
            database.files(),
            start,
            end,
            &FileTypeFilter::default(),
            &ScanPolicy::new(vec![]),
        )
        .expect("read persisted snapshot");

        assert_eq!(snapshot.files.len(), 1);
        assert_eq!(
            snapshot.files[0].canonical_path,
            test_work_path("/notes.md")
        );
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn cached_snapshot_hides_legacy_recursive_scan_records() {
        let database = Database::open(std::path::Path::new(":memory:")).expect("database");
        let (start, end) = bounds();
        let repository = database.files();
        for (path, identity, source) in [
            (test_work_path("/legacy.md"), "legacy", "本机文件"),
            (test_work_path("/indexed.md"), "indexed", "本机 NTFS 索引"),
        ] {
            repository
                .upsert(&FileRecordInput {
                    canonical_path: path,
                    file_identity: identity.to_owned(),
                    modified_at_utc_ms: start + 1,
                    size_bytes: 12,
                    source: source.to_owned(),
                })
                .expect("persist cached record");
        }

        let snapshot = cached_snapshot_for_range(
            repository,
            start,
            end,
            &FileTypeFilter::default(),
            &ScanPolicy::new(vec![]),
        )
        .expect("read persisted snapshot");

        assert_eq!(snapshot.files.len(), 1);
        assert_eq!(
            snapshot.files[0].canonical_path,
            test_work_path("/indexed.md")
        );
    }

    #[test]
    fn cached_snapshot_hides_records_inside_a_newly_excluded_directory() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("qizhi-exclusion-{nonce}"));
        let excluded = root.join("private");
        std::fs::create_dir_all(&excluded).expect("create excluded directory");
        let file = excluded.join("notes.md");
        std::fs::write(&file, b"private notes").expect("write test file");
        let database = Database::open(std::path::Path::new(":memory:")).expect("database");
        let (start, end) = bounds();
        database
            .files()
            .upsert(&FileRecordInput {
                canonical_path: file.to_string_lossy().to_string(),
                file_identity: "private-notes".to_owned(),
                modified_at_utc_ms: start + 1,
                size_bytes: 13,
                source: "本机文件".to_owned(),
            })
            .expect("persist today file");

        let snapshot = cached_snapshot_for_range(
            database.files(),
            start,
            end,
            &FileTypeFilter::default(),
            &ScanPolicy::new(vec![excluded]),
        )
        .expect("read persisted snapshot");

        assert!(snapshot.files.is_empty());
        let _ = std::fs::remove_file(file);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn excludes_the_selected_file_parent_from_the_cached_today_snapshot() {
        let database = Database::open(std::path::Path::new(":memory:")).expect("database");
        let (start, end) = bounds();
        let repository = database.files();
        for (canonical_path, identity) in [
            (test_work_path("/private/notes.md"), "private-notes"),
            (test_work_path("/shared/plan.md"), "shared-plan"),
        ] {
            repository
                .upsert(&FileRecordInput {
                    canonical_path,
                    file_identity: identity.to_owned(),
                    modified_at_utc_ms: start + 1,
                    size_bytes: 12,
                    source: "本机 NTFS 索引".to_owned(),
                })
                .expect("persist today file");
        }
        let selected = repository
            .get_by_identity(&test_work_path("/private/notes.md"), "private-notes")
            .expect("read selected file")
            .expect("selected file exists");
        let rules = exclude_parent_from_rules(
            ScanRules {
                allowed_roots: vec![test_work_path("")],
                custom_exclusions: vec![],
                file_categories: vec![],
                directory_group_threshold: 5,
            },
            &FileRecord {
                id: selected.id,
                canonical_path: selected.canonical_path,
                file_identity: selected.file_identity,
                modified_at_utc_ms: selected.modified_at_utc_ms,
                size_bytes: selected.size_bytes,
                source: selected.source,
            },
        )
        .expect("selected parent is excluded");
        let snapshot = cached_snapshot_for_range(
            repository,
            start,
            end,
            &FileTypeFilter::default(),
            &ScanPolicy::new(
                rules
                    .custom_exclusions
                    .iter()
                    .map(std::path::PathBuf::from)
                    .collect(),
            ),
        )
        .expect("filtered cached snapshot");

        assert_eq!(rules.custom_exclusions, vec![test_work_path("/private")]);
        assert_eq!(snapshot.files.len(), 1);
        assert_eq!(
            snapshot.files[0].canonical_path,
            test_work_path("/shared/plan.md")
        );
    }

    #[test]
    fn replacing_today_index_results_removes_legacy_scan_records_only() {
        let database = Database::open(std::path::Path::new(":memory:")).expect("database");
        let (start, end) = bounds();
        let repository = database.files();
        for (path, identity, source) in [
            (test_work_path("/legacy.md"), "legacy", "本机文件"),
            (test_work_path("/history.md"), "history", "浏览历史"),
        ] {
            repository
                .upsert(&FileRecordInput {
                    canonical_path: path,
                    file_identity: identity.to_owned(),
                    modified_at_utc_ms: start + 1,
                    size_bytes: 12,
                    source: source.to_owned(),
                })
                .expect("persist cached record");
        }

        repository
            .replace_indexed_for_local_day(
                crate::contracts::LocalDayRange::new(start, end),
                &[FileRecordInput {
                    canonical_path: test_work_path("/indexed.docx"),
                    file_identity: "ntfs:42".to_owned(),
                    modified_at_utc_ms: start + 2,
                    size_bytes: 24,
                    source: "本机 NTFS 索引".to_owned(),
                }],
            )
            .expect("replace local index records");

        let records = repository
            .list_for_local_day(crate::contracts::LocalDayRange::new(start, end))
            .expect("read records");
        assert_eq!(records.len(), 2);
        assert!(
            records
                .iter()
                .any(|record| record.canonical_path == test_work_path("/indexed.docx"))
        );
        assert!(
            records
                .iter()
                .any(|record| record.canonical_path == test_work_path("/history.md"))
        );
        assert!(
            !records
                .iter()
                .any(|record| record.canonical_path == test_work_path("/legacy.md"))
        );
    }
}
