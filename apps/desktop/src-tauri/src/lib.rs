// 按业务目录存放实现，同时保持 crate 根模块名与 Tauri 命令接口稳定。
#[path = "agent/agent_bridge.rs"]
mod agent_bridge;
#[path = "agent/cli_agent.rs"]
mod cli_agent;
#[path = "agent/prompts.rs"]
mod prompts;

#[path = "browser/browser_clipper.rs"]
mod browser_clipper;
#[path = "browser/browser_manager.rs"]
mod browser_manager;
#[path = "browser/browser_store.rs"]
mod browser_store;

mod development;
mod flow_bridge;
mod graph_bridge;
mod ide;
mod markdown_engine;
mod math_bridge;
mod media_protocol;
mod pdf;
mod search_bridge;
mod sqlite_pool;

#[path = "exams/c_exam_runner.rs"]
mod c_exam_runner;
#[path = "ebook/epub.rs"]
mod epub;
#[path = "exams/epub_exam.rs"]
mod epub_exam;
#[path = "exams/epub_exam_generation.rs"]
mod epub_exam_generation;
#[path = "exams/epub_exam_grading.rs"]
mod epub_exam_grading;
#[path = "ebook/epub_translation.rs"]
mod epub_translation;
#[path = "ebook/zlib_bridge.rs"]
mod zlib_bridge;

#[path = "feed/feed.rs"]
mod feed;
#[path = "feed/feed_asr.rs"]
mod feed_asr;
#[path = "feed/feed_discover.rs"]
mod feed_discover;
#[path = "feed/feed_home.rs"]
mod feed_home;
#[path = "feed/feed_readable.rs"]
mod feed_readable;
#[path = "feed/feed_store.rs"]
mod feed_store;
#[path = "feed/feed_translation.rs"]
mod feed_translation;

#[path = "library/library.rs"]
mod library;
#[path = "library/doc_visuals.rs"]
mod doc_visuals;
#[path = "library/document_pdf.rs"]
mod document_pdf;
#[path = "library/media_resolver.rs"]
mod media_resolver;

#[path = "literature/bibtex.rs"]
mod bibtex;
#[path = "literature/literature.rs"]
mod literature;
#[path = "literature/literature_resolver.rs"]
mod literature_resolver;
#[path = "literature/literature_store.rs"]
mod literature_store;
#[path = "literature/paper_mineru.rs"]
mod paper_mineru;
#[path = "literature/paper_translation.rs"]
mod paper_translation;

#[path = "mindmap/excel.rs"]
mod excel;
#[path = "mindmap/export.rs"]
mod mindmap_export;
#[path = "mindmap/java_runtime.rs"]
mod java_runtime;
#[path = "mindmap/plantuml.rs"]
mod plantuml;
#[path = "mindmap/xmind.rs"]
mod xmind;

#[path = "notebooklm/notebooklm_bridge.rs"]
mod notebooklm_bridge;

#[path = "player/bilibili.rs"]
mod bilibili;
#[path = "player/player.rs"]
mod player;
#[path = "player/player_store.rs"]
mod player_store;
#[path = "player/transcript_refiner.rs"]
mod transcript_refiner;
#[path = "player/youtube.rs"]
mod youtube;
#[path = "player/embedded_mpv.rs"]
mod embedded_mpv;
#[path = "player/youtube_botguard.rs"]
mod youtube_botguard;
#[path = "player/youtube_embed_transcript.rs"]
mod youtube_embed_transcript;
#[path = "player/youtube_eval.rs"]
mod youtube_eval;
#[path = "player/youtube_net.rs"]
mod youtube_net;
#[path = "player/youtube_proxy.rs"]
mod youtube_proxy;
#[path = "player/youtube_transcript.rs"]
mod youtube_transcript;

#[path = "tasks/focus_activity.rs"]
mod focus_activity;
#[path = "tasks/learning_tasks.rs"]
mod learning_tasks;

#[path = "whiteboard/whiteboard_store.rs"]
mod whiteboard_store;

#[path = "system/c_runner.rs"]
mod c_runner;
#[path = "system/codelab_vault.rs"]
mod codelab_vault;
#[path = "system/data_lab.rs"]
mod data_lab;
#[path = "system/data_lab_bridge.rs"]
mod data_lab_bridge;
#[path = "system/eda_bridge.rs"]
mod eda_bridge;
#[path = "system/net_bridge.rs"]
mod net_bridge;
#[path = "system/postgres_service.rs"]
mod postgres_service;
#[path = "system/installer_components.rs"]
mod installer_components;
#[path = "system/packet_capture.rs"]
mod packet_capture;
#[path = "system/python_lab.rs"]
mod python_lab;
#[path = "system/r_lab.rs"]
mod r_lab;
#[path = "system/terminal.rs"]
mod terminal;

