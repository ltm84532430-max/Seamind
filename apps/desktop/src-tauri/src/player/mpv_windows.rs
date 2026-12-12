//! Windows loader for the stable libmpv client + software render ABI.
//! Keep the module loaded while mpv runs background threads, including teardown.
use super::Media;
use std::{
    ffi::{c_char, c_void, CStr, CString},
    os::windows::ffi::OsStrExt,
    ptr::{null, null_mut},
    sync::OnceLock,
};
use windows_sys::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
};
type Ptr = *mut c_void;

#[repr(C)]
struct Param {
    kind: i32,
    data: Ptr,
}
#[repr(C)]
struct Event {
    id: i32,
    error: i32,
    userdata: u64,
    data: Ptr,
}
#[repr(C)]
struct EndFile {
    reason: i32,
    error: i32,
}

macro_rules! api {
    ($($name:ident: ($($arg:ty),*) -> $ret:ty),+ $(,)?) => {
        struct Api{$($name:unsafe extern "C" fn($($arg),*) -> $ret),+}
        impl Api {
            fn load()->Option<Self>{
                let path=std::env::var_os("SEAMIND_LIBMPV_PATH").map(std::path::PathBuf::from)
                    .or_else(||crate::youtube_net::seamind_data_dir().map(|p|p.join("tools/mpv/libmpv-2.dll")))?;
                if !path.is_absolute(){return None}
                let wide:Vec<_>=path.as_os_str().encode_wide().chain([0]).collect();
                // Only look for dependencies next to the explicit DLL and in System32.
                unsafe {
                    let dll=LoadLibraryExW(wide.as_ptr(),null_mut(),LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
                    if dll.is_null(){return None}
                    let api=Self{$($name:std::mem::transmute::<unsafe extern "system" fn()->isize,unsafe extern "C" fn($($arg),*) -> $ret>(
                        GetProcAddress(dll,concat!(stringify!($name),"\0").as_ptr())?
                    )),+};
                    ((api.mpv_client_api_version)() >> 16 == 2).then_some(api)
                }
            }
        }
    }
}
api! {
    mpv_client_api_version:()->u32,
    mpv_create:()->Ptr, mpv_initialize:(Ptr)->i32, mpv_terminate_destroy:(Ptr)->(),
    mpv_set_option_string:(Ptr,*const c_char,*const c_char)->i32,
    mpv_set_property_string:(Ptr,*const c_char,*const c_char)->i32,
    mpv_get_property:(Ptr,*const c_char,i32,Ptr)->i32,
    mpv_command:(Ptr,*const *const c_char)->i32, mpv_wait_event:(Ptr,f64)->*const Event,
    mpv_render_context_create:(*mut Ptr,Ptr,*mut Param)->i32,
    mpv_render_context_set_update_callback:(Ptr,Option<unsafe extern "C" fn(Ptr)>,Ptr)->(),
    mpv_render_context_update:(Ptr)->u64, mpv_render_context_render:(Ptr,*mut Param)->i32,
    mpv_render_context_free:(Ptr)->(),
}
fn api() -> Option<&'static Api> {
    static API: OnceLock<Option<Api>> = OnceLock::new();
    API.get_or_init(Api::load).as_ref()
}
pub fn available() -> bool {
    api().is_some()
}

pub struct Decoder {
    api: &'static Api,
    handle: Ptr,
    ctx: Ptr,
    started: bool,
    require_audio: bool,
    first: bool,
    ended: bool,
    last_position: f64,
    duration: f64,
    started_at: std::time::Instant,
}
impl Drop for Decoder {
    fn drop(&mut self) {
        unsafe {
            if !self.ctx.is_null() {
                (self.api.mpv_render_context_free)(self.ctx);
            }
            (self.api.mpv_terminate_destroy)(self.handle);
        }
    }
}
fn check(code: i32) -> Result<(), String> {
    if code < 0 {
        Err(format!("libmpv 操作失败（{code}）"))
    } else {
        Ok(())
    }
}
fn string(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| "播放参数无效".into())
}
unsafe extern "C" fn wake(_: Ptr) {} // The view polls update() at its own presentation rate.
const END: Param = Param {
    kind: 0,
    data: null_mut(),
};

