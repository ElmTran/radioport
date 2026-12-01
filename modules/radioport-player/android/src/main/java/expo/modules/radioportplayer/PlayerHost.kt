package expo.modules.radioportplayer

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheKeyFactory
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import java.util.concurrent.atomic.AtomicBoolean

/** 一首歌。字段含义见 src/player/types.ts 的 EngineTrack */
internal data class Track(
  val id: String,
  val url: String,
  val title: String,
  val artist: String,
  val album: String?,
  val artwork: String?,
  val durationMs: Long?,
  val headers: Map<String, String>,
  val cacheKey: String?,
)

/** updateMetadata 的参数：null 表示这一项不变 */
internal data class MetadataPatch(
  val title: String?,
  val artist: String?,
  val album: String?,
  val artwork: String?,
  val durationMs: Long?,
)

/**
 * 进程里唯一的播放器。PlaybackService 的 MediaSession 和 JS 模块操作的是同一个 ExoPlayer。
 *
 * 只放当前这一首，队列、播放模式、取链都在 JS。
 * 除了标注的以外，方法都要在主线程调用（ExoPlayer 建在主线程上）。
 * 事件通过 sink 交给 JS 模块；进度用主线程 Handler 计时，不依赖 JS 的定时器，App 在后台也照常发。
 */
@OptIn(UnstableApi::class)
internal object PlayerHost {
  /** 和 src/core/sdk/http.ts、src/core/source/script-request.ts 一样的桌面浏览器 UA */
  const val DEFAULT_USER_AGENT =
    "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36"

  private const val PROGRESS_INTERVAL_MS = 250L
  private const val USER_AGENT = "User-Agent"
  private const val TAG = "RadioportPlayer"

  /** 事件出口，JS 模块创建时接上。可以在任意线程读 */
  @Volatile var sink: ((Map<String, Any?>) -> Unit)? = null

  private val main = Handler(Looper.getMainLooper())

  private var exo: ExoPlayer? = null
  private var sessionPlayer: RemoteControlPlayer? = null
  private var controller: ListenableFuture<MediaController>? = null

  /** 当前这一首。事件都用它的 id */
  private var current: Track? = null

  /** 当前这一首的整首后台缓存任务（CacheWriter），切歌或 stop 时取消 */
  @Volatile private var prefetchJob: PrefetchJob? = null

  /** 当前这一首请求音频时带的头（含 UA），loader 线程读 */
  @Volatile private var requestHeaders: Map<String, String> = mapOf(USER_AGENT to DEFAULT_USER_AGENT)

  // 状态事件去重：同一首、同样的 status 和 playing 不重复发
  private var lastState: Triple<String, String, Boolean>? = null

  private val progressTick = object : Runnable {
    override fun run() {
      emitProgress()
      if (exo?.isPlaying == true) main.postDelayed(this, PROGRESS_INTERVAL_MS)
    }
  }

  // ------------------------------------------------------------ 播放器

  /** MediaSession 用的播放器（带上一首 / 下一首）。第一次调用时创建 ExoPlayer */
  fun sessionPlayer(context: Context): Player {
    ensurePlayer(context)
    return sessionPlayer!!
  }

  private fun ensurePlayer(context: Context): ExoPlayer {
    exo?.let { return it }
    val app = context.applicationContext
    val attrs = AudioAttributes.Builder()
      .setUsage(C.USAGE_MEDIA)
      .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
      .build()
    // 音源给的都是单个文件（mp3 / flac / m4a），一律按渐进式下载处理。
    // DefaultMediaSourceFactory 遇到 .m3u8 之类没引入的格式会直接抛异常，这里改成播放出错
    val player = ExoPlayer.Builder(app)
      .setMediaSourceFactory(ProgressiveMediaSource.Factory(dataSourceFactory(app)))
      .setAudioAttributes(attrs, /* handleAudioFocus= */ true)
      .setHandleAudioBecomingNoisy(true)
      .setWakeMode(C.WAKE_MODE_NETWORK)
      .setLooper(Looper.getMainLooper())
      .build()
    player.addListener(listener)
    exo = player
    sessionPlayer = RemoteControlPlayer(player) { action -> emit("type" to "remote", "action" to action) }
    return player
  }