use serde::{Deserialize, Serialize};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    youtube_net::apply_webview_proxy_env();
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol(
            "seamind-media",
            media_protocol::handle_wry_request,
        )
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(library::WatcherState::default())
        .manage(terminal::TerminalState::default())
        .manage(python_lab::PythonKernelState::default())
        .manage(r_lab::RKernelState::default())
        .manage(agent_bridge::AgentBridgeState::default())
        .manage(cli_agent::CliAgentState::default())
        .manage(AgentCompletionState::default())
        .manage(youtube::YouTubeJobs::default())
        .manage(embedded_mpv::Sessions::default())
        .manage(youtube_botguard::YouTubeBotGuardState::default())
        .manage(youtube_embed_transcript::YouTubeEmbedTranscriptState::default())
        .manage(youtube_net::YouTubeNet::default())
        .manage(youtube_transcript::TranscriptState::default())
        .manage(feed::FeedDbState::default())
        .manage(feed_asr::FeedAsrState::default())
        .manage(browser_manager::BrowserManagerState::default())
        .manage(browser_clipper::ExternalImageCacheState::default())
        .manage(paper_mineru::MineruState::default())
        .manage(literature::LocalPdfSelections::default())
        .manage(development::NetTraceState::default())
        .manage(development::ProcessSwarmState::default())
        .manage(ide::IdeLspState::default())
        .manage(ide::IdeGitUndoState::default())
        .manage(focus_activity::FocusActivityState::default())
        .manage(eda_bridge::EdaEngineState::default())
        .manage(net_bridge::NetLabEngineState::default())
        .manage(pdf::PdfEngineState::new())
        .manage(graph_bridge::GraphLayoutEngineState::default())
        .manage(search_bridge::UnifiedSearchState::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Ok(cache_root) = app.path().app_cache_dir() {
                app.state::<pdf::PdfEngineState>()
                    .init_with_cache_dir(cache_root.join("pdf-raster-cache"));
            }
            if let Ok(data_root) = app.path().app_data_dir() {
                app.state::<search_bridge::UnifiedSearchState>()
                    .init_with_db_path(data_root.join("seamind-unified-search.sqlite3"));
            }
            app.state::<agent_bridge::AgentBridgeState>()
                .start(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.state::<focus_activity::FocusActivityState>()
                .start(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            has_api_key,
            save_api_key,
            delete_api_key,
            has_provider_api_key,
            save_provider_api_key,
            list_provider_models,
            generate_mindmap,
            excel::parse_excel_workbook,
            xmind::import_xmind_files,
            mindmap_export::write_exported_mindmap_html,
            mindmap_export::open_exported_html_in_browser,
            plantuml::render_plantuml,
            java_runtime::plantuml_install_java_runtime,
            installer_components::installer_get_pending_components,
            installer_components::installer_clear_pending_components,
            summarize_epub_chapters,
            analyze_epub_highlight,
            epub_exam::generate_epub_exam,
            epub_exam_generation::generate_epub_exam_batch,
            c_exam_runner::exam_detect_code_runtimes,
            epub_exam::save_epub_exam,
            epub_exam::list_epub_exams,
            epub_exam::get_epub_exam,
            epub_exam::save_epub_exam_progress,
            epub_exam::restart_epub_exam,
            epub_exam::delete_epub_exam,
            epub_exam_grading::run_epub_exam_code,
            epub_exam_grading::grade_epub_exam_subjective,
            epub_exam_grading::override_epub_exam_grade,
            epub_translation::translate_epub_paragraphs,
            epub_translation::save_epub_chapter_translation,
            epub_translation::get_epub_chapter_translation,
            epub_translation::delete_epub_chapter_translation,
            epub_translation::list_epub_book_translations,
            transcript_refiner::refine_transcript_stage,
            agent_completion,
            agent_completion_cancel,
            agent_bridge::agent_bridge_status,
            agent_bridge::agent_bridge_set_tools,
            agent_bridge::agent_bridge_set_resources,
            agent_bridge::agent_bridge_resolve,
            agent_bridge::agent_bridge_resolve_resource,
            packet_capture::cs408_detect_capture_tools,
            packet_capture::cs408_run_packet_capture,
            eda_bridge::eda_get_presets,
            eda_bridge::eda_sync_project,
            eda_bridge::eda_reset_session,
            eda_bridge::eda_set_input,
            eda_bridge::eda_tick_clock,
            eda_bridge::eda_edit_memory,
            eda_bridge::eda_get_snapshot,
            eda_bridge::eda_analyze_circuit,
            eda_bridge::eda_analyze_truth_table,
            eda_bridge::eda_parse_expression,
            eda_bridge::eda_synthesize_circuit,
            eda_bridge::eda_export_hdl,
            eda_bridge::eda_import_circ,
            net_bridge::net_get_presets,
            net_bridge::net_sync_topology,
            net_bridge::net_reset_session,
            net_bridge::net_update_link,
            net_bridge::net_run_command,
            net_bridge::net_step_events,
            net_bridge::net_run_until_idle,
            net_bridge::net_inspect_node,
            net_bridge::net_export_pcap,
            pdf::pdf_engine_capabilities,
            pdf::pdf_engine_open,
            pdf::pdf_engine_close,
            pdf::pdf_engine_prefetch,
            pdf::pdf_engine_stats,
            pdf::pdf_engine_evict_document,
            math_bridge::math_engine_capabilities,
            math_bridge::math_eval_grid_2d,
            math_bridge::math_build_surface_mesh,
            math_bridge::math_clt_monte_carlo,
            math_bridge::math_integrate_streamlines_3d,
            graph_bridge::graph_layout_sync,
            graph_bridge::graph_layout_step,
            graph_bridge::graph_layout_update_forces,
            graph_bridge::graph_layout_pin,
            graph_bridge::graph_layout_release,
            graph_bridge::graph_layout_dispose,
            search_bridge::search_engine_upsert_batch,
            search_bridge::search_engine_remove_source,
            search_bridge::search_engine_query,
            search_bridge::search_engine_stats,
            flow_bridge::flow_analyze_and_layout,
            flow_bridge::flow_layout_graph,
            markdown_engine::markdown_precompile_latex_batch,
            markdown_engine::markdown_chunk_document,
            epub::import_epub_toc,
            library::library_status,
            library::set_library_root,
            library::search_library,
            library::open_document,
            library::open_graph_file,
            library::read_graph_markdown,
            library::open_epub_book,
            library::open_pdf_book,
            library::open_plantuml_document,
            library::import_epub_book,
            library::import_pdf_book,
            library::save_document,
            document_pdf::print_markdown_pdf,
            doc_visuals::doc_visual_load,
            doc_visuals::doc_visual_save,
            doc_visuals::doc_visual_delete,
            doc_visuals::doc_visual_rename,
            doc_visuals::doc_visual_prepare_runtime_file,
            library::save_plantuml_document,
            library::list_document_versions,
            library::load_document_version,
            library::restore_document_version,
            library::import_html_asset,
            library::save_generated_html_assets,
            library::discard_generated_html_assets,
            library::resolve_html_asset,
            library::import_document_media,
            library::resolve_document_media,
            library::read_document_media_data_url,
            library::save_mindmap_table_asset,
            library::read_mindmap_table_asset,
            library::delete_document,
            library::delete_epub_book,
            library::delete_pdf_book,
            library::delete_plantuml_document,
            library::create_plantuml_document,
            library::create_text_document,
            library::open_text_document,
            library::save_text_document,
            library::delete_text_document,
            library::create_category,
            library::rename_library_folder,
            library::rebuild_library_index,
            library::knowledge_writing_heatmap,
            library::knowledge_writing_day_detail,
            terminal::terminal_start,
            development::development_locations,
            development::development_list_files,
            development::development_read_file,
            development::development_create_category,
            development::dev_process_swarm_snapshot,
            development::dev_process_swarm_kill,
            development::development_copy_reference,
            development::development_list_runs,
            development::development_import_report,
            development::development_read_run,
            development::development_record,
            development::development_save_notebook_run,
            development::development_git_history,
            development::development_git_commit,
            development::development_graph_atlas,
            development::development_graph_constellation,
            development::development_graph_file_symbols,
            development::development_graph_status,
            development::development_graph_index,
            development::development_graph_cancel,
            development::development_graph_slice,
            development::development_graph_search,
            development::development_graph_details,
            development::development_graph_link,
            development::development_graph_overlay,
            development::development_analyze_code_cpg,
            development::development_nettrace_overview,
            development::development_nettrace_trace,
            development::development_nettrace_history_strip,
            development::development_nettrace_add_target,
            development::development_nettrace_remove_target,
            development::development_nettrace_set_paused,
            development::development_nettrace_set_interval,
            development::development_nettrace_reorder_rows,
            development::development_nettrace_toggle_pin,
            development::development_nettrace_compare,
            development::development_nettrace_update_settings,
            development::development_nettrace_set_home,
            development::development_nettrace_export_report,
            development::development_nettrace_save_png,
            development::development_nettrace_clear_history,
            development::development_nettrace_seed_sim_demo,
            development::development_nettrace_ack_alerts,
            ide::ide_list_dir,
            ide::ide_list_all_files,
            ide::ide_read_file,
            ide::ide_write_file,
            ide::ide_create_entry,
            ide::ide_rename_entry,
            ide::ide_delete_entry,
            ide::ide_prune_existing_dirs,
            ide::ide_watch_workspace,
            ide::ide_unwatch_workspace,
            ide::ide_search_workspace,
            ide::ide_git_status,
            ide::ide_git_diff,
            ide::ide_git_diff_parsed,
            ide::ide_git_stage_paths,
            ide::ide_git_unstage_paths,
            ide::ide_git_discard_paths,
            ide::ide_git_apply_patch,
            ide::ide_git_commit,
            ide::ide_git_sync,
            ide::ide_git_session_undo_info,
            ide::ide_git_session_undo,
            ide::ide_git_resolve_conflict,
            ide::ide_git_graph,
            ide::ide_git_commit_detail,
            ide::ide_git_commit_file_diff,
            ide::ide_git_branches,
            ide::ide_git_checkout,
            ide::ide_git_create_branch,
            ide::ide_git_delete_branch,
            ide::ide_git_merge,
            ide::ide_git_cherry_pick,
            ide::ide_git_revert,
            ide::ide_git_reset,
            ide::ide_git_stashes,
            ide::ide_git_stash_push,
            ide::ide_git_stash_apply,
            ide::ide_git_stash_drop,
            ide::ide_git_blame,
            ide::ide_git_worktrees,
            ide::ide_extract_symbols,
            ide::ide_index_project_symbols,
            ide::ide_lsp_detect,
            ide::ide_lsp_sync_document,
            ide::ide_lsp_complete,
            ide::ide_lsp_hover,
            ide::ide_lsp_definition,
            ide::ide_lsp_diagnostics,
            ide::ide_format_document,
            ide::ide_test_detect_toolchains,
            ide::ide_run_static_check,
            ide::ide_run_code_or_test,
            ide::ide_gpu_snapshot,
            ide::ide_gpu_kill_process,
            ide::ide_github_auth_status,
            ide::ide_github_save_token,
            ide::ide_github_clear_token,
            ide::ide_github_overview,
            ide::ide_github_local_remote,
            ide::ide_github_clone_repo,
            ide::ide_github_publish_project,
            ide::ide_github_open_external,
            ide::publish_create_or_bind_repo,
            ide::publish_preview_build,
            ide::publish_item_diff,
            ide::publish_git_inspect,
            ide::publish_git_action,
            ide::publish_sync_now,
            ide::publish_repo_heatmap,
            ide::publish_get_pages_status,
            ide::publish_read_source_preview,
            ide::publish_open_external_url,
            terminal::terminal_detect_shells,
            terminal::terminal_list_wsl_distros,
            terminal::terminal_terminate_wsl_distro,
            terminal::terminal_write,
            terminal::terminal_stage_script,
            terminal::terminal_remove_script,
            terminal::terminal_resize,
            terminal::terminal_close,
            c_runner::c_check_environment,
            c_runner::c_run_code,
            c_runner::c_stage_source_file,
            codelab_vault::codelab_vault_load,
            codelab_vault::codelab_vault_save,
            codelab_vault::codelab_vault_status,
            python_lab::python_kernel_detect_envs,
            python_lab::python_kernel_start,
            python_lab::python_kernel_eval,
            python_lab::python_kernel_reset,
            python_lab::python_kernel_vars,
            python_lab::python_kernel_close,
            r_lab::r_kernel_detect_envs,
            r_lab::r_kernel_start,
            r_lab::r_kernel_eval,
            r_lab::r_kernel_reset,
            r_lab::r_kernel_vars,
            r_lab::r_kernel_close,
            data_lab::data_lab_save_db_password,
            data_lab::data_lab_copy_db_password,
            data_lab::data_lab_delete_db_password,
            data_lab::data_lab_check_pgpass,
            data_lab::data_lab_list_databases,
            data_lab::data_lab_inspect_table_detail,
            data_lab::data_lab_profile_table,
            data_lab::data_lab_cancel_sql,
            data_lab::data_lab_inspect_file,
            data_lab::data_lab_test_connection,
            data_lab::data_lab_create_postgres_database,
            data_lab::data_lab_query_sql,
            postgres_service::data_lab_discover_local_postgres,
            postgres_service::data_lab_start_local_postgres,
            data_lab::data_lab_bus_info,
            data_lab::data_lab_sync_context,
            data_lab::data_lab_write_er_export,
            data_lab::data_lab_open_er_export,
            cli_agent::cli_agent_detect,
            cli_agent::cli_agent_list_models,
            cli_agent::cli_agent_run,
            cli_agent::cli_agent_cancel,
            embedded_mpv::youtube_libmpv_start,
            embedded_mpv::youtube_libmpv_frame,
            embedded_mpv::youtube_libmpv_control,
            embedded_mpv::youtube_libmpv_stop,
            youtube::youtube_playback_capabilities,
            youtube::youtube_resolve_playback,
            youtube::youtube_resolve_playback_with_browser,
            youtube::youtube_cancel,
            youtube::youtube_open_with_mpv,
            youtube::youtube_play_external,
            youtube::youtube_open_media_with_mpv,
            youtube_botguard::youtube_botguard_snapshot,
            youtube_botguard::youtube_botguard_mint,
            youtube_botguard::youtube_botguard_discard,
            youtube_net::youtube_get_settings,
            youtube_net::youtube_set_settings,
            youtube_net::youtube_install_ytdlp,
            youtube_proxy::youtube_proxy_info,
            youtube_transcript::youtube_transcript_list,
            youtube_transcript::youtube_transcript_fetch,
            youtube_embed_transcript::youtube_transcript_embed_fetch,
            youtube_transcript::youtube_transcript_ytdlp_fetch,
            youtube_transcript::youtube_transcript_browser_fetch,
            youtube_eval::youtube_eval_script,
            youtube_eval::youtube_player_cache_get,
            youtube_eval::youtube_player_cache_set,
            bilibili::bilibili_auth_status,
            bilibili::bilibili_auth_qr_generate,
            bilibili::bilibili_auth_qr_poll,
            bilibili::bilibili_auth_logout,
            bilibili::bilibili_resolve_url,
            bilibili::bilibili_video_info,
            bilibili::bilibili_resolve_playback,
            bilibili::bilibili_subtitles_list,
            bilibili::bilibili_subtitle_fetch,
            bilibili::bilibili_channel_videos,
            bilibili::bilibili_channel_collections,
            bilibili::bilibili_collection_videos,
            bilibili::bilibili_followings,
            bilibili::bilibili_comments,
            bilibili::bilibili_comment_replies,
            bilibili::bilibili_search_videos,
            player::player_overview,
            player::player_settings_save,
            player::player_subscribe,
            player::player_unsubscribe,
            player::player_update_channel,
            player::player_import_channels,
            player::player_store_videos,
            player::player_video_items,
            player::player_feed,
            player::player_history,
            player::player_history_remove,
            player::player_history_clear,
            player::player_mark_played,
            player::player_save_progress,
            player::player_watch_state,
            player::player_set_watched,
            player::player_watch_heatmap,
            player::player_watch_day_detail,
            player::player_playlist_create,
            player::player_playlist_rename,
            player::player_playlist_delete,
            player::player_playlist_add,
            player::player_playlist_remove,
            player::player_playlist_toggle,
            player::player_playlist_items,
            player::player_course_save,
            player::player_favorites_snapshot,
            player::player_favorite_category_save,
            player::player_favorite_category_delete,
            player::player_favorite_categories_reorder,
            player::player_favorite_assign,
            player::player_favorite_set_note,
            player::player_learning_path_get,
            player::player_learning_path_save,
            player::player_learning_path_delete,
            player::player_export_backup,
            player::player_import_backup,
            player::player_fetch_feed,
            player::player_clear_channel_errors,
            player::player_fetch_video_info,
            learning_tasks::learning_tasks_snapshot,
            learning_tasks::learning_tasks_habits_snapshot,
            learning_tasks::learning_tasks_habits_save,
            learning_tasks::learning_tasks_habits_set_active,
            learning_tasks::learning_tasks_habits_set_occurrence,
            learning_tasks::learning_tasks_habits_save_category,
            learning_tasks::learning_tasks_habits_delete_category,
            learning_tasks::learning_tasks_habits_delete,
            learning_tasks::learning_tasks_save_plan,
            learning_tasks::learning_tasks_delete_plan,
            learning_tasks::learning_tasks_save_task,
            learning_tasks::learning_tasks_delete_task,
            learning_tasks::learning_tasks_import_plan,
            learning_tasks::learning_tasks_sync_plan,
            learning_tasks::learning_tasks_archive_done,
            learning_tasks::learning_tasks_unarchive_task,
            learning_tasks::learning_tasks_archive_task,
            learning_tasks::learning_tasks_save_tag,
            learning_tasks::learning_tasks_delete_tag,
            learning_tasks::learning_tasks_record_time_log,
            learning_tasks::learning_tasks_worklog,
            learning_tasks::learning_tasks_reorder,
            focus_activity::focus_record_session,
            focus_activity::focus_heatmap,
            focus_activity::focus_lock_start,
            focus_activity::focus_lock_stop,
            focus_activity::focus_lock_status,
            focus_activity::focus_set_session_active,
            focus_activity::focus_whitelist_list,
            focus_activity::focus_whitelist_save,
            focus_activity::focus_whitelist_delete,
            focus_activity::activity_usage_summary,
            focus_activity::activity_tracker_status,
            focus_activity::activity_tracker_save_settings,
            focus_activity::activity_usage_clear,
            zlib_bridge::zlib_check_environment,
            zlib_bridge::zlib_get_profile,
            zlib_bridge::zlib_doctor,
            zlib_bridge::zlib_switch_domain,
            zlib_bridge::zlib_login,
            zlib_bridge::zlib_logout,
            zlib_bridge::zlib_search,
            zlib_bridge::zlib_download_book,
            notebooklm_bridge::notebooklm_get_environment,
            notebooklm_bridge::notebooklm_launch_login,
            notebooklm_bridge::notebooklm_import_cookies,
            notebooklm_bridge::notebooklm_login_cdp,
            notebooklm_bridge::notebooklm_list_notebooks,
            notebooklm_bridge::notebooklm_create_notebook,
            notebooklm_bridge::notebooklm_list_sources,
            notebooklm_bridge::notebooklm_source_content,
            notebooklm_bridge::notebooklm_add_source_file,
            notebooklm_bridge::notebooklm_add_source_url,
            notebooklm_bridge::notebooklm_export_epub_source,
            notebooklm_bridge::notebooklm_export_markdown_source,
            notebooklm_bridge::notebooklm_query,
            notebooklm_bridge::notebooklm_describe_notebook,
            notebooklm_bridge::notebooklm_list_notes,
            notebooklm_bridge::notebooklm_create_note,
            notebooklm_bridge::notebooklm_start_research,
            notebooklm_bridge::notebooklm_list_artifacts,
            notebooklm_bridge::notebooklm_create_artifact,
            notebooklm_bridge::notebooklm_download_artifact,
            notebooklm_bridge::notebooklm_get_mcp_config,
            literature::literature_overview,
            literature::literature_list,
            literature::literature_get,
            literature::literature_save,
            literature::literature_delete,
            literature::literature_batch_delete,
            literature::literature_update_read_status,
            literature::literature_update_rating,
            literature::literature_update_notes,
            literature::literature_attach_pdf,
            literature::literature_select_local_pdfs,
            literature::literature_import_local_pdfs,
            literature::literature_discard_pdf_selection,
            literature::literature_download_arxiv_pdf,
            literature::literature_acquire_pdf,
            literature::literature_cancel_pdf,
            literature::literature_pdf_source,
            literature::literature_pdf_attempt,
            literature::literature_open_pdf,
            literature::literature_list_annotations,
            literature::literature_save_annotation,
            literature::literature_delete_annotation,
            literature::literature_get_reading_progress,
            literature::literature_save_reading_progress,
            literature::literature_list_collections,
            literature::literature_change_collection_membership,
            literature::literature_save_collection,
            literature::literature_delete_collection,
            literature::literature_fetch_doi,
            literature::literature_fetch_arxiv,
            literature::literature_search,
            literature::literature_ai_discover,
            literature::literature_parse_bibtex_text,
            literature::literature_import_bibtex_text,
            literature::literature_export_bibtex_text,
            literature::literature_generate_mindmap,
            paper_translation::translate_paper_selection,
            paper_translation::translate_paper_paragraphs,
            paper_translation::save_paper_page_translation,
            paper_translation::get_paper_page_translation,
            paper_translation::delete_paper_page_translation,
            paper_translation::clear_paper_translations,
            paper_translation::list_paper_translated_pages,
            paper_translation::check_pdf2zh_status,
            paper_translation::generate_bilingual_paper_pdf,
            paper_mineru::get_mineru_config,
            paper_mineru::save_mineru_config,
            paper_mineru::check_mineru_status,
            paper_mineru::get_paper_mineru_parse,
            paper_mineru::recognize_exam_sample,
            paper_mineru::cancel_exam_sample,
            paper_mineru::start_paper_mineru_parse,
            paper_mineru::cancel_paper_mineru_parse,
            paper_mineru::delete_paper_mineru_parse,
            paper_mineru::install_mineru_local_env,
            paper_mineru::cancel_mineru_local_install,
            paper_mineru::export_paper_mineru_epub,
            paper_mineru::export_paper_mineru_files,
            feed::feed_get_overview,
            feed::feed_get_home,
            feed::feed_validate_home_rules,
            feed::feed_set_home_layout,
            feed::feed_mark_engaged,
            feed::feed_rename_category,
            feed::feed_list_channels,
            feed::feed_create_category,
            feed::feed_seed_default_sources,
            feed::feed_refresh_channels,
            feed::feed_cancel_refresh,
            feed::feed_add_channel,
            feed::feed_update_channel,
            feed::feed_delete_channel,
            feed::feed_refresh_channel,
            feed::feed_refresh_all_channels,
            feed::feed_list_articles,
            feed::feed_get_article,
            feed::feed_set_article_read,
            feed::feed_set_article_starred,
            feed::feed_mark_all_read,
            feed::feed_save_opml_file,
            feed::feed_load_full_article,
            feed::feed_revert_full_article,
            feed::feed_set_channel_options,
            feed::feed_delete_category,
            feed::feed_sync_missing_icons,
            feed::feed_storage_info,
            feed::feed_prune_old_read,
            feed::feed_clear_full_text_cache,
            feed::feed_compact_database,
            browser_manager::browser_open_tab,
            browser_manager::browser_get_proxy_status,
            browser_manager::browser_reload_proxy,
            browser_manager::browser_navigate,
            browser_manager::browser_go_back,
            browser_manager::browser_go_forward,
            browser_manager::browser_reload,
            browser_manager::browser_set_zoom,
            browser_manager::browser_find_in_page,
            browser_manager::browser_activate_tab,
            browser_manager::browser_set_bounds,
            browser_manager::browser_set_visible,
            browser_manager::browser_close_tab,
            browser_manager::browser_open_external,
            browser_manager::browser_set_color_scheme,
            browser_manager::browser_clear_profile,
            browser_clipper::browser_get_page_meta,
            browser_clipper::browser_clip_tab,
            browser_clipper::browser_picker_start,
            browser_clipper::browser_picker_poll,
            browser_clipper::browser_picker_stop,
            browser_clipper::browser_clip_url_static,
            browser_clipper::browser_resolve_external_image,
            browser_store::browser_list_bookmarks,
            browser_store::browser_save_bookmark,
            browser_store::browser_delete_bookmark,
            browser_store::browser_list_history,
            browser_store::browser_record_history,
            browser_store::browser_clear_history,
            browser_store::browser_list_clips,
            browser_store::browser_save_clip_record,
            browser_store::browser_delete_clip_record,
            feed::feed_article_to_mindmap,
            feed_translation::translate_feed_paragraphs,
            feed_translation::save_feed_article_translation,
            feed_translation::get_feed_article_translation,
            feed_translation::delete_feed_article_translation,
            feed_translation::list_feed_translation_index,
            feed::feed_parse_opml,
            feed::feed_import_opml,
            feed::feed_export_opml,
            feed_asr::feed_asr_get_status,
            feed_asr::feed_asr_cached_audio,
            feed_asr::feed_asr_install_model,
            feed_asr::feed_asr_start,
            feed_asr::feed_asr_stop,
            whiteboard_store::whiteboard_list,
            whiteboard_store::whiteboard_create,
            whiteboard_store::whiteboard_load,
            whiteboard_store::whiteboard_save,
            whiteboard_store::whiteboard_rename,
            whiteboard_store::whiteboard_delete,
            whiteboard_store::whiteboard_query_backlinks,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Markmap Desktop")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                app_handle.state::<terminal::TerminalState>().close_all();
                app_handle
                    .state::<python_lab::PythonKernelState>()
                    .close_all();
                app_handle.state::<r_lab::RKernelState>().close_all();
                app_handle.state::<cli_agent::CliAgentState>().cancel_all();
                app_handle.state::<development::NetTraceState>().shutdown();
                app_handle
                    .state::<focus_activity::FocusActivityState>()
                    .shutdown(app_handle);
            }
        });
}

