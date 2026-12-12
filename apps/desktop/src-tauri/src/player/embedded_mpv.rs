//! Only validated, cached YouTube resolutions can start an embedded session.
//! The decoder and its render context live on one worker. IPC has at most one
//! in-flight picture per view, with no base64 conversion or native overlay.
use crate::{youtube::YouTubeJobs, youtube_net::YouTubeNet};
use std::{
    collections::HashMap,
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::State;
use tokio::sync::oneshot;

pub struct Media {
    pub video: String,
    pub audio: Option<String>,
    pub agent: Option<String>,
    pub referer: Option<String>,
}

#[cfg(windows)]
#[path = "mpv_windows.rs"]
pub(super) mod platform;

pub fn available() -> bool {
    #[cfg(windows)]
    {
        platform::available()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

enum Request {
    Frame(oneshot::Sender<Result<Vec<u8>, String>>),
    Control(&'static str, String),
}
#[derive(Default)]
pub struct Sessions(std::sync::Arc<Mutex<HashMap<String, mpsc::SyncSender<Request>>>>);

#[tauri::command]
pub async fn youtube_libmpv_start(
    sessions: State<'_, Sessions>,
    jobs: State<'_, YouTubeJobs>,
    net: State<'_, YouTubeNet>,
    video_id: String,
    session_id: String,
    start_seconds: u64,
    paused: bool,
) -> Result<(), String> {
    if !crate::youtube::is_valid_request_id(&session_id) {
        return Err("无效的播放会话".into());
    }
    let media = jobs.playable_media(&video_id)?;
    let proxy = net.proxy_url();
    start_session(&sessions, session_id, media, proxy, start_seconds, paused).await
}

async fn start_session(
    sessions: &Sessions,
    session_id: String,
    media: Media,
    proxy: Option<String>,
    start_seconds: u64,
    paused: bool,
) -> Result<(), String> {
    let (tx, rx) = mpsc::sync_channel(32);
    let (ready, started) = oneshot::channel();
    {
        let mut all = sessions.0.lock().map_err(|_| "播放器不可用")?;
        if all.len() >= 8 || all.contains_key(&session_id) {
            return Err("内嵌会话已满或重复".into());
        }
        all.insert(session_id.clone(), tx);
    }
    let all = sessions.0.clone();
    let id = session_id.clone();
    std::thread::spawn(move || {
        let run = move || {
            #[cfg(windows)]
            {
                let mut decoder = match platform::Decoder::open(
                    &media,
                    proxy.as_deref(),
                    start_seconds,
                    paused,
                ) {
                    Ok(d) => d,
                    Err(e) => {
                        let _ = ready.send(Err(e));
                        return;
                    }
                };
                if ready.send(Ok(())).is_err() {
                    return;
                }
                while let Ok(req) = rx.recv_timeout(Duration::from_secs(90)) {
                    match req {
                        Request::Frame(reply) => {
                            let result = decoder.frame();
                            let failed = result.is_err();
                            if reply.send(result).is_err() || failed {
                                break;
                            }
                        }

                        Request::Control(key, value) => decoder.control(key, &value),
                    }
                }
            }
            #[cfg(not(windows))]
            {
                let _ = (media, proxy, start_seconds, paused, rx);
                let _ = ready.send(Err::<(), String>("此平台没有内嵌 libmpv".into()));
            }
        };
        run();
        if let Ok(mut map) = all.lock() {
            map.remove(&id);
        }
    });
    started
        .await
        .unwrap_or_else(|_| Err("libmpv 初始化失败".into()))
}

#[tauri::command]
pub async fn youtube_libmpv_frame(
    sessions: State<'_, Sessions>,
    session_id: String,
) -> Result<tauri::ipc::Response, String> {
    frame_bytes(&sessions, &session_id)
        .await
        .map(tauri::ipc::Response::new)
}

async fn frame_bytes(sessions: &Sessions, session_id: &str) -> Result<Vec<u8>, String> {
    let (tx, rx) = oneshot::channel();
    send(sessions, session_id, Request::Frame(tx))?;
    let bytes = tokio::time::timeout(Duration::from_secs(10), rx)
        .await
        .map_err(|_| "libmpv 响应超时")?
        .map_err(|_| "libmpv 会话已结束")??;
    Ok(bytes)
}

fn send(sessions: &Sessions, id: &str, req: Request) -> Result<(), String> {
    sessions
        .0
        .lock()
        .map_err(|_| "播放器不可用")?
        .get(id)
        .ok_or("播放会话已结束")?
        .try_send(req)
        .map_err(|_| "libmpv 会话不可用".into())
}

#[tauri::command]
pub fn youtube_libmpv_control(
    sessions: State<'_, Sessions>,
    session_id: String,
    property: String,
    value: f64,
) -> Result<(), String> {
    set_control(&sessions, &session_id, &property, value)
}

fn set_control(
    sessions: &Sessions,
    session_id: &str,
    property: &str,
    value: f64,
) -> Result<(), String> {
    if !value.is_finite() {
        return Err("无效的播放参数".into());
    }
    let (key, val) = match property {
        "pause" | "mute" => (
            if property == "pause" { "pause" } else { "mute" },
            if value == 0.0 { "no" } else { "yes" }.to_string(),
        ),
        "volume" => ("volume", value.clamp(0., 100.).to_string()),
        "speed" => ("speed", value.clamp(0.1, 8.).to_string()),
        "time-pos" => ("time-pos", value.max(0.).to_string()),
        _ => return Err("不支持的播放参数".into()),
    };
    send(sessions, session_id, Request::Control(key, val))
}

#[tauri::command]
pub fn youtube_libmpv_stop(sessions: State<'_, Sessions>, session_id: String) {
    if let Ok(mut all) = sessions.0.lock() {
        all.remove(&session_id);
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "Requires the Windows libmpv runtime"]
    async fn worker_frame_protocol_and_teardown() {
        let sessions = Sessions::default();
        let id = "test-playback";
        let media = Media {
            video: "av://lavfi:testsrc2=size=256x128:rate=25:duration=7".into(),
            audio: Some("av://lavfi:sine=duration=7".into()),
            agent: None,
            referer: None,
        };
        start_session(&sessions, id.into(), media, None, 0, true)
            .await
            .unwrap();
        let mut first = false;
        for _ in 0..120 {
            let frame = frame_bytes(&sessions, id).await.unwrap();
            if frame.len() > 32 {
                assert_eq!(frame.len(), 32 + 256 * 128 * 4);
                assert_eq!(u32::from_le_bytes(frame[20..24].try_into().unwrap()), 256);
                assert_eq!(u32::from_le_bytes(frame[24..28].try_into().unwrap()), 128);
                assert!(frame[32..].chunks_exact(4).all(|p| p[3] == 255));
                assert_eq!(frame[16], 1);
                first = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        assert!(first);
        assert!(set_control(&sessions, id, "unknown", 1.).is_err());
        assert!(set_control(&sessions, id, "speed", f64::NAN).is_err());
        set_control(&sessions, id, "volume", 38.).unwrap();
        set_control(&sessions, id, "mute", 1.).unwrap();
        set_control(&sessions, id, "speed", 1.5).unwrap();
        set_control(&sessions, id, "pause", 0.).unwrap();
        tokio::time::sleep(Duration::from_millis(360)).await;
        let next = frame_bytes(&sessions, id).await.unwrap();
        assert!(f64::from_le_bytes(next[..8].try_into().unwrap()) > 0.);
        assert_eq!(next[16], 0);
        sessions.0.lock().unwrap().remove(id);
        assert!(frame_bytes(&sessions, id).await.is_err());
    }
}
