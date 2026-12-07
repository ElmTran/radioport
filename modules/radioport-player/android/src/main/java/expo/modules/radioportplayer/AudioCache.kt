package expo.modules.radioportplayer

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheEvictor
import androidx.media3.datasource.cache.CacheKeyFactory
import androidx.media3.datasource.cache.CacheSpan
import androidx.media3.datasource.cache.ContentMetadata
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.TreeSet
import java.util.concurrent.ConcurrentHashMap

/**
 * 音频缓存：App 缓存目录下的一个 SimpleCache，按最近最少使用淘汰，上限可以随时改。
 *
 * 缓存按 EngineTrack.cacheKey 存（播放链接每次都不一样），见 PlayerHost.dataSourceFactory。
 * 全进程只能有一个 SimpleCache 实例（同一个目录不能开两次）。
 * 可以在任意线程调用。索引在 SimpleCache 自己的线程里加载，加载完之前它的方法会等着，
 * 所以 JS 模块里查询、清空缓存都放在后台线程。
 */
@OptIn(UnstableApi::class)
internal object AudioCache {
  /** 默认上限 1 GB，JS 启动时用 setCacheLimit 改成设置里的值 */
  const val DEFAULT_LIMIT_BYTES = 1L shl 30

  const val LOCAL_CACHE_SCHEME = "radioport-cache"

  private const val DIR_NAME = "radioport-audio"
  private const val UPLOAD_CHUNK_BYTES = 64 * 1024

  private val evictor = ResizableLruEvictor(DEFAULT_LIMIT_BYTES)
  private val mimeByKey = ConcurrentHashMap<String, String>()

  @Volatile private var cache: SimpleCache? = null

  fun get(context: Context): SimpleCache =
    cache ?: synchronized(this) {
      cache ?: SimpleCache(
        File(context.applicationContext.cacheDir, DIR_NAME),
        evictor,
        StandaloneDatabaseProvider(context.applicationContext),
      ).also { cache = it }
    }

  /** 改上限后立即按新上限淘汰，不用等下一次写入 */
  fun setLimit(context: Context, bytes: Long) {
    evictor.resize(get(context), bytes.coerceAtLeast(0))
  }

  fun size(context: Context): Long = get(context).cacheSpace

  /** 只有知道总长度、并且从头到尾都在缓存里时才算 */
  fun isCached(context: Context, key: String): Boolean {
    val c = get(context)
    val length = ContentMetadata.getContentLength(c.getContentMetadata(key))
    return length != C.LENGTH_UNSET.toLong() && c.isCached(key, 0, length)
  }

  fun rememberMime(key: String?, mime: String?) {
    if (key.isNullOrEmpty() || mime.isNullOrEmpty()) return
    mimeByKey[key] = mime
  }

  fun getCachedInfo(context: Context, key: String): Map<String, Any?> {
    val c = get(context)
    val length = ContentMetadata.getContentLength(c.getContentMetadata(key))
    val cached = length != C.LENGTH_UNSET.toLong() && c.isCached(key, 0, length)
    return mapOf(
      "cached" to cached,
      "size" to if (cached) length.toDouble() else 0.0,
      "mime" to mimeByKey[key],
      "durationMs" to if (cached) (readDurationMs(context, key) ?: 0L).toDouble() else 0.0,
    )
  }

  /**
   * 已完整缓存的音频时长（毫秒）。JS 用它识别平台塞进来的试听片段、广告：
   * 这种片段会被完整缓存，光看 isCached 分不出来。读不到时返回 null。
   *
   * MediaMetadataRetriever 只认文件或它自己的 MediaDataSource，所以把缓存那段导出到临时文件再读，
   * 读完立刻删掉。缓存大小按整首算，一般是几 MB，只在命中 L1 时做一次。
   */
  fun readDurationMs(context: Context, key: String): Long? {
    val tmp = File.createTempFile("radioport-dur-", ".audio", context.cacheDir)
    val ds = cacheOnlyDataSource(context)
    val spec = DataSpec.Builder()
      .setUri(Uri.parse("$LOCAL_CACHE_SCHEME://$key"))
      .setKey(key)
      .build()
    val retriever = MediaMetadataRetriever()
    return try {
      ds.open(spec)
      tmp.outputStream().use { out ->
        val buf = ByteArray(UPLOAD_CHUNK_BYTES)
        while (true) {
          val n = ds.read(buf, 0, buf.size)
          if (n == C.RESULT_END_OF_INPUT || n < 0) break
          if (n > 0) out.write(buf, 0, n)
        }
      }
      retriever.setDataSource(tmp.absolutePath)
      retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
    } catch (e: Exception) {
      Log.w("RadioportPlayer", "读取缓存时长失败：$key", e)
      null
    } finally {
      runCatching { retriever.release() }
      runCatching { ds.close() }
      tmp.delete()
    }
  }

  /** 删除某个 key 的完整缓存。删掉后 isCached 变 false，下次播放会重新走 L2 / L3 */
  fun removeCached(context: Context, key: String) {
    val c = get(context)
    c.removeResource(key)
    mimeByKey.remove(key)
  }