const KEYRING_SERVICE: &str = "com.markmap.desktop";
const KEYRING_USER: &str = "openai-compatible-api-key";
const MAX_PROMPT_CHARS: usize = 4_000;
const MAX_MARKDOWN_BYTES: usize = 100_000;
const MAX_RESPONSE_BYTES: usize = 1_048_576;
const MAX_PROVIDER_MODELS: usize = 500;
const MAX_AGENT_MESSAGES: usize = 120;
const MAX_AGENT_CONTEXT_BYTES: usize = 250_000;
const MAX_AGENT_TOOLS: usize = 128;
const MAX_AGENT_TOOLS_BYTES: usize = 360_000;
const MAX_EPUB_SUMMARY_PROMPT_CHARS: usize = 60_000;
const MAX_EPUB_HIGHLIGHT_PROMPT_CHARS: usize = 10_000;
const MAX_EPUB_HIGHLIGHT_INPUT_CHARS: usize = 6_000;
const MAX_EPUB_HIGHLIGHT_OUTPUT_CHARS: usize = 1_600;
const EPUB_SUMMARY_BATCH_SIZE: usize = 8;

#[derive(Deserialize)]
struct EpubSummaryResponse {
    summaries: Vec<EpubSummaryResponseItem>,
}

#[derive(Deserialize)]
struct EpubSummaryResponseItem {
    id: String,
    summary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EpubSummaryResult {
    markdown: String,
    summarized_chapter_count: usize,
    unavailable_chapter_count: usize,
    omitted_chapter_count: usize,
    truncated_chapter_count: usize,
    not_summarized_chapter_count: usize,
}

#[cfg(windows)]
fn api_key_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|_| "无法访问 Windows 凭据管理器。".to_string())
}