  /**
   * 网络：DefaultHttpDataSource，允许 http 和 https 互相跳转（音源给的链接常见）；
   * 请求头用当前这一首的 EngineTrack.headers，没给 UA 时用桌面 UA。
   * 播放器里只有当前这一首，所以头直接取 requestHeaders，不按链接对应。
   *
   * 缓存：有 cacheKey 的走 CacheDataSource，key 就是 cacheKey（MediaItem.customCacheKey → DataSpec.key），
   * 和链接无关；没有 cacheKey 的直接请求，不读也不写缓存。
   */
  private fun dataSourceFactory(context: Context): DataSource.Factory {
    // 不用 setUserAgent：它会盖掉请求头里的 User-Agent，JS 就没法按曲目改 UA 了
    val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
    val upstream = ResolvingDataSource.Factory(DefaultDataSource.Factory(context, http)) { spec ->
      val scheme = spec.uri.scheme?.lowercase()
      if (scheme == "http" || scheme == "https") spec.withAdditionalHeaders(requestHeaders) else spec
    }
    val cached = CacheDataSource.Factory()
      .setCache(AudioCache.get(context))
      .setCacheKeyFactory(CacheKeyFactory { spec -> checkNotNull(spec.key) { "缓存请求必须带 cacheKey" } })
      .setUpstreamDataSourceFactory(upstream)
      .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    val cacheOnly = CacheDataSource.Factory()
      .setCache(AudioCache.get(context))
      .setCacheKeyFactory(CacheKeyFactory { spec -> checkNotNull(spec.key) { "缓存请求必须带 cacheKey" } })
      .setCacheWriteDataSinkFactory(null)
      .setUpstreamDataSourceFactory(null)
    return DataSource.Factory { CacheKeyRouting(cached.createDataSource(), cacheOnly.createDataSource(), upstream.createDataSource()) }
  }

  /**
   * 绑定 PlaybackService，让它创建 MediaSession（通知栏、锁屏、耳机按键都靠它）。
   * 绑定一直保持到进程结束：暂停时服务不在前台，没有绑定的话系统会把服务连同会话一起停掉。
   * 断开了（服务崩溃等）下次 load 时重新绑定。
   */
  private fun ensureService(context: Context) {
    controller?.let { future ->
      if (!future.isDone) return
      val connected = runCatching { future.get().isConnected }.getOrDefault(false)
      if (connected) return
      MediaController.releaseFuture(future)
    }
    val app = context.applicationContext
    val token = SessionToken(app, ComponentName(app, PlaybackService::class.java))
    controller = MediaController.Builder(app, token)
      .setApplicationLooper(Looper.getMainLooper())
      .buildAsync()
  }

  // ------------------------------------------------------------ 给 JS 的操作

  fun load(context: Context, track: Track, autoplay: Boolean, startMs: Long) {
    val player = ensurePlayer(context)
    ensureService(context)
    main.removeCallbacks(progressTick)
    current = track
    lastState = null
    val headers = LinkedHashMap<String, String>()
    if (track.headers.keys.none { it.equals(USER_AGENT, ignoreCase = true) }) {
      headers[USER_AGENT] = DEFAULT_USER_AGENT
    }
    headers.putAll(track.headers)
    requestHeaders = headers

    val item = MediaItem.Builder()
      .setMediaId(track.id)
      .setUri(track.url)
      .setCustomCacheKey(track.cacheKey?.takeIf { it.isNotEmpty() })
      .setMediaMetadata(track.toMetadata())
      .build()
    player.setMediaItem(item, startMs.coerceAtLeast(0))
    player.playWhenReady = autoplay
    player.prepare()
    startPrefetch(context.applicationContext, track, headers)
  }

  /**
   * 播放 HTTP(S) 歌曲且带 cacheKey 时，并行启动 Media3 CacheWriter 把整首拉进 SimpleCache：
   * 既避免播放中途链接过期，也让 R2 后台转存拿到完整音频文件。
   */
  private fun startPrefetch(app: Context, track: Track, headers: Map<String, String>) {
    prefetchJob?.cancel()
    prefetchJob = null
    val key = track.cacheKey?.takeIf { it.isNotEmpty() } ?: return
    val uri = Uri.parse(track.url)
    val scheme = uri.scheme?.lowercase()
    if (scheme != "http" && scheme != "https") return

    val job = PrefetchJob(app, track.id, uri, key, HashMap(headers)) { id, cacheKey, size, mime ->
      val body = mutableListOf<Pair<String, Any?>>(
        "type" to "cached",
        "id" to id,
        "cacheKey" to cacheKey,
        "size" to size.toDouble(),
      )
      if (!mime.isNullOrEmpty()) body += "mime" to mime
      emit(*body.toTypedArray())
    }
    prefetchJob = job
    job.start()
  }

  fun play() {
    val player = exo ?: return
    // 出错或播完后点播放：重新准备 / 回到开头（和通知栏的播放键一致）
    when (player.playbackState) {
      Player.STATE_IDLE -> if (player.mediaItemCount > 0) player.prepare()
      Player.STATE_ENDED -> player.seekToDefaultPosition()
    }
    player.play()
  }

