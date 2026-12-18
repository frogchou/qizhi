pub mod app_state;
pub mod basket;
pub mod codex;
pub mod commands;
pub mod config;
pub mod contracts;
pub mod database;
pub mod factory;
pub mod file_index;
pub mod jev;
pub mod knowledge_selection;
pub mod network;
pub mod ntfs;
pub mod openai;
mod pdf;
pub mod ragflow;
pub mod scan;
pub mod system;
pub mod telemetry;
pub mod today_workspace;
use tauri::Manager;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir().expect("app data directory");
            std::fs::create_dir_all(&data_dir).expect("create app data directory");
            let database =
                database::Database::open(&data_dir.join("qizhi.db")).expect("open local database");
            let scan_rules = scan::configuration::ScanRuleStore::open(
                &data_dir.join("scan-rules.json"),
                scan::configuration::ScanRules::defaults_for_current_user(),
            )
            .expect("open scan rules");
            let project_files = codex::CodexProjectFiles::new(data_dir.join("codex-projects"));
            let workspace_queries = today_workspace::WorkspaceQueryStore::new();
            let knowledge_selections = knowledge_selection::KnowledgeSelectionStore::default();
            let codex_handoffs = codex::CodexHandoffService::new(
                database.clone(),
                project_files.clone(),
                workspace_queries.clone(),
                scan_rules.clone(),
                codex::CodexHandoffPreparationStore::new(),
            );
            let _ = codex_handoffs.recover();
            let recovery_now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis() as i64)
                .unwrap_or(0);
            let _ = database
                .codex()
                .recover_interrupted_artifact_uploads(recovery_now);
            let codex_runtime = codex::CodexRuntime::new(database.clone(), project_files);
            app.manage(factory::FactoryBridge::new(database.clone())?);
            let basket = basket::Basket::new(database.clone(), data_dir.join("material-basket"));
            let _ = basket.purge_orphans();
            app.manage(basket);
            #[cfg(target_os = "macos")]
            let index = file_index::WorkspaceFileIndex::open(&data_dir, scan_rules.clone());
            #[cfg(not(target_os = "macos"))]
            let index = file_index::WorkspaceFileIndex::default();
            app.manage(app_state::AppState {
                database,
                scan_rules,
                file_index: index,
                today_scan_progress: scan::progress::TodayScanProgress::new(),
                logger: telemetry::AppLogger::new(&data_dir),
                workspace_queries,
                codex_runtime,
                codex_handoffs,
                knowledge_selections,
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if matches!(event, tauri::WindowEvent::Focused(true))
                && let Some(state) = window.try_state::<app_state::AppState>()
            {
                state.file_index.recheck();
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            commands::codex::is_codex_installed,
            commands::codex::get_codex_status,
            commands::codex::refresh_codex_status,
            commands::codex::list_codex_models,
            commands::codex::get_codex_preferences,
            commands::codex::save_codex_preferences,
            commands::codex::get_codex_executable_path,
            commands::codex::save_codex_executable_path,
            commands::codex::list_codex_projects,
            commands::codex::create_codex_project,
            commands::codex::rename_codex_project,
            commands::codex::archive_codex_project,
            commands::codex::list_codex_conversations,
            commands::codex::create_codex_conversation,
            commands::codex::rename_codex_conversation,
            commands::codex::archive_codex_conversation,
            commands::codex::read_codex_conversation,
            commands::codex::list_codex_materials,
            commands::codex::inspect_codex_material_sources,
            commands::codex::refresh_codex_material,
            commands::codex::reveal_codex_material_source,
            commands::codex::import_codex_materials,
            commands::codex::remove_codex_material,
            commands::codex::list_codex_artifacts,
            commands::codex::open_codex_artifact,
            commands::codex::reveal_codex_artifact,
            commands::codex::export_codex_artifact,
            commands::codex::start_codex_turn,
            commands::codex::interrupt_codex_turn,
            commands::codex::resolve_codex_approval,
            commands::codex_artifacts::upload_codex_artifact,
            commands::codex_artifacts::list_codex_artifact_uploads,
            commands::codex_handoff::prepare_codex_handoff,
            commands::codex_handoff::commit_codex_handoff,
            commands::codex_handoff::list_pending_codex_handoffs,
            commands::codex_handoff::dismiss_codex_handoff_item,
            commands::settings::get_settings,
            factory::factory_get_settings,
            factory::factory_save_settings,
            factory::factory_test_connection,
            factory::studio::assembly_get_settings,
            factory::studio::assembly_save_settings,
            factory::studio::assembly_test_connection,
            factory::studio::assembly_request,
            factory::studio::assembly_import_workspace_zip,
            factory::upload::assembly_pick_uploads,
            factory::studio::assembly_download,
            factory::studio::assembly_export_package,
            factory::studio::assembly_import_package,
            factory::factory_request,
            factory::factory_cancel_read,
            factory::factory_download,
            factory::factory_open_download,
            factory::factory_download_transaction_result,
            factory::factory_download_transaction_file,
            factory::factory_preview_png,
            factory::factory_save_skill_file,
            factory::upload::factory_upload_basket_item,
            factory::upload::factory_pick_uploads,
            basket::basket_list,
            basket::basket_add,
            basket::basket_pick_local,
            basket::basket_remove,
            basket::basket_clear,
            basket::basket_attach_codex,
            commands::settings::save_settings,
            commands::settings::test_service_connection,
            commands::model_provider::list_model_providers,
            commands::model_provider::save_model_provider,
            commands::model_provider::test_model_provider,
            commands::model_provider::activate_model_provider,
            commands::model_provider::get_active_model_provider,
            commands::settings::get_ntfs_indexer_status,
            commands::settings::list_scan_rules,
            commands::settings::save_scan_rules,
            commands::today::get_today_snapshot,
            commands::file_search::search_local_files,
            commands::file_search::act_on_search_result,
            commands::today::get_recent_snapshot,
            commands::today::get_today_scan_status,
            commands::today::refresh_today,
            commands::today::sync_workspace_index,
            commands::today::query_today_workspace,
            commands::today::expand_today_workspace,
            commands::today::resolve_today_workspace_selection,
            commands::today::open_today_workspace_directory,
            commands::today::reveal_in_explorer,
            commands::today::open_file,
            commands::today::open_file_in_text_editor,
            commands::today::copy_file_to_clipboard,
            commands::today::delete_file,
            commands::today::exclude_file_directory,
            commands::value::evaluate_today_files,
            commands::value::evaluate_workspace_query,
            commands::value::get_jev_evaluation_enabled,
            commands::value::set_jev_evaluation_enabled,
            commands::value::get_jev_value_policy,
            commands::value::save_jev_value_policy,
            commands::knowledge::list_ragflow_chats,
            commands::knowledge::ask_ragflow_chat,
            commands::knowledge::list_ragflow_datasets,
            commands::knowledge::list_ragflow_agents,
            commands::knowledge::query_ragflow_knowledge,
            commands::knowledge::download_ragflow_document,
            commands::knowledge::upload_today_file,
            commands::summary::get_summary_settings,
            commands::summary::save_summary_settings,
            commands::summary::prepare_work_summary,
            commands::summary::generate_work_summary,
            commands::summary::save_summary_markdown,
            commands::summary::upload_summary_markdown,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