#[tauri::command]
fn has_api_key() -> Result<bool, String> {
    #[cfg(windows)]
    {
        return match api_key_entry()?.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err("读取 Windows 凭据失败。".to_string()),
        };
    }

    #[cfg(not(windows))]
    Err("API 密钥安全存储目前仅支持 Windows。".to_string())
}

#[tauri::command]
async fn list_provider_models(base_url: String) -> Result<Vec<String>, String> {
    let api_key = load_stored_api_key()?;
    let url = models_url(&base_url)?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法初始化 AI 网络连接。".to_string())?;
    let response = client
        .get(url)
        .bearer_auth(api_key)
        .send()
        .await
        .map_err(|_| "模型列表请求失败，请检查网络和 API 地址。".to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("模型列表请求返回 HTTP {}。", status.as_u16()));
    }
    let response_bytes = read_bounded_body(
        response,
        MAX_RESPONSE_BYTES,
        "模型列表响应超过安全大小限制。",
        "读取模型列表响应失败。",
    )
    .await?;
    let body: serde_json::Value = serde_json::from_slice(&response_bytes)
        .map_err(|_| "模型列表响应不是有效 JSON。".to_string())?;

    let items = body
        .get("data")
        .or_else(|| body.get("models"))
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| "API 响应中没有可识别的模型列表。".to_string())?;
    let mut seen = std::collections::HashSet::with_capacity(MAX_PROVIDER_MODELS);
    let mut models = Vec::with_capacity(MAX_PROVIDER_MODELS.min(items.len()));
    for item in items.iter().take(MAX_PROVIDER_MODELS * 4) {
        let Some(model) = item
            .as_str()
            .or_else(|| {
                item.get("id")
                    .or_else(|| item.get("name"))
                    .and_then(serde_json::Value::as_str)
            })
            .map(str::trim)
            .filter(|model| !model.is_empty() && model.len() <= 200)
        else {
            continue;
        };
        if seen.insert(model.to_string()) {
            models.push(model.to_string());
            if models.len() == MAX_PROVIDER_MODELS {
                break;
            }
        }
    }
    if models.is_empty() {
        return Err("API 没有返回可用模型；可以手动填写模型 ID。".to_string());
    }
    Ok(models)
}