  fun pause() {
    exo?.pause()
  }

  fun seekTo(ms: Long) {
    exo?.seekTo(ms.coerceAtLeast(0))
  }

  fun stop() {
    val player = exo ?: return
    prefetchJob?.cancel()
    prefetchJob = null
    main.removeCallbacks(progressTick)
    player.stop()
    // 播放列表清空后 Media3 会撤掉通知、退出前台
    player.clearMediaItems()
    current = null
  }

  fun updateMetadata(id: String, patch: MetadataPatch) {
    val track = current?.takeIf { it.id == id } ?: return
    val next = track.copy(
      title = patch.title ?: track.title,
      artist = patch.artist ?: track.artist,
      album = patch.album ?: track.album,
      artwork = patch.artwork ?: track.artwork,
      durationMs = patch.durationMs ?: track.durationMs,
    )
    current = next
    val player = exo ?: return
    val item = player.currentMediaItem ?: return
    if (item.mediaId != id) return
    // 链接和缓存 key 没变，ExoPlayer 只更新 metadata，不会重新缓冲
    player.replaceMediaItem(player.currentMediaItemIndex, item.buildUpon().setMediaMetadata(next.toMetadata()).build())
  }

  private fun Track.toMetadata(): MediaMetadata =
    MediaMetadata.Builder()
      .setTitle(title)
      .setArtist(artist)
      .setAlbumTitle(album)
      .setArtworkUri(artwork?.takeIf { it.isNotEmpty() }?.let(Uri::parse))
      .setDurationMs(durationMs?.takeIf { it > 0 })
      .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
      .setIsBrowsable(false)
      .setIsPlayable(true)
      .build()

  // ------------------------------------------------------------ 事件

  private val listener = object : Player.Listener {
    override fun onPlaybackStateChanged(playbackState: Int) {
      emitState()
      when (playbackState) {
        Player.STATE_ENDED -> current?.let { emit("type" to "ended", "id" to it.id) }
        // 准备好但没在播（恢复会话、暂停中 seek 完）：发一次进度，让界面显示位置和时长
        Player.STATE_READY -> {
          val mime = exo?.audioFormat?.containerMimeType ?: exo?.audioFormat?.sampleMimeType
          AudioCache.rememberMime(current?.cacheKey, mime)
          if (exo?.isPlaying != true) emitProgress()
        }
      }
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
      emitState()
      main.removeCallbacks(progressTick)
      if (isPlaying) main.post(progressTick) else emitProgress()
    }

    override fun onPlayerErrorChanged(error: PlaybackException?) {
      emitState()
    }

    override fun onPlayerError(error: PlaybackException) {
      val id = current?.id ?: return
      val httpStatus = generateSequence<Throwable>(error) { it.cause }
        .filterIsInstance<HttpDataSource.InvalidResponseCodeException>()
        .firstOrNull()
        ?.responseCode
      val message = listOfNotNull(error.message, error.cause?.message).distinct().joinToString("：")
      val body = mutableListOf<Pair<String, Any?>>(
        "type" to "error",
        "id" to id,
        "code" to error.errorCodeName,
        "message" to message,
      )
      if (httpStatus != null) body += "httpStatus" to httpStatus
      emit(*body.toTypedArray())
    }

    override fun onPositionDiscontinuity(
      oldPosition: Player.PositionInfo,
      newPosition: Player.PositionInfo,
      reason: Int,
    ) {
      if (reason == Player.DISCONTINUITY_REASON_SEEK || reason == Player.DISCONTINUITY_REASON_SEEK_ADJUSTMENT) {
        emitProgress()
      }
    }
  }

  /** 原生这边的操作失败（不是播放出错），比如 load 时 ExoPlayer 抛了异常 */
  fun reportFailure(id: String, e: Exception) {
    emit("type" to "error", "id" to id, "code" to "ERROR_CODE_NATIVE", "message" to (e.message ?: e.toString()))
  }

  private fun emitState() {
    val player = exo ?: return
    val id = current?.id ?: return
    val status = when {
      player.playerError != null -> "error"
      player.playbackState == Player.STATE_BUFFERING -> "buffering"
      player.playbackState == Player.STATE_READY -> "ready"
      player.playbackState == Player.STATE_ENDED -> "ended"
      else -> "idle"
    }
    val state = Triple(id, status, player.isPlaying)
    if (state == lastState) return
    lastState = state
    emit("type" to "state", "id" to id, "status" to status, "playing" to state.third)
  }

