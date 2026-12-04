#[cfg(windows)]
use std::{
    fs,
    io::Read,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

#[cfg(windows)]
#[tauri::command]
pub async fn print_markdown_pdf(
    webview: tauri::Webview,
    path: String,
    landscape: bool,
) -> Result<(), String> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
            COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
        },
        PrintToPdfCompletedHandler,
    };
    use windows_core::{Interface, PCWSTR};

    let destination = Path::new(&path);
    let parent = destination
        .parent()
        .filter(|parent| parent.is_dir())
        .filter(|_| destination.is_absolute())
        .filter(|_| {
            destination
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
        })
        .ok_or_else(|| "请选择有效的 PDF 保存位置。".to_string())?;
    let pending = Arc::new(PendingPdf(
        parent.join(format!(".seamind-pdf-{}.pdf", uuid::Uuid::new_v4())),
    ));

    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = Arc::new(Mutex::new(Some(sender)));
    let print_file = pending.clone();
    webview
        .with_webview(move |platform| {
            let on_completion = sender.clone();
            let result = (|| -> windows_core::Result<()> {
                let path: Vec<u16> = print_file
                    .0
                    .as_os_str()
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();
                let callback =
                    PrintToPdfCompletedHandler::create(Box::new(move |status, saved| {
                        let result = status
                            .map_err(|error| format!("生成 PDF 失败：{error}"))
                            .and_then(|()| {
                                if saved {
                                    Ok(())
                                } else {
                                    Err("浏览器未能生成 PDF。".to_string())
                                }
                            });
                        // The callback owns the temporary path if the caller times out.
                        drop(print_file);
                        if let Some(sender) =
                            on_completion.lock().ok().and_then(|mut slot| slot.take())
                        {
                            let _ = sender.send(result);
                        }
                        Ok(())
                    }));
                // WebView2 COM interfaces must be used on the WebView's UI thread.
                unsafe {
                    let core = platform
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_7>()?;
                    let environment = platform.environment().cast::<ICoreWebView2Environment6>()?;
                    let settings = environment.CreatePrintSettings()?;
                    settings.SetOrientation(if landscape {
                        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
                    } else {
                        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
                    })?;
                    settings.SetPageWidth(210.0 / 25.4)?;
                    settings.SetPageHeight(297.0 / 25.4)?;
                    settings.SetMarginTop(0.0)?;
                    settings.SetMarginBottom(0.0)?;
                    settings.SetMarginLeft(0.0)?;
                    settings.SetMarginRight(0.0)?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    core.PrintToPdf(PCWSTR(path.as_ptr()), &settings, &callback)
                }
            })();
            if let Err(error) = result {
                if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                    let _ = sender.send(Err(format!("无法启动 PDF 导出：{error}")));
                }
            }
        })
        .map_err(|error| format!("无法访问文档浏览器：{error}"))?;

    tokio::time::timeout(Duration::from_secs(90), receiver)
        .await
        .map_err(|_| "PDF 导出超时。".to_string())?
        .map_err(|_| "PDF 导出已中断。".to_string())??;
    let mut signature = [0; 5];
    fs::File::open(&pending.0)
        .and_then(|mut file| file.read_exact(&mut signature))
        .map_err(|error| format!("无法读取生成的 PDF：{error}"))?;
    if &signature != b"%PDF-" {
        return Err("生成的文件不是有效的 PDF。".to_string());
    }
    fs::rename(&pending.0, destination).map_err(|error| format!("保存 PDF 失败：{error}"))?;
    Ok(())
}

#[cfg(windows)]
struct PendingPdf(PathBuf);

#[cfg(windows)]
impl Drop for PendingPdf {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn print_markdown_pdf(
    _webview: tauri::Webview,
    path: String,
    landscape: bool,
) -> Result<(), String> {
    let _ = (path, landscape);
    Err("当前平台不支持通过 WebView2 直接保存 PDF。".to_string())
}