#[tauri::command]
fn save_api_key(api_key: String) -> Result<(), String> {
    let api_key = api_key.trim();
    if api_key.is_empty() {
        return Err("API 密钥不能为空。".to_string());
    }
    if api_key.len() > 4_096 {
        return Err("API 密钥长度超出限制。".to_string());
    }

    #[cfg(windows)]
    {
        return api_key_entry()?
            .set_password(api_key)
            .map_err(|_| "无法将 API 密钥保存到 Windows 凭据管理器。".to_string());
    }

    #[cfg(not(windows))]
    Err("API 密钥安全存储目前仅支持 Windows。".to_string())
}

#[cfg(windows)]
fn provider_api_key_entry(provider_id: &str) -> Result<keyring::Entry, String> {
    let trimmed = provider_id.trim();
    if trimmed.is_empty() || trimmed == "default" {
        return api_key_entry();
    }
    let user = format!("provider-api-key-{trimmed}");
    keyring::Entry::new(KEYRING_SERVICE, &user)
        .map_err(|_| "无法访问 Windows 凭据管理器。".to_string())
}

#[tauri::command]
fn has_provider_api_key(provider_id: String) -> Result<bool, String> {
    #[cfg(windows)]
    {
        return match provider_api_key_entry(&provider_id)?.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(_) => Err("读取 Windows 凭据失败。".to_string()),
        };
    }

    #[cfg(not(windows))]
    Err("API 密钥安全存储目前仅支持 Windows。".to_string())
}

#[tauri::command]
fn save_provider_api_key(provider_id: String, api_key: String) -> Result<(), String> {
    let api_key = api_key.trim();
    if api_key.is_empty() {
        return Err("API 密钥不能为空。".to_string());
    }
    if api_key.len() > 4_096 {
        return Err("API 密钥长度超出限制。".to_string());
    }
    #[cfg(windows)]
    {
        return provider_api_key_entry(&provider_id)?
            .set_password(api_key)
            .map_err(|_| "无法将 API 密钥保存到 Windows 凭据管理器。".to_string());
    }

    #[cfg(not(windows))]
    Err("API 密钥安全存储目前仅支持 Windows。".to_string())
}

#[tauri::command]
fn delete_api_key() -> Result<(), String> {
    #[cfg(windows)]
    {
        let entry = api_key_entry()?;
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("无法从 Windows 凭据管理器删除 API 密钥。".to_string()),
        };
    }

    #[cfg(not(windows))]
    Err("API 密钥安全存储目前仅支持 Windows。".to_string())
}

#[tauri::command]
async fn generate_mindmap(
    base_url: String,
    model: String,
    prompt: String,
) -> Result<String, String> {
    let prompt = prompt.trim();
    let model = model.trim();
    if prompt.is_empty() {
        return Err("先写下你想整理的主题或内容。".to_string());
    }
    if prompt.chars().count() > MAX_PROMPT_CHARS {
        return Err(format!("提示词最多 {} 个字符。", MAX_PROMPT_CHARS));
    }
    if model.is_empty() || model.len() > 200 {
        return Err("请填写有效的模型名称。".to_string());
    }

    let body = post_chat_completion(
        &base_url,
        model,
        serde_json::json!([
            { "role": "system", "content": prompts::MINDMAP_SYSTEM_PROMPT },
            { "role": "system", "content": prompts::MINDMAP_NODE_CONSTRAINTS_PROMPT },
            { "role": "system", "content": prompts::MINDMAP_MATH_RULES_PROMPT },
            { "role": "user", "content": prompt }
        ]),
        None,
        None,
        MINDMAP_FAULTS,
    )
    .await?;
    let content = chat_message_text(body.pointer("/choices/0/message/content"))
        .filter(|content| !content.is_empty())
        .ok_or_else(|| "AI 服务没有返回可用的 Markdown 内容。".to_string())?;
    normalize_generated_markdown(&content)
}

#[tauri::command]
async fn summarize_epub_chapters(
    path: String,
    base_url: String,
    model: String,
    markdown: String,
) -> Result<EpubSummaryResult, String> {
    let model = model.trim();
    if model.is_empty() || model.len() > 200 {
        return Err("请填写有效的模型名称。".to_string());
    }
    if markdown.len() > epub::MAX_MARKDOWN_BYTES {
        return Err("EPUB 目录内容超过 1 MB，无法生成章节摘要。".to_string());
    }

    let extraction = epub::extract_epub_chapter_texts(path)?;
    if extraction.chapters.is_empty() {
        return Err("没有提取到可供 AI 摘要的章节正文。".to_string());
    }
    let truncated_chapter_count = extraction
        .chapters
        .iter()
        .filter(|chapter| chapter.truncated)
        .count();
    let mut summaries = Vec::<(usize, String)>::new();
    const SYSTEM_PROMPT: &str = prompts::EPUB_CHAPTER_SUMMARY_PROMPT;

    for batch in extraction.chapters.chunks(EPUB_SUMMARY_BATCH_SIZE) {
        let payload = serde_json::json!({
            "chapters": batch.iter().map(|chapter| serde_json::json!({
                "id": chapter.id,
                "title": chapter.label,
                "text": chapter.text,
                "truncated": chapter.truncated,
            })).collect::<Vec<_>>(),
        });
        let user_content = serde_json::to_string(&payload)
            .map_err(|_| "章节内容无法序列化，未发送到 AI 服务。".to_string())?;
        if user_content.chars().count() > MAX_EPUB_SUMMARY_PROMPT_CHARS {
            return Err("章节摘要请求超过安全长度上限，未发送到 AI 服务。".to_string());
        }
        let content = request_chat_completion(
            &base_url,
            model,
            SYSTEM_PROMPT,
            &user_content,
            MAX_EPUB_SUMMARY_PROMPT_CHARS,
        )
        .await?;
        let content = strip_json_code_fence(&content);
        let response: EpubSummaryResponse =
            serde_json::from_str(content).map_err(|_| "AI 返回的章节摘要格式无效。".to_string())?;

        for item in response.summaries {
            let Some(chapter) = batch.iter().find(|chapter| chapter.id == item.id) else {
                continue;
            };
            if summaries
                .iter()
                .any(|(root_index, _)| *root_index == chapter.root_index)
            {
                continue;
            }
            let summary = item
                .summary
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let summary: String = summary.chars().take(220).collect();
            if !summary.trim().is_empty() {
                summaries.push((chapter.root_index, summary));
            }
        }
    }

    if summaries.is_empty() {
        return Err("AI 没有返回可用的章节摘要。".to_string());
    }
    let summarized_chapter_count = summaries.len();
    let not_summarized_chapter_count = extraction
        .chapters
        .len()
        .saturating_sub(summarized_chapter_count);
    let markdown = epub::insert_ai_chapter_summaries(&markdown, &summaries)?;
    Ok(EpubSummaryResult {
        markdown,
        summarized_chapter_count,
        unavailable_chapter_count: extraction.unavailable_chapter_count,
        omitted_chapter_count: extraction.omitted_chapter_count,
        truncated_chapter_count,
        not_summarized_chapter_count,
    })
}

#[tauri::command]
async fn analyze_epub_highlight(
    base_url: String,
    model: String,
    chapter_label: String,
    selection_text: String,
    context: String,
    response_format: Option<String>,
    user_question: Option<String>,
) -> Result<String, String> {
    let model = model.trim();
    if model.is_empty() || model.len() > 200 {
        return Err("请填写有效的模型名称。".to_string());
    }
    let selection_text = selection_text.trim();
    if selection_text.is_empty() {
        return Err("请先选择要分析的文字。".to_string());
    }
    if selection_text.chars().count() > 2_000 {
        return Err("选中文字超过 2,000 字，请缩小选区后重试。".to_string());
    }
    let response_format = response_format
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("structured")
        .chars()
        .take(32)
        .collect::<String>();
    let user_question = user_question
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(500)
        .collect::<String>();
    let input_chars = selection_text.chars().count()
        + context.chars().count()
        + chapter_label.chars().count()
        + user_question.chars().count();
    if input_chars > MAX_EPUB_HIGHLIGHT_INPUT_CHARS + 500 {
        return Err("选区和附近上下文超过长度上限，未发送到 AI 服务。".to_string());
    }

    const SYSTEM_PROMPT: &str = prompts::EPUB_HIGHLIGHT_ANALYSIS_PROMPT;
    let user_content = serde_json::to_string(&serde_json::json!({
        "chapter": chapter_label.chars().take(200).collect::<String>(),
        "selection": selection_text,
        "nearby_context": context,
        "response_format": response_format,
        "user_question": user_question,
    }))
    .map_err(|_| "选区内容无法序列化，未发送到 AI 服务。".to_string())?;
    let content = request_chat_completion(
        &base_url,
        model,
        SYSTEM_PROMPT,
        &user_content,
        MAX_EPUB_HIGHLIGHT_PROMPT_CHARS,
    )
    .await?;
    let content = content.trim();
    if content.is_empty() {
        return Err("AI 服务没有返回可用的分析内容。".to_string());
    }
    Ok(content
        .chars()
        .take(MAX_EPUB_HIGHLIGHT_OUTPUT_CHARS)
        .collect())
}

