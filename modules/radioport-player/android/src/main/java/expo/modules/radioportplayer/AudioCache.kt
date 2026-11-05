package expo.modules.radioportplayer

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.cache.Cache
import androidx.media3.datasource.cache.CacheEvictor
import androidx.media3.datasource.cache.CacheSpan
import androidx.media3.datasource.cache.ContentMetadata
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.util.TreeSet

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

  private const val DIR_NAME = "radioport-audio"

  private val evictor = ResizableLruEvictor(DEFAULT_LIMIT_BYTES)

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

  fun clear(context: Context) {
    val c = get(context)
    // getKeys 返回的是副本，边遍历边删没问题。正在写入的那一段由 SimpleCache 自己保留
    for (key in c.keys) c.removeResource(key)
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