impl Decoder {
    pub fn open(
        media: &Media,
        proxy: Option<&str>,
        start: u64,
        paused: bool,
    ) -> Result<Self, String> {
        let api = api().ok_or("未安装兼容的 libmpv 2")?;
        let handle = unsafe { (api.mpv_create)() };
        if handle.is_null() {
            return Err("无法创建 libmpv 实例".into());
        }
        let mut d = Self {
            api,
            handle,
            ctx: null_mut(),
            started: false,
            require_audio: media.audio.is_some(),
            first: false,
            ended: false,
            last_position: start as f64,
            duration: 0.,
            started_at: std::time::Instant::now(),
        };
        let option = |name: &str, value: &str| {
            check(unsafe {
                (api.mpv_set_option_string)(handle, string(name)?.as_ptr(), string(value)?.as_ptr())
            })
            .map_err(|_| format!("libmpv 选项不可用（{name}）"))
        };
        for (k, v) in [
            ("config", "no"),
            ("load-scripts", "no"),
            ("ytdl", "no"),
            ("vo", "libmpv"),
            ("idle", "yes"),
            ("keep-open", "yes"),
            ("terminal", "no"),
            ("network-timeout", "15"),
            ("pause", if paused { "yes" } else { "no" }),
        ] {
            option(k, v)?;
        }
        #[cfg(test)]
        option("ao", "null")?;
        if let Some(p) = proxy {
            option("http-proxy", p)?;
        }
        if let Some(s) = &media.agent {
            option("user-agent", s)?;
        }
        if let Some(s) = &media.referer {
            option("referrer", s)?;
        }
        if let Some(s) = &media.audio {
            // The singular audio-file switch is a CLI alias unavailable in
            // libmpv. audio-files is a Windows path list, so prevent a second entry.
            if s.contains(';') {
                return Err("音频地址包含无效分隔符".into());
            }
            option("audio-files", s)?;
        }
        if start > 0 {
            option("start", &start.to_string())?;
        }
        let url = string(&media.video)?;
        unsafe {
            check((api.mpv_initialize)(handle))?;
            let mut params = [
                Param {
                    kind: 1,
                    data: c"sw".as_ptr() as Ptr,
                },
                END,
            ];
            check((api.mpv_render_context_create)(
                &mut d.ctx,
                handle,
                params.as_mut_ptr(),
            ))?;
            (api.mpv_render_context_set_update_callback)(d.ctx, Some(wake), null_mut());
            check((api.mpv_command)(
                handle,
                [c"loadfile".as_ptr(), url.as_ptr(), null()].as_ptr(),
            ))?;
        }
        Ok(d)
    }
    pub fn control(&mut self, name: &str, value: &str) {
        if let (Ok(k), Ok(v)) = (string(name), string(value)) {
            unsafe {
                (self.api.mpv_set_property_string)(self.handle, k.as_ptr(), v.as_ptr());
            }
        }
    }
    pub(crate) fn number(&self, key: &CStr) -> Option<f64> {
        let mut n = 0_f64;
        let code = unsafe {
            (self.api.mpv_get_property)(self.handle, key.as_ptr(), 5, (&mut n as *mut f64).cast())
        };
        (code >= 0 && n.is_finite()).then_some(n)
    }
    fn flag(&self, key: &CStr) -> bool {
        let mut n = 0_i32;
        let code = unsafe {
            (self.api.mpv_get_property)(self.handle, key.as_ptr(), 3, (&mut n as *mut i32).cast())
        };
        code >= 0 && n != 0
    }
    fn events(&mut self) -> Result<(), String> {
        loop {
            let event = unsafe { &*(self.api.mpv_wait_event)(self.handle, 0.) };
            match event.id {
                0 => break,
                1 => return Err("libmpv 已关闭".into()),
                7 => {
                    if event.data.is_null() {
                        return Err("libmpv 未能打开视频".into());
                    }
                    let end = unsafe { &*event.data.cast::<EndFile>() };
                    if end.reason != 0 || !self.first {
                        return Err(format!("libmpv 无法读取或解码视频（{}）", end.error));
                    }
                    self.ended = true;
                }
                21 => self.started = true, // MPV_EVENT_PLAYBACK_RESTART
                _ => {}
            }
        }
        if !self.first && self.started_at.elapsed().as_secs() > 22 {
            return Err("libmpv 首帧超时".into());
        }
        Ok(())
    }
    pub fn frame(&mut self) -> Result<Vec<u8>, String> {
        self.events()?;
        self.last_position = self.number(c"time-pos").unwrap_or(self.last_position);
        self.duration = self.number(c"duration").unwrap_or(self.duration);
        let updated = unsafe { (self.api.mpv_render_context_update)(self.ctx) } & 1 != 0;
        // Fixed little-endian header, followed by optional RGBA. Do not present
        // the renderer's initial blank surface before playback has restarted.
        let mut bytes = vec![0; 32];
        bytes[..8].copy_from_slice(&self.last_position.to_le_bytes());
        bytes[8..16].copy_from_slice(&self.duration.to_le_bytes());
        bytes[16] = self.flag(c"pause") as u8;
        bytes[17] = self.flag(c"paused-for-cache") as u8;
        bytes[18] = (self.ended || self.flag(c"eof-reached")) as u8;
        if self.started
            && !self.first
            && self.require_audio
            && self.number(c"audio-params/samplerate").is_none()
        {
            if self.started_at.elapsed().as_secs() > 16 {
                return Err("libmpv 无法读取或解码音频".into());
            }
            return Ok(bytes);
        }
        if !self.started || (self.first && !updated) {
            return Ok(bytes);
        }
        let (Some(w), Some(h)) = (self.number(c"dwidth"), self.number(c"dheight")) else {
            return Ok(bytes);
        };
        if w < 1. || h < 1. {
            return Ok(bytes);
        }
        let scale = (1280. / w).min(720. / h).min(1.);
        let mut size = [
            (w * scale).round().max(1.) as i32,
            (h * scale).round().max(1.) as i32,
        ];
        let mut stride = size[0] as usize * 4;
        bytes[20..24].copy_from_slice(&size[0].to_le_bytes());
        bytes[24..28].copy_from_slice(&size[1].to_le_bytes());
        bytes.resize(32 + stride * size[1] as usize, 0);
        let mut block = 0_i32;
        let mut params = [
            Param {
                kind: 17,
                data: size.as_mut_ptr().cast(),
            },
            Param {
                kind: 18,
                data: c"rgb0".as_ptr() as Ptr,
            },
            Param {
                kind: 19,
                data: (&mut stride as *mut usize).cast(),
            },
            Param {
                kind: 20,
                data: bytes[32..].as_mut_ptr().cast(),
            },
            Param {
                kind: 12,
                data: (&mut block as *mut i32).cast(),
            },
            END,
        ];
        check(unsafe { (self.api.mpv_render_context_render)(self.ctx, params.as_mut_ptr()) })?;
        for pixel in bytes[32..].chunks_exact_mut(4) {
            pixel[3] = 255;
        }
        self.first = true;
        Ok(bytes)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Requires the Windows libmpv runtime"]
    fn embedded_frames_and_controls() {
        let media = Media {
            video: "av://lavfi:testsrc2=size=320x180:rate=25:duration=8".into(),
            audio: Some("av://lavfi:sine=frequency=440:duration=8".into()),
            agent: None,
            referer: None,
        };
        let mut d = Decoder::open(&media, None, 0, true).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let bytes = d.frame().unwrap();
            if bytes.len() > 32 {
                assert_eq!(bytes.len(), 32 + 320 * 180 * 4);
                assert!(bytes[32..].chunks_exact(4).any(|p| p[0] > 150 && p[2] < 80));
                assert_eq!(bytes[16], 1);
                break;
            }
            assert!(std::time::Instant::now() < until, "no decoded frame");
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(d.number(c"audio-params/samplerate").unwrap() > 0.);
        d.control("mute", "yes");
        d.control("speed", "1.5");
        d.control("pause", "no");
        assert!(d.flag(c"mute"));
        assert_eq!(d.number(c"speed"), Some(1.5));
        std::thread::sleep(std::time::Duration::from_millis(300));
        d.frame().unwrap();
        assert!(d.last_position > 0.);
    }
}
