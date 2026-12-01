package com.markmap.seamind

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.AudioAttributes
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/** Owns DASH audio after the WebView is backgrounded; Media3 supplies audio focus and controls. */
class PlaybackService : MediaSessionService() {
    data class PlaybackStatus(
        val active: Boolean,
        val playing: Boolean,
        val positionSeconds: Double,
        val durationSeconds: Double?,
    )

    private lateinit var player: ExoPlayer
    private lateinit var session: MediaSession

    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Seamind playback", NotificationManager.IMPORTANCE_LOW)
            )
        }
        player = ExoPlayer.Builder(this).build().apply {
            setAudioAttributes(AudioAttributes.DEFAULT, true)
            setHandleAudioBecomingNoisy(true)
        }
        session = MediaSession.Builder(this, player).build()
        player.addListener(object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) {
                if (player.mediaItemCount > 0) {
                    val notification = buildNotification()
                    if (player.playWhenReady && player.playbackState != Player.STATE_ENDED) {
                        startForeground(NOTIFICATION_ID, notification)
                    } else {
                        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
                    }
                }
            }
        })
        instance = this
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession = session

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val result = super.onStartCommand(intent, flags, startId)
        if (intent?.action == ACTION_PAUSE) player.pause()
        if (intent?.action == ACTION_RESUME) player.play()
        if (intent?.action == ACTION_PLAY) {
            val url = intent.getStringExtra(EXTRA_URL)
            if (!url.isNullOrBlank() && url.startsWith("https://")) {
                val title = intent.getStringExtra(EXTRA_TITLE) ?: "Seamind"
                val position = intent.getLongExtra(EXTRA_POSITION_MS, 0L).coerceAtLeast(0L)
                val item = MediaItem.Builder()
                    .setUri(url)
                    .setMimeType(MimeTypes.APPLICATION_MPD)
                    .setMediaMetadata(MediaMetadata.Builder().setTitle(title).build())
                    .build()
                player.setMediaItem(item)
                player.prepare()
                player.seekTo(position)
                player.play()
                startForeground(NOTIFICATION_ID, buildNotification())
            }
        }
        return result
    }

    @OptIn(UnstableApi::class)
    private fun buildNotification(): Notification {
        val playing = player.playWhenReady && player.playbackState != Player.STATE_ENDED
        val action = if (playing) ACTION_PAUSE else ACTION_RESUME
        val icon = if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val label = if (playing) "Pause" else "Play"
        val control = PendingIntent.getService(
            this, if (playing) 1 else 2,
            Intent(this, PlaybackService::class.java).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL_ID) else Notification.Builder(this)
        return builder
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(player.currentMediaItem?.mediaMetadata?.title ?: "Seamind")
            .setContentIntent(PendingIntent.getActivity(
                this, 0, Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(icon, label, control).build())
            .setStyle(Notification.MediaStyle().setMediaSession(session.platformToken).setShowActionsInCompactView(0))
            .build()
    }

    override fun onUpdateNotification(session: MediaSession, startInForegroundRequired: Boolean) {
        if (player.mediaItemCount == 0) return
        val notification = buildNotification()
        if (startInForegroundRequired) startForeground(NOTIFICATION_ID, notification)
        else getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }

    fun pausePlayback() = player.pause()

    fun stopPlayback() {
        player.stop()
        player.clearMediaItems()
        stopForeground(true)
        getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
        stopSelf()
    }

    fun status(): PlaybackStatus {
        val duration = player.duration.takeIf { it > 0L }?.div(1000.0)
        return PlaybackStatus(
            active = player.mediaItemCount > 0,
            playing = player.playWhenReady && player.playbackState != Player.STATE_ENDED,
            positionSeconds = player.currentPosition.coerceAtLeast(0L) / 1000.0,
            durationSeconds = duration,
        )
    }

    override fun onDestroy() {
        instance = null
        session.release()
        player.release()
        super.onDestroy()
    }

    companion object {
        const val ACTION_PLAY = "com.markmap.seamind.PLAY_DASH"
        const val ACTION_PAUSE = "com.markmap.seamind.PAUSE_DASH"
        const val ACTION_RESUME = "com.markmap.seamind.RESUME_DASH"
        const val CHANNEL_ID = "seamind_playback"
        const val NOTIFICATION_ID = 1001
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_POSITION_MS = "positionMs"
        @Volatile var instance: PlaybackService? = null
            private set
    }
}
