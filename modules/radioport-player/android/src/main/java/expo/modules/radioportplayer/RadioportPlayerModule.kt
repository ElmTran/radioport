package expo.modules.radioportplayer

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/**
 * Radioport 的原生播放器（Media3）。接口语义见 src/player/types.ts。
 *
 * 播放控制（包括 load）都是同步函数：在 JS 线程把操作按调用顺序投到主线程（ExoPlayer 的线程），马上返回，
 * 结果和状态变化通过 onEvent 事件回来。不用 AsyncFunction 是为了保证顺序：
 * 它先进后台队列再转主线程，紧跟着调用的 play、seekTo 可能跑到它前面。
 * 缓存相关的是异步函数，在后台线程跑。
 */
class RadioportPlayerModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  private val sink: (Map<String, Any?>) -> Unit = { body -> sendEvent(EVENT, body) }

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("RadioportPlayer")

    Events(EVENT)

    OnCreate { PlayerHost.sink = sink }

    OnDestroy {
      // 开发时重载 JS 会先建新模块再销毁旧的，只撤掉自己接上的出口
      if (PlayerHost.sink === sink) PlayerHost.sink = null
    }

    Function("load") { track: TrackRecord, options: LoadOptions ->
      val ctx = context
      val t = track.toTrack()
      onMain(failedId = t.id) { PlayerHost.load(ctx, t, options.autoplay, options.startMs.toLong()) }
    }

    Function("play") { -> onMain { PlayerHost.play() } }

    Function("pause") { -> onMain { PlayerHost.pause() } }

    Function("seekTo") { ms: Double -> onMain { PlayerHost.seekTo(ms.toLong()) } }

    Function("stop") { -> onMain { PlayerHost.stop() } }

    Function("updateMetadata") { id: String, meta: MetadataRecord ->
      val patch = meta.toPatch()
      onMain { PlayerHost.updateMetadata(id, patch) }
    }

    AsyncFunction("isCached") { cacheKey: String -> AudioCache.isCached(context, cacheKey) }

    AsyncFunction("getCachedInfo") { cacheKey: String -> AudioCache.getCachedInfo(context, cacheKey) }

    AsyncFunction("removeCached") { cacheKey: String -> AudioCache.removeCached(context, cacheKey) }

    AsyncFunction("uploadCached") { cacheKey: String, putUrl: String, headers: Map<String, String> ->
      AudioCache.uploadCached(context, cacheKey, putUrl, headers)
    }

    AsyncFunction("isUnmeteredNetwork") { -> AudioCache.isUnmeteredNetwork(context) }

    AsyncFunction("setCacheLimit") { bytes: Double -> AudioCache.setLimit(context, bytes.toLong()) }

    AsyncFunction("getCacheSize") { -> AudioCache.size(context).toDouble() }

    AsyncFunction("clearCache") { -> AudioCache.clear(context) }
  }

  /**
   * 投到主线程。出错不能往外抛（会让整个 App 崩掉）：记日志；
   * 给了 failedId 时再发一个 error 事件，让 JS 走失败处理。
   */
  private fun onMain(failedId: String? = null, block: () -> Unit) {
    main.post {
      try {
        block()
      } catch (e: Exception) {
        Log.e(TAG, "播放器操作失败", e)
        if (failedId != null) PlayerHost.reportFailure(failedId, e)
      }
    }
  }

  private companion object {
    const val EVENT = "onEvent"
    const val TAG = "RadioportPlayer"
  }
}

class TrackRecord : Record {
  @Field val id: String = ""
  @Field val url: String = ""
  @Field val title: String = ""
  @Field val artist: String = ""
  @Field val album: String? = null
  @Field val artwork: String? = null
  @Field val durationMs: Double? = null
  @Field val headers: Map<String, String>? = null
  @Field val cacheKey: String? = null

  internal fun toTrack() = Track(
    id = id,
    url = url,
    title = title,
    artist = artist,
    album = album,
    artwork = artwork,
    durationMs = durationMs?.toLong(),
    headers = headers.orEmpty(),
    cacheKey = cacheKey,
  )
}

class LoadOptions : Record {
  @Field val autoplay: Boolean = true
  @Field val startMs: Double = 0.0
}

class MetadataRecord : Record {
  @Field val title: String? = null
  @Field val artist: String? = null
  @Field val album: String? = null
  @Field val artwork: String? = null
  @Field val durationMs: Double? = null

  internal fun toPatch() = MetadataPatch(title, artist, album, artwork, durationMs?.toLong())
}
