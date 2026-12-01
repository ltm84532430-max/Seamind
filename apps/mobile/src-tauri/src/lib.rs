mod mobile_library;
mod mobile_player;
#[cfg(target_os = "android")]
mod mobile_media;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(mobile_media::init());
    builder
        .invoke_handler(tauri::generate_handler![
            mobile_library::mobile_library_list,
            mobile_library::mobile_library_open,
            mobile_library::mobile_library_save,
            mobile_library::mobile_library_delete,
            mobile_player::mobile_player_open,
            mobile_player::mobile_player_watch_state,
            mobile_player::mobile_player_save_progress,
            mobile_player::mobile_player_history,
            mobile_player::mobile_player_update_metadata,
            mobile_player::mobile_player_playlists,
            mobile_player::mobile_player_playlist_create,
            mobile_player::mobile_player_playlist_delete,
            mobile_player::mobile_player_playlist_add,
            mobile_player::mobile_player_playlist_remove,
            mobile_player::mobile_player_playlist_items,
            mobile_player::mobile_player_queue_add,
            mobile_player::mobile_player_queue_remove,
            mobile_player::mobile_player_queue_set_active,
            mobile_player::mobile_player_queue_snapshot,
            #[cfg(target_os = "android")]
            mobile_media::mobile_media_play,
            #[cfg(target_os = "android")]
            mobile_media::mobile_media_sync,
            #[cfg(target_os = "android")]
            mobile_media::mobile_media_pause,
            #[cfg(target_os = "android")]
            mobile_media::mobile_media_status,
            #[cfg(target_os = "android")]
            mobile_media::mobile_media_stop,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Seamind Mobile");
}