pub(crate) async fn request_chat_completion(
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_content: &str,
    max_prompt_chars: usize,
) -> Result<String, String> {
    request_formatted_chat_completion(
        base_url,
        model,
        system_prompt,
        user_content,
        max_prompt_chars,
        None,
    )
    .await
}

pub(crate) fn load_provider_api_key_or_loopback(
    endpoint: &url::Url,
    provider_id: Option<&str>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let entry_res = match provider_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => match provider_api_key_entry(id)?.get_password() {
                Ok(k) => return Ok(k),
                Err(keyring::Error::NoEntry) => api_key_entry()?.get_password(),
                Err(_) => return Err("读取 Windows 凭据失败。".to_string()),
            },
            None => api_key_entry()?.get_password(),
        };
        match entry_res {
            Ok(key) => Ok(key),
            Err(keyring::Error::NoEntry) => {
                let is_loopback = endpoint
                    .host_str()
                    .map(|h| {
                        h.eq_ignore_ascii_case("localhost")
                            || h.parse::<std::net::IpAddr>()
                                .map(|ip| ip.is_loopback())
                                .unwrap_or(false)
                    })
                    .unwrap_or(false);
                if is_loopback {
                    Ok("local-no-key".to_string())
                } else {
                    Err("请先在模型设置中保存 API 密钥。".to_string())
                }
            }
            Err(_) => Err("读取 Windows 凭据失败。".to_string()),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (endpoint, provider_id);
        Err("API 密钥安全存储目前仅支持 Windows。".to_string())
    }
}

pub(crate) fn load_stored_api_key() -> Result<String, String> {
    #[cfg(windows)]
    {
        match api_key_entry()?.get_password() {
            Ok(key) => Ok(key),
            Err(keyring::Error::NoEntry) => Err("请先在模型设置中保存 API 密钥。".to_string()),
            Err(_) => Err("读取 Windows 凭据失败。".to_string()),
        }
    }
    #[cfg(not(windows))]
    {
        Err("API 密钥安全存储目前仅支持 Windows。".to_string())
    }
}

fn chat_completion_client(local_only: bool) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none());
    if local_only {
        builder = builder.no_proxy().resolve("localhost", "127.0.0.1:0".parse().expect("valid loopback address"));
    }
    builder.build()
        .map_err(|_| "无法初始化 AI 网络连接。".to_string())
}

struct CompletionFaults {
    http_status: &'static str,
    oversized: &'static str,
    invalid_json: &'static str,
}

const ONESHOT_FAULTS: CompletionFaults = CompletionFaults {
    http_status: "AI 服务返回 HTTP {}，请检查 API 地址、密钥和模型名称。",
    oversized: "AI 服务返回内容过大。",
    invalid_json: "AI 服务响应不是有效 JSON。",
};

const MINDMAP_FAULTS: CompletionFaults = CompletionFaults {
    http_status: "AI 服务返回 HTTP {}，请检查 API 地址、密钥和模型名称。",
    oversized: "AI 服务返回内容过大，请重试或缩小主题范围。",
    invalid_json: "AI 服务返回的内容不是有效 JSON。",
};

const AGENT_FAULTS: CompletionFaults = CompletionFaults {
    http_status: "AI 服务返回 HTTP {}，请检查 API 地址、密钥、模型名称及工具调用支持。",
    oversized: "AI 服务返回内容过大，请缩小请求范围后重试。",
    invalid_json: "AI 服务返回的内容不是有效 JSON。",
};

/// Buffers one non-streaming body. A streaming completion would stop before this read.
async fn read_bounded_body(
    response: reqwest::Response,
    max_bytes: usize,
    oversized: &str,
    read_failed: &str,
) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(oversized.to_string());
    }
    let mut response = response;
    let mut response_bytes =
        Vec::with_capacity(response.content_length().unwrap_or(0).min(max_bytes as u64) as usize);
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| read_failed.to_string())?
    {
        if response_bytes.len() + chunk.len() > max_bytes {
            return Err(oversized.to_string());
        }
        response_bytes.extend_from_slice(&chunk);
    }
    Ok(response_bytes)
}

fn chat_message_text(value: Option<&serde_json::Value>) -> Option<String> {
    let value = value?;
    value.as_str().map(str::to_string).or_else(|| {
        value.as_array().map(|parts| {
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        })
    })
}

/// Posts one OpenAI-compatible completion with `stream: false` and returns the JSON body.
/// One-shot callers pass `tools = None`, so the request does not advertise tools.
/// Streaming would branch before `read_bounded_body`; that path is not implemented.
async fn post_chat_completion(
    base_url: &str,
    model: &str,
    messages: serde_json::Value,
    tools: Option<serde_json::Value>,
    response_format: Option<serde_json::Value>,
    faults: CompletionFaults,
) -> Result<serde_json::Value, String> {
    post_chat_completion_for_provider(
        base_url,
        model,
        messages,
        tools,
        response_format,
        faults,
        None,
        false,
    )
    .await
}

async fn post_chat_completion_for_provider(
    base_url: &str,
    model: &str,
    messages: serde_json::Value,
    tools: Option<serde_json::Value>,
    response_format: Option<serde_json::Value>,
    faults: CompletionFaults,
    provider_id: Option<&str>,
    local_only: bool,
) -> Result<serde_json::Value, String> {
    post_chat_completion_with_options(
        base_url,
        model,
        messages,
        tools,
        response_format,
        None,
        faults,
        provider_id,
        local_only,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn post_chat_completion_with_options(
    base_url: &str,
    model: &str,
    messages: serde_json::Value,
    tools: Option<serde_json::Value>,
    response_format: Option<serde_json::Value>,
    max_tokens: Option<u32>,
    faults: CompletionFaults,
    provider_id: Option<&str>,
    local_only: bool,
) -> Result<serde_json::Value, String> {
    let url = completion_url(base_url)?;
    if local_only && !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1")) {
        return Err("开发工作台本地分析仅连接本机模型服务。".to_string());
    }
    let api_key = if local_only { "local-no-key".to_owned() } else { load_provider_api_key_or_loopback(&url, provider_id)? };
    let client = chat_completion_client(local_only)?;
    let mut request_body = serde_json::json!({
        "model": model,
        "stream": false,
        "messages": messages,
    });
    if let Some(tools) = tools {
        request_body["tools"] = tools;
        request_body["tool_choice"] = serde_json::json!("auto");
    }
    if let Some(response_format) = response_format {
        request_body["response_format"] = response_format;
    }
    if let Some(limit) = max_tokens {
        request_body["max_tokens"] = serde_json::json!(limit);
    }
    let response = client
        .post(url)
        .bearer_auth(api_key)
        .json(&request_body)
        .send()
        .await
        .map_err(|_| "连接 AI 服务失败，请检查网络和 API 地址。".to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(faults
            .http_status
            .replacen("{}", &status.as_u16().to_string(), 1));
    }
    let response_bytes = read_bounded_body(
        response,
        MAX_RESPONSE_BYTES,
        faults.oversized,
        "读取 AI 服务响应失败。",
    )
    .await?;
    serde_json::from_slice(&response_bytes).map_err(|_| faults.invalid_json.to_string())
}

#[cfg(test)]
#[tokio::test]
async fn local_development_completion_stays_on_loopback() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let outside = post_chat_completion_for_provider(
        "https://example.test/v1", "fixture", serde_json::json!([]), None, None, AGENT_FAULTS, None, true,
    ).await.unwrap_err();
    assert!(outside.contains("本机模型服务"));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move {
        let (mut connection, _) = listener.accept().await.unwrap();
        let mut incoming = Vec::new();
        let mut chunk = [0_u8; 2048];
        let (headers, body_at) = loop {
            let count = connection.read(&mut chunk).await.unwrap();
            assert!(count > 0);
            incoming.extend_from_slice(&chunk[..count]);
            if let Some(offset) = incoming.windows(4).position(|bytes| bytes == b"\r\n\r\n") {
                break (String::from_utf8_lossy(&incoming[..offset]).to_ascii_lowercase(), offset + 4);
            }
            assert!(incoming.len() < 16384);
        };
        assert!(headers.starts_with("post /v1/chat/completions"));
        assert!(headers.contains("authorization: bearer local-no-key"));
        let size = headers.lines().find_map(|line| line.strip_prefix("content-length:")?.trim().parse::<usize>().ok()).unwrap();
        while incoming.len() < body_at + size {
            let count = connection.read(&mut chunk).await.unwrap();
            assert!(count > 0);
            incoming.extend_from_slice(&chunk[..count]);
        }
        connection.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"ok\":true}").await.unwrap();
    });
    let inside = post_chat_completion_for_provider(
        &format!("http://localhost:{port}/v1"), "fixture", serde_json::json!([]), None, None, AGENT_FAULTS, None, true,
    ).await.unwrap();
    assert_eq!(inside, serde_json::json!({ "ok": true }));
    server.await.unwrap();
}

