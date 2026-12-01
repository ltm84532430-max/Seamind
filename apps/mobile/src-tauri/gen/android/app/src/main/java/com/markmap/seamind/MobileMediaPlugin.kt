package com.markmap.seamind

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class NativePlayArgs {
    lateinit var url: String
    lateinit var title: String
    var startSeconds: Double = 0.0
}

@InvokeArg
class NativeSyncArgs {
    lateinit var url: String
    lateinit var title: String
    var positionSeconds: Double = 0.0
    var playing: Boolean = false
}

@TauriPlugin
class MobileMediaPlugin(private val activity: Activity) : Plugin(activity) {
    private var webView: WebView? = null
    private var latest: NativeSyncArgs? = null
    private var handedOff = false

    override fun load(webView: WebView) {
        this.webView = webView
    }

    override fun onPause(activity: AppCompatActivity) {
        val state = latest
        if (state?.playing == true && !handedOff) {
            try {
                startPlayback(state.url, state.title, state.positionSeconds)
                handedOff = true
            } catch (error: Exception) {
                Log.e("SeamindMedia", "Could not hand playback to Media3", error)
            }
        }
        webView?.evaluateJavascript("window.dispatchEvent(new Event('seamind-native-pause'))", null)
    }

    override fun onResume(activity: AppCompatActivity) {
        if (handedOff) {
            webView?.post {
                webView?.evaluateJavascript("window.dispatchEvent(new Event('seamind-native-resume'))", null)
            }
        }
    }

    private fun startPlayback(url: String, title: String, positionSeconds: Double) {
        val intent = Intent(activity, PlaybackService::class.java).apply {
            action = PlaybackService.ACTION_PLAY
            putExtra(PlaybackService.EXTRA_URL, url)
            putExtra(PlaybackService.EXTRA_TITLE, title)
            putExtra(PlaybackService.EXTRA_POSITION_MS, (positionSeconds * 1000).toLong())
        }
        ContextCompat.startForegroundService(activity, intent)
    }

    @Command
    fun sync(invoke: Invoke) {
        val args = invoke.parseArgs(NativeSyncArgs::class.java)
        if (args.url.startsWith("https://") && args.positionSeconds.isFinite() && args.positionSeconds >= 0.0 && !handedOff) {
            latest = args
        }
        invoke.resolve(JSObject())
    }

    @Command
    fun play(invoke: Invoke) {
        val args = invoke.parseArgs(NativePlayArgs::class.java)
        if (!args.url.startsWith("https://")) {
            invoke.reject("后台播放需要 HTTPS DASH 地址。")
            return
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1007)
        }
        try {
            startPlayback(args.url, args.title, args.startSeconds)
            handedOff = true
            invoke.resolve(JSObject())
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法启动后台播放。")
        }
    }

    @Command
    fun pause(invoke: Invoke) {
        PlaybackService.instance?.pausePlayback()
        invoke.resolve(JSObject())
    }

    @Command
    fun status(invoke: Invoke) {
        val state = PlaybackService.instance?.status()
        val result = JSObject()
        result.put("active", state?.active ?: false)
        result.put("playing", state?.playing ?: false)
        result.put("positionSeconds", state?.positionSeconds ?: 0.0)
        result.put("durationSeconds", state?.durationSeconds)
        invoke.resolve(result)
    }

    @Command
    fun stop(invoke: Invoke) {
        PlaybackService.instance?.stopPlayback()
        handedOff = false
        latest = null
        invoke.resolve(JSObject())
    }
}
