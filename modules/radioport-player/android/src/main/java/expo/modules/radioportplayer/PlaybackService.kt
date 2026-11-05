package expo.modules.radioportplayer

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSourceBitmapLoader
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * 后台播放的前台服务（类型 mediaPlayback）。
 *
 * 只负责把 PlayerHost 的播放器包成 MediaSession；通知栏（上一首 / 播放暂停 / 下一首 / 进度条）、
 * 锁屏、耳机和蓝牙按键都由 Media3 根据会话处理。开始播放时 Media3 自动把服务提到前台，
 * 暂停超过 10 分钟后退出前台（通知留着）；PlayerHost.stop 清空播放列表时撤掉通知。
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
  private var session: MediaSession? = null

  override fun onCreate() {
    super.onCreate()
    setMediaNotificationProvider(
      DefaultMediaNotificationProvider.Builder(this)
        .setChannelId(CHANNEL_ID)
        .setChannelName(R.string.radioport_player_channel_name)
        .build()
        .apply { setSmallIcon(R.drawable.radioport_player_notification) },
    )

    // 封面和音频一样允许 http / https 互相跳转，带桌面 UA
    val http = DefaultHttpDataSource.Factory()
      .setAllowCrossProtocolRedirects(true)
      .setUserAgent(PlayerHost.DEFAULT_USER_AGENT)
    val bitmapLoader = DataSourceBitmapLoader.Builder(this)
      .setDataSourceFactory(DefaultDataSource.Factory(this, http))
      // 和 Media3 默认一样：先按两倍上限解码，再由会话缩到上限
      .setMaximumOutputDimension(MediaSession.getBitmapDimensionLimit(this) * 2 - 1)
      .build()

    val builder = MediaSession.Builder(this, PlayerHost.sessionPlayer(this))
      .setId(SESSION_ID)
      .setBitmapLoader(bitmapLoader)
    // 点通知回到 App
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
      builder.setSessionActivity(
        PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
      )
    }
    session = builder.build()
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

  override fun onDestroy() {
    // 播放器属于 PlayerHost（整个进程共用），这里只释放会话
    session?.release()
    session = null
    super.onDestroy()
  }

  private companion object {
    const val CHANNEL_ID = "radioport_playback"
    const val SESSION_ID = "radioport"
  }
}