pub(crate) async fn request_formatted_chat_completion(
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_content: &str,
    max_prompt_chars: usize,
    response_format: Option<&serde_json::Value>,
) -> Result<String, String> {
    request_formatted_chat_completion_with_tokens(
        base_url,
        model,
        system_prompt,
        user_content,
        max_prompt_chars,
        response_format,
        None,
    )
    .await
}

pub(crate) struct ChatCompletionOutcome {
    pub(crate) content: String,
    pub(crate) finish_reason: Option<String>,
}

pub(crate) async fn request_formatted_chat_completion_detailed(
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_content: &str,
    max_prompt_chars: usize,
    response_format: Option<&serde_json::Value>,
    max_tokens: Option<u32>,
) -> Result<ChatCompletionOutcome, String> {
    if user_content.chars().count() > max_prompt_chars {
        return Err("AI 请求内容超过长度上限。".to_string());
    }
    let body = post_chat_completion_with_options(
        base_url,
        model,
        serde_json::json!([
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_content },
        ]),
        None,
        response_format.cloned(),
        max_tokens,
        ONESHOT_FAULTS,
        None,
        false,
    )
    .await?;
    let finish_reason = body
        .pointer("/choices/0/finish_reason")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string);
    let content = chat_message_text(body.pointer("/choices/0/message/content"))
        .filter(|content| !content.trim().is_empty())
        .or_else(|| {
            // Some reasoning models return JSON inside reasoning_content when content is empty.
            let reasoning = chat_message_text(body.pointer("/choices/0/message/reasoning_content"))
                .filter(|text| !text.trim().is_empty())?;
            if reasoning.contains("\"questions\"") {
                Some(reasoning)
            } else {
                None
            }
        });
    match content {
        Some(text) => Ok(ChatCompletionOutcome {
            content: text,
            finish_reason,
        }),
        None => {
            if finish_reason.as_deref() == Some("length") {
                Err("AI 模型在思考阶段耗尽了输出长度，未能输出正文 JSON（finish_reason=length）。".to_string())
            } else {
                Err("AI 服务没有返回内容。".to_string())
            }
        }
    }
}

pub(crate) async fn request_formatted_chat_completion_with_tokens(
    base_url: &str,
    model: &str,
    system_prompt: &str,
    user_content: &str,
    max_prompt_chars: usize,
    response_format: Option<&serde_json::Value>,
    max_tokens: Option<u32>,
) -> Result<String, String> {
    request_formatted_chat_completion_detailed(
        base_url,
        model,
        system_prompt,
        user_content,
        max_prompt_chars,
        response_format,
        max_tokens,
    )
    .await
    .map(|outcome| outcome.content)
}

pub(crate) fn strip_json_code_fence(content: &str) -> &str {
    let trimmed = content.trim();
    if !trimmed.starts_with("```") {
        return trimmed;
    }
    let Some(line_end) = trimmed.find('\n') else {
        return trimmed;
    };
    let after_open = &trimmed[line_end + 1..];
    if let Some(without_close) = after_open.strip_suffix("```") {
        without_close.trim()
    } else if let Some(close_idx) = after_open.rfind("\n```") {
        after_open[..close_idx].trim()
    } else {
        // Truncated fenced JSON without closing ```
        after_open.trim()
    }
}

fn strip_leading_reasoning_block(content: &str) -> &str {
    let trimmed = content.trim();
    for (open_tag, close_tag) in [("<think>", "</think>"), ("<thought>", "</thought>")] {
        if let Some(close_pos) = trimmed.rfind(close_tag) {
            let after = trimmed[close_pos + close_tag.len()..].trim();
            if !after.is_empty() {
                return after;
            }
        } else if let Some(open_pos) = trimmed.find(open_tag) {
            // Unclosed think block — only strip if JSON clearly starts after it.
            let after = trimmed[open_pos + open_tag.len()..].trim();
            if let Some(json_pos) = after.find("{\"questions\"") {
                return after[json_pos..].trim();
            }
        }
    }
    trimmed
}

/// Extracts the outermost JSON object (`{ ... }`) or array (`[ ... ]`) from an LLM completion,
/// tolerating `<think>` blocks, outer markdown code fences (even truncated), and surrounding prose,
/// while NEVER slicing markdown code fences embedded inside JSON string fields.
pub(crate) fn extract_json_object_str(content: &str) -> &str {
    let without_think = strip_leading_reasoning_block(content);
    let unfenced = strip_json_code_fence(without_think);
    // Only scan for an outer markdown code fence when the response does not already start with JSON.
    let candidate = if unfenced.starts_with('{') || unfenced.starts_with('[') {
        unfenced
    } else if let Some(fence_start) = unfenced.find("```") {
        let after_ticks = &unfenced[fence_start + 3..];
        if let Some(nl) = after_ticks.find('\n') {
            let inner = &after_ticks[nl + 1..];
            if let Some(fence_end) = inner.find("\n```").or_else(|| inner.rfind("```")) {
                let block = inner[..fence_end].trim();
                if block.starts_with('{') || block.starts_with('[') {
                    block
                } else {
                    unfenced
                }
            } else {
                let block = inner.trim();
                if block.starts_with('{') || block.starts_with('[') {
                    block
                } else {
                    unfenced
                }
            }
        } else {
            unfenced
        }
    } else {
        unfenced
    };

    let bytes = candidate.as_bytes();
    let obj_pos = bytes.iter().position(|&b| b == b'{');
    let arr_pos = bytes.iter().position(|&b| b == b'[');
    let (start, open_ch, close_ch) = match (obj_pos, arr_pos) {
        (Some(o), Some(a)) if a < o => (a, b'[', b']'),
        (Some(o), _) => (o, b'{', b'}'),
        (None, Some(a)) => (a, b'[', b']'),
        (None, None) => return candidate,
    };
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, &b) in bytes[start..].iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        if b == b'"' {
            in_string = true;
        } else if b == open_ch {
            depth += 1;
        } else if b == close_ch {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                return candidate[start..=start + offset].trim();
            }
        }
    }
    candidate[start..].trim()
}

#[derive(Default)]
struct AgentCompletionState(
    std::sync::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<()>>>,
);

#[tauri::command]
fn agent_completion_cancel(
    state: tauri::State<'_, AgentCompletionState>,
    request_id: String,
) -> Result<(), String> {
    let trimmed = request_id.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if let Ok(mut guard) = state.0.lock() {
        if let Some(tx) = guard.remove(trimmed) {
            let _ = tx.send(());
        }
    }
    Ok(())
}

