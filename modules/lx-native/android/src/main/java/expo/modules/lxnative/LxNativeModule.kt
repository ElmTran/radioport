package expo.modules.lxnative

import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap

/**
 * lx-native 本地模块（TECH.md §2）：
 * - 加密、压缩：曲库 SDK 用的同步函数，实现在 LxCrypto（语义见 src/core/platform.ts，期望值在 tests/fixtures/crypto.json）
 * - 音源沙箱：QuickJS，每个沙箱一条独立线程，见 SourceSandbox
 * - 后台可靠的定时器：RN 的 setTimeout 在 App 退到后台后不再触发（JavaTimerManager 在 onHostPause 时停掉了帧回调），
 *   这里用主线程 Looper 的 Handler 计时，到期发 onTimer 事件。Handler 按 uptime 计时，CPU 深度休眠时不走
 *   （lx 的 set_timeout 也是这样）。息屏时要按时触发，得有人持有唤醒锁；这一点还没有验证过
 *
 * 加密函数出错时抛异常而不是返回空字符串（沙箱的 utils 由 SourceSandbox 自己吞掉错误）。
 * CBC 不给 iv 时用全零 iv，而不是让 Java 随机生成。
 */
class LxNativeModule : Module() {
  private val sandboxes = ConcurrentHashMap<String, SourceSandbox>()
  private val sandboxLock = Any()

  /**
   * sandboxStart 在模块队列上跑，sandboxDestroy 在 JS 线程上跑，后者可能先到。
   * 记下这些 id，免得之后才到的 start 建出一个再也没人销毁的沙箱。由 sandboxLock 保护
   */
  private val cancelledStarts = HashSet<String>()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val timers = ConcurrentHashMap<Int, Runnable>()

  private val sandboxEvents = object : SourceSandbox.Events {
    override fun onCall(sandboxId: String, action: String, data: String) {
      sendEvent(EVENT_SANDBOX_CALL, mapOf("sandboxId" to sandboxId, "action" to action, "data" to data))
    }

    override fun onLog(sandboxId: String, level: String, message: String) {
      sendEvent(EVENT_SANDBOX_LOG, mapOf("sandboxId" to sandboxId, "level" to level, "message" to message))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("LxNative")

    Events(EVENT_SANDBOX_CALL, EVENT_SANDBOX_LOG, EVENT_TIMER)

    OnDestroy {
      sandboxes.values.forEach { it.destroy() }
      sandboxes.clear()
      synchronized(sandboxLock) { cancelledStarts.clear() }
      timers.values.forEach { mainHandler.removeCallbacks(it) }
      timers.clear()
    }

    // ------------------------------------------------------------ 加密

    Function("aesEncrypt") { dataB64: String, keyB64: String, ivB64: String, mode: String ->
      LxCrypto.aesEncrypt(dataB64, keyB64, ivB64, mode)
    }

    Function("aesDecrypt") { dataB64: String, keyB64: String, ivB64: String, mode: String ->
      LxCrypto.aesDecrypt(dataB64, keyB64, ivB64, mode)
    }

    Function("rsaEncrypt") { dataB64: String, publicKey: String, padding: String ->
      LxCrypto.rsaEncrypt(dataB64, publicKey, padding)
    }

    Function("md5") { text: String -> LxCrypto.digest("MD5", text) }

    Function("sha1") { text: String -> LxCrypto.digest("SHA-1", text) }

    // ------------------------------------------------------------ 压缩

    Function("inflate") { dataB64: String -> LxCrypto.b64(LxCrypto.inflate(LxCrypto.unb64(dataB64), raw = false)) }

    Function("inflateRaw") { dataB64: String -> LxCrypto.b64(LxCrypto.inflate(LxCrypto.unb64(dataB64), raw = true)) }

    Function("deflateRaw") { dataB64: String -> LxCrypto.b64(LxCrypto.deflateRaw(LxCrypto.unb64(dataB64))) }

    Function("gunzip") { dataB64: String -> LxCrypto.b64(LxCrypto.gunzip(LxCrypto.unb64(dataB64))) }

    // ------------------------------------------------------------ 音源沙箱

    /** 新建沙箱并启动。resolve 为脚本的错误信息，成功时为空字符串。同一个 id 已经存在时先销毁旧的 */
    AsyncFunction("sandboxStart") { sandboxId: String, params: Map<String, Any?>, promise: Promise ->
      val assets = appContext.reactContext?.assets ?: throw Exceptions.ReactContextLost()
      val sandbox = synchronized(sandboxLock) {
        if (cancelledStarts.remove(sandboxId)) {
          null
        } else {
          SourceSandbox(sandboxId, assets, sandboxEvents).also { sandboxes.put(sandboxId, it)?.destroy() }
        }
      }
      if (sandbox == null) {
        promise.resolve(SourceSandbox.STOPPED)
      } else {
        val p = { name: String -> params[name] as? String ?: "" }
        sandbox.start(
          SourceSandbox.Params(p("key"), p("id"), p("name"), p("description"), p("version"), p("author"), p("homepage"), p("script")),
        ) { error -> promise.resolve(error) }
      }
    }

    /** 投递给脚本，立即返回。沙箱不存在（已销毁）时忽略 */
    Function("sandboxSend") { sandboxId: String, action: String, data: String? ->
      sandboxes[sandboxId]?.send(action, data)
    }

    Function("sandboxDestroy") { sandboxId: String ->
      val sandbox = synchronized(sandboxLock) {
        sandboxes.remove(sandboxId).also { if (it == null) cancelledStarts.add(sandboxId) }
      }
      sandbox?.destroy()
    }

    // ------------------------------------------------------------ 定时器

    /** id 由 JS 分配。同一个 id 再次 start 时覆盖之前的 */
    Function("timerStart") { id: Int, ms: Double ->
      val task = Runnable {
        if (timers.remove(id) != null) sendEvent(EVENT_TIMER, mapOf("id" to id))
      }
      timers.put(id, task)?.let { mainHandler.removeCallbacks(it) }
      mainHandler.postDelayed(task, SourceSandbox.delayOf(ms))
    }

    Function("timerClear") { id: Int ->
      timers.remove(id)?.let { mainHandler.removeCallbacks(it) }
    }
  }

  companion object {
    private const val EVENT_SANDBOX_CALL = "onSandboxCall"
    private const val EVENT_SANDBOX_LOG = "onSandboxLog"
    private const val EVENT_TIMER = "onTimer"
  }
}