  private fun emitProgress() {
    val player = exo ?: return
    val track = current ?: return
    val duration = player.duration.takeIf { it != C.TIME_UNSET } ?: track.durationMs ?: 0L
    emit(
      "type" to "progress",
      "id" to track.id,
      "positionMs" to player.currentPosition.toDouble(),
      "durationMs" to duration.toDouble(),
      "bufferedMs" to player.bufferedPosition.toDouble(),
    )
  }

  private fun emit(vararg body: Pair<String, Any?>) {
    // 在播放器回调里，抛出去会让 App 崩掉；JS 那边出问题只丢掉这一个事件
    try {
      sink?.invoke(mapOf(*body))
    } catch (e: Exception) {
      Log.w(TAG, "事件没发出去：${body.firstOrNull()?.second}", e)
    }
  }
}

/**
 * 按 DataSpec 分流：
 * - radioport-cache:// 强制只读本地缓存（离线或链接已过期仍可直接播）
 * - 带 key（EngineTrack.cacheKey）的走缓存 + 上游
 * - 没有 key 的直接请求
 */
@OptIn(UnstableApi::class)
private class CacheKeyRouting(
  private val cached: DataSource,
  private val cacheOnly: DataSource,
  private val direct: DataSource,
) : DataSource {
  private var active: DataSource? = null

  override fun addTransferListener(transferListener: TransferListener) {
    cached.addTransferListener(transferListener)
    cacheOnly.addTransferListener(transferListener)
    direct.addTransferListener(transferListener)
  }

  override fun open(dataSpec: DataSpec): Long {
    val source = when {
      dataSpec.uri.scheme == AudioCache.LOCAL_CACHE_SCHEME -> cacheOnly
      dataSpec.key != null -> cached
      else -> direct
    }
    active = source
    return source.open(dataSpec)
  }

  override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
    checkNotNull(active) { "还没 open" }.read(buffer, offset, length)

  override fun getUri(): Uri? = active?.uri

  override fun getResponseHeaders(): Map<String, List<String>> = active?.responseHeaders ?: emptyMap()

  override fun close() {
    val source = active ?: return
    active = null
    source.close()
  }
}

/** 单首音频的后台整首缓存任务（Media3 CacheWriter） */
@OptIn(UnstableApi::class)
private class PrefetchJob(
  private val app: Context,
  private val trackId: String,
  private val uri: Uri,
  private val cacheKey: String,
  private val headers: Map<String, String>,
  private val onCached: (id: String, cacheKey: String, size: Long, mime: String?) -> Unit,
) {
  private val cancelled = AtomicBoolean(false)
  @Volatile private var writer: CacheWriter? = null

  fun start() {
    Thread({
      try {
        if (cancelled.get()) return@Thread
        if (AudioCache.isCached(app, cacheKey)) {
          val info = AudioCache.getCachedInfo(app, cacheKey)
          val size = (info["size"] as? Double)?.toLong() ?: 0L
          if (size > 0 && !cancelled.get()) onCached(trackId, cacheKey, size, info["mime"] as? String)
          return@Thread
        }
        val http = DefaultHttpDataSource.Factory()
          .setAllowCrossProtocolRedirects(true)
          .setDefaultRequestProperties(headers)
        val ds = CacheDataSource.Factory()
          .setCache(AudioCache.get(app))
          .setCacheKeyFactory(CacheKeyFactory { spec -> checkNotNull(spec.key) { "缓存请求必须带 cacheKey" } })
          .setUpstreamDataSourceFactory(http)
          .createDataSource()
        val spec = DataSpec.Builder().setUri(uri).setKey(cacheKey).build()
        val w = CacheWriter(ds, spec, null, null)
        writer = w
        if (cancelled.get()) {
          w.cancel()
          return@Thread
        }
        w.cache()
        if (!cancelled.get() && AudioCache.isCached(app, cacheKey)) {
          val respMime = ds.responseHeaders.entries
            .firstOrNull { it.key.equals("Content-Type", ignoreCase = true) }
            ?.value
            ?.firstOrNull()
          AudioCache.rememberMime(cacheKey, respMime)
          val info = AudioCache.getCachedInfo(app, cacheKey)
          val size = (info["size"] as? Double)?.toLong() ?: 0L
          if (size > 0) onCached(trackId, cacheKey, size, info["mime"] as? String)
        }
      } catch (e: Exception) {
        if (!cancelled.get()) Log.w("RadioportPlayer", "后台整首缓存未完成：$cacheKey", e)
      }
    }, "radioport-prefetch-$cacheKey").apply { isDaemon = true }.start()
  }

  fun cancel() {
    cancelled.set(true)
    writer?.cancel()
  }
}