#[tauri::command]
async fn agent_completion(
    state: tauri::State<'_, AgentCompletionState>,
    base_url: String,
    model: String,
    messages: Vec<serde_json::Value>,
    tools: Vec<serde_json::Value>,
    provider_id: Option<String>,
    request_id: Option<String>,
    local_only: Option<bool>,
) -> Result<serde_json::Value, String> {
    let model = model.trim();
    if model.is_empty() || model.len() > 200 {
        return Err("请填写有效的模型名称。".to_string());
    }
    if messages.is_empty() || messages.len() > MAX_AGENT_MESSAGES {
        return Err("AI 对话长度超出限制，请开启新对话后重试。".to_string());
    }
    let message_bytes =
        serde_json::to_vec(&messages).map_err(|_| "AI 对话内容无法序列化。".to_string())?;
    if message_bytes.len() > MAX_AGENT_CONTEXT_BYTES {
        return Err("AI 对话上下文过长，请缩小请求范围后重试。".to_string());
    }
    for message in &messages {
        let role = message
            .get("role")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default();
        if !["system", "user", "assistant", "tool"].contains(&role) {
            return Err("AI 对话包含不支持的消息类型。".to_string());
        }
    }
    if tools.len() > MAX_AGENT_TOOLS {
        return Err("AI 工具清单无效。".to_string());
    }
    let tool_bytes =
        serde_json::to_vec(&tools).map_err(|_| "AI 工具清单无法序列化。".to_string())?;
    if tool_bytes.len() > MAX_AGENT_TOOLS_BYTES {
        return Err("AI 工具清单过大。".to_string());
    }
    // Keep this list equal to agentToolCatalog in apps/desktop/src/agent/capabilities.ts.
    let allowed_tools = [
        "seamind_get_workspace_state",
        "library_list_categories",
        "library_list_documents",
        "knowledge_get_document_outline",
        "knowledge_propose_section_patch",
        "knowledge_propose_create_document",
        "logic_chain_list",
        "logic_chain_get",
        "logic_chain_propose_update",
        "publish_list_projects",
        "publish_get_project",
        "publish_propose_manifest_update",
        "ide_read_current_file",
        "ide_get_workspace_state",
        "ide_get_test_records",
        "tasks_list",
        "tasks_propose_update",
        "literature_get_paper",
        "rss_get_current_article",
        "rss_list_subscriptions",
        "rss_add_subscription",
        "epub_get_current_chapter",
        "epub_propose_footnote",
        "knowledge_get_book_note",
        "knowledge_update_book_note",
        "knowledge_query_book_galaxy",
        "knowledge_sync_reader_chapter",
        "knowledge_append_excerpt",
        "mindmap_get_current",
        "knowledge_get_current_document",
        "knowledge_propose_document_edit",
        "library_search",
        "library_read_document",
        "mindmap_propose_node_edit",
        "mindmap_propose_node_branch",
        "mindmap_propose_code_block",
        "mindmap_run_code_block",
        "player_search_youtube",
        "learning_path_list",
        "learning_path_get",
        "learning_path_propose",
        "favorites_get_board",
        "favorites_propose_categorization",
        "code_run_python",
        "code_run_c",
        "datalab_list_sources",
        "datalab_inspect_file",
        "datalab_inspect_db",
        "datalab_profile_table",
        "datalab_er_get_diagram",
        "datalab_er_annotate",
        "datalab_query_sql",
        "datalab_run_r",
        "datalab_read_notebook",
        "datalab_push_cell",
        "datalab_update_cell",
        "datalab_run_cell",
        "datalab_delete_cell",
        "codelab_get_logic_graph",
        "codelab_upsert_logic_graph",
        "codelab_focus_logic_node",
        "exam_list_papers",
        "exam_get_paper",
        "literature_list_papers",
        "terminal_read_pane",
        "terminal_send_command",
        "process_swarm_snapshot",
        "process_swarm_inspect",
        "study_path_status",
        "study_path_read",
        "study_path_record",
        "cli_delegate",
        "development_context",
        "development_search",
        "development_inspect",
        "development_source",
        "development_git",
        "development_runs",
        "development_trace",
        "development_compare",
        "math_studio_list",
        "math_studio_get_experiment",
        "math_studio_create_experiment",
        "math_studio_update_experiment",
        "math_studio_manage_vault",
        "math_symbolic_diff",
        "math_solve_domain",
        "math_interpret_formula",
        "math_compose_formula_scene",
        "math_generate_python_script",
        "math_create_step_process",
        "math_run_workflow",
        "engineering_get_plan",
        "engineering_list_plans",
        "engineering_manage_plan",
        "engineering_apply_blueprint",
        "engineering_mutate_nodes",
        "engineering_mutate_edges",
        "engineering_mutate_groups",
        "engineering_layout_canvas",
        "engineering_query_knowledge",
        "engineering_analyze_architecture",
        "engineering_read_project_file",
        "engineering_propose_code_changes",
        "cs408_open_lab",
        "cs408_simulate_logic_or_alu",
        "cs408_simulate_cpu_and_cache",
        "cs408_simulate_network",
        "cs408_simulate_os",
        "cs408_simulate_ds",
        "cs408_eda_analyze_kmap",
        "cs408_eda_synthesize_circuit",
        "cs408_net_run_mini_internet",
    ];
    let mut tool_names = Vec::with_capacity(tools.len());
    for tool in &tools {
        let name = tool
            .pointer("/function/name")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| "AI 工具定义缺少名称。".to_string())?;
        if !allowed_tools.contains(&name) || tool_names.iter().any(|existing| *existing == name) {
            return Err("AI 工具清单包含未注册或重复的工具。".to_string());
        }
        if name.starts_with("development_") && local_only != Some(true) {
            return Err("开发工作台工具仅可通过本机模型使用。".to_string());
        }
        tool_names.push(name);
    }

    let clean_request_id = request_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let completion_future = post_chat_completion_for_provider(
        &base_url,
        model,
        serde_json::Value::Array(messages),
        if tools.is_empty() {
            None
        } else {
            Some(serde_json::Value::Array(tools))
        },
        None,
        AGENT_FAULTS,
        provider_id.as_deref(),
        local_only.unwrap_or(false),
    );

    let body = if let Some(req_id) = clean_request_id {
        let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel::<()>();
        if let Ok(mut guard) = state.0.lock() {
            guard.insert(req_id.clone(), cancel_tx);
        }
        let outcome = tokio::select! {
            _ = cancel_rx => Err("[AGENT_CANCELLED] 请求已由用户取消。".to_string()),
            res = completion_future => res,
        };
        if let Ok(mut guard) = state.0.lock() {
            guard.remove(&req_id);
        }
        outcome?
    } else {
        completion_future.await?
    };
    let message = body
        .pointer("/choices/0/message")
        .ok_or_else(|| "模型没有返回有效的助手消息。".to_string())?;
    let content = match message.get("content") {
        Some(serde_json::Value::String(content)) => serde_json::Value::String(content.clone()),
        Some(serde_json::Value::Array(parts)) => serde_json::Value::String(
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(serde_json::Value::as_str))
                .collect::<Vec<_>>()
                .join(""),
        ),
        Some(serde_json::Value::Null) | None => serde_json::Value::Null,
        _ => return Err("模型返回了不支持的消息内容格式。".to_string()),
    };
    let mut assistant = serde_json::json!({
        "role": "assistant",
        "content": content,
    });
    if let Some(usage) = body.get("usage") {
        let prompt_tokens = usage
            .get("prompt_tokens")
            .or_else(|| usage.get("input_tokens"))
            .and_then(serde_json::Value::as_u64);
        let completion_tokens = usage
            .get("completion_tokens")
            .or_else(|| usage.get("output_tokens"))
            .and_then(serde_json::Value::as_u64);
        let total_tokens = usage
            .get("total_tokens")
            .and_then(serde_json::Value::as_u64);
        if prompt_tokens.is_some() || completion_tokens.is_some() || total_tokens.is_some() {
            assistant["usage"] = serde_json::json!({
                "promptTokens": prompt_tokens,
                "completionTokens": completion_tokens,
                "totalTokens": total_tokens,
            });
        }
    }
    if let Some(calls) = message.get("tool_calls") {
        let calls = calls
            .as_array()
            .ok_or_else(|| "模型返回的工具调用格式无效。".to_string())?;
        if calls.len() > MAX_AGENT_TOOLS {
            return Err("模型一次请求了过多工具。".to_string());
        }
        assistant["tool_calls"] = serde_json::Value::Array(calls.clone());
    }
    Ok(assistant)
}

fn completion_url(base_url: &str) -> Result<url::Url, String> {
    let mut endpoint =
        url::Url::parse(base_url.trim()).map_err(|_| "API 地址格式不正确。".to_string())?;
    let host = endpoint
        .host_str()
        .ok_or_else(|| "API 地址必须包含主机名。".to_string())?;
    let is_loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false);

    if endpoint.scheme() != "https" && !(endpoint.scheme() == "http" && is_loopback) {
        return Err("API 地址必须使用 HTTPS；仅 localhost 可使用 HTTP。".to_string());
    }
    if !endpoint.username().is_empty()
        || endpoint.password().is_some()
        || endpoint.query().is_some()
        || endpoint.fragment().is_some()
    {
        return Err("API 地址不能包含账号、密钥、查询参数或片段。".to_string());
    }

    let path = endpoint.path().trim_end_matches('/').to_string();
    if !path.ends_with("/chat/completions") {
        endpoint.set_path(&format!("{path}/chat/completions"));
    } else if endpoint.path() != path {
        endpoint.set_path(&path);
    }
    Ok(endpoint)
}

fn models_url(base_url: &str) -> Result<url::Url, String> {
    let mut endpoint = completion_url(base_url)?;
    let path = endpoint
        .path()
        .strip_suffix("/chat/completions")
        .unwrap_or(endpoint.path())
        .trim_end_matches('/');
    let model_path = if path.ends_with("/models") {
        path.to_string()
    } else {
        format!("{path}/models")
    };
    endpoint.set_path(&model_path);
    Ok(endpoint)
}

fn normalize_generated_markdown(content: &str) -> Result<String, String> {
    let mut markdown = content.trim().replace("\r\n", "\n");
    if markdown.starts_with("```") && markdown.ends_with("```") {
        if let Some(line_end) = markdown.find('\n') {
            markdown = markdown[line_end + 1..markdown.len() - 3]
                .trim()
                .to_string();
        }
    }
    if markdown.is_empty() {
        return Err("AI 返回了空内容，请调整提示词后重试。".to_string());
    }
    if markdown.len() > MAX_MARKDOWN_BYTES {
        return Err("AI 返回内容过长，请缩小主题范围后重试。".to_string());
    }
    let has_title = markdown.lines().any(|line| {
        let line = line.trim_start();
        line.starts_with("# ") || line.starts_with("## ")
    });
    if !has_title {
        return Err("AI 返回内容缺少 Markdown 标题，请重试。".to_string());
    }
    Ok(markdown)
}