  /** 只读本地缓存、不走上游的 DataSource，用来分析已缓存的文件 */
  private fun cacheOnlyDataSource(context: Context): CacheDataSource {
    return CacheDataSource.Factory()
      .setCache(get(context))
      .setCacheKeyFactory(CacheKeyFactory { spec -> checkNotNull(spec.key) { "缓存请求必须带 cacheKey" } })
      .setCacheWriteDataSinkFactory(null)
      .setUpstreamDataSourceFactory(null)
      .createDataSource() as CacheDataSource
  }

  /**
   * 零拷贝流式上传：从 SimpleCache 分块顺序读出，直接写入 HttpURLConnection 的固定长度输出流，
   * 音频字节不经过 JS 内存。必须在后台线程调用（由 AsyncFunction 保证）。
   */
  fun uploadCached(context: Context, key: String, putUrl: String, headers: Map<String, String>) {
    val c = get(context)
    val length = ContentMetadata.getContentLength(c.getContentMetadata(key))
    if (length == C.LENGTH_UNSET.toLong() || length <= 0L || !c.isCached(key, 0, length)) {
      throw IOException("本地缓存不完整或已被淘汰：$key")
    }

    val ds = CacheDataSource.Factory()
      .setCache(c)
      .setCacheKeyFactory(CacheKeyFactory { spec -> checkNotNull(spec.key) { "缓存请求必须带 cacheKey" } })
      .setCacheWriteDataSinkFactory(null)
      .setUpstreamDataSourceFactory(null)
      .createDataSource()

    val conn = (URL(putUrl).openConnection() as HttpURLConnection).apply {
      requestMethod = "PUT"
      doOutput = true
      useCaches = false
      connectTimeout = 15_000
      readTimeout = 60_000
      setFixedLengthStreamingMode(length)
      for ((k, v) in headers) setRequestProperty(k, v)
    }

    val spec = DataSpec.Builder()
      .setUri(Uri.parse("$LOCAL_CACHE_SCHEME://$key"))
      .setKey(key)
      .build()

    try {
      ds.open(spec)
      try {
        val buf = ByteArray(UPLOAD_CHUNK_BYTES)
        conn.outputStream.use { out ->
          while (true) {
            val n = ds.read(buf, 0, buf.size)
            if (n == C.RESULT_END_OF_INPUT || n < 0) break
            if (n > 0) out.write(buf, 0, n)
          }
          out.flush()
        }
      } finally {
        ds.close()
      }

      val code = conn.responseCode
      if (code !in 200..299) {
        val detail = runCatching {
          conn.errorStream?.bufferedReader()?.use { it.readText().take(300) }
        }.getOrNull().orEmpty()
        throw IOException(if (detail.isNotEmpty()) "R2 上传失败（HTTP $code）：$detail" else "R2 上传失败（HTTP $code）")
      }
    } finally {
      conn.disconnect()
    }
  }

  /** 当前网络是否不计费（如 Wi-Fi）。取不到时保守返回 false */
  fun isUnmeteredNetwork(context: Context): Boolean {
    val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
    val network = cm.activeNetwork ?: return false
    val caps = cm.getNetworkCapabilities(network) ?: return false
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
  }

  fun clear(context: Context) {
    val c = get(context)
    // getKeys 返回的是副本，边遍历边删没问题。正在写入的那一段由 SimpleCache 自己保留
    for (key in c.keys) c.removeResource(key)
    mimeByKey.clear()
  }
}

/**
 * 和 Media3 的 LeastRecentlyUsedCacheEvictor 一样按最近使用时间淘汰，只是上限可以改。
 *
 * SimpleCache 的方法都是 synchronized 的，回调都在它的锁里执行；
 * resize 也先拿同一把锁，所以这里的状态不需要再加锁。
 */
@OptIn(UnstableApi::class)
internal class ResizableLruEvictor(private var maxBytes: Long) : CacheEvictor {
  /** 最久没用的在前；时间相同时用 CacheSpan 自己的顺序（key、位置）区分 */
  private val spans = TreeSet(compareBy<CacheSpan> { it.lastTouchTimestamp }.thenBy { it })
  private var currentSize = 0L

  fun resize(cache: Cache, bytes: Long) {
    synchronized(cache) {
      maxBytes = bytes
      evict(cache, 0)
    }
  }

  override fun requiresCacheSpanTouches(): Boolean = true

  override fun onCacheInitialized() {}

  override fun onStartFile(cache: Cache, key: String, position: Long, length: Long) {
    if (length != C.LENGTH_UNSET.toLong()) evict(cache, length)
  }

  override fun onSpanAdded(cache: Cache, span: CacheSpan) {
    spans.add(span)
    currentSize += span.length
    evict(cache, 0)
  }

  override fun onSpanRemoved(cache: Cache, span: CacheSpan) {
    spans.remove(span)
    currentSize -= span.length
  }

  override fun onSpanTouched(cache: Cache, oldSpan: CacheSpan, newSpan: CacheSpan) {
    onSpanRemoved(cache, oldSpan)
    onSpanAdded(cache, newSpan)
  }

  private fun evict(cache: Cache, requiredSpace: Long) {
    while (currentSize + requiredSpace > maxBytes && spans.isNotEmpty()) {
      val span = spans.first()
      // 正常情况下 removeSpan 会回调 onSpanRemoved 把它拿掉；
      // 缓存里已经没有这一段时不会回调，这里自己拿掉，免得死循环
      cache.removeSpan(span)
      if (spans.remove(span)) currentSize -= span.length
    }
  }
}
