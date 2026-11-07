package expo.modules.lxnative

import android.content.res.AssetManager
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import com.whl.quickjs.android.QuickJSLoader
import com.whl.quickjs.wrapper.JSCallFunction
import com.whl.quickjs.wrapper.JSFunction
import com.whl.quickjs.wrapper.JSObject
import com.whl.quickjs.wrapper.QuickJSContext
import org.json.JSONObject
import java.net.URLDecoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicReference

/**
 * 一个音源脚本的 QuickJS 沙箱。行为对照 lx 的 userApi/QuickJS.java 和 JavaScriptThread.java，
 * JS 侧的接口见 src/core/source/sandbox.ts，Node 测试版是 tests/support/quickjs-sandbox.ts。
 *
 * - 每个沙箱一条独立线程（自带 Looper），所有 QuickJS 调用都在这条线程上：QuickJSContext 只认创建它的线程。
 * - 脚本发给宿主的消息和日志通过 [Events] 投递出去，由模块转成 RN 事件，天然异步，不会在脚本调用栈里重入。
 * - 宿主发给脚本的消息（send）和定时器到期，都投递到这条线程的队列里依次执行。
 * - QuickJS wrapper 在每次 evaluate 和函数调用后自己会跑完 Promise 任务队列，不用另外驱动。
 *
 * 和 lx 一致的行为：
 * - 只转发第一次 init；脚本执行抛错时调用 __lx_native__(key, '__run_error__')，如果之前已经 init 过就不算失败
 * - 调用脚本出错（包括 wrapper 报的未处理 Promise 拒绝）时记一条错误日志；还没 init 的话判定初始化失败
 * - console 用 wrapper 自带的实现（格式化方式和 lx 一样，字符串带引号，多个参数用 ", " 连接）
 */
internal class SourceSandbox(
  private val sandboxId: String,
  private val assets: AssetManager,
  private val events: Events,
) {
  interface Events {
    fun onCall(sandboxId: String, action: String, data: String)
    fun onLog(sandboxId: String, level: String, message: String)
  }

  class Params(
    val key: String,
    val id: String,
    val name: String,
    val description: String,
    val version: String,
    val author: String,
    val homepage: String,
    val script: String,
  )

  private val looper: Looper
  private val handler: Handler

  @Volatile private var destroyed = false
  private val startCallback = AtomicReference<((String) -> Unit)?>(null)

  // 以下只在沙箱线程上访问
  private var ctx: QuickJSContext? = null
  private var nativeEntry: JSFunction? = null
  private var key = ""
  private var initSent = false

  init {
    val ready = CountDownLatch(1)
    var threadLooper: Looper? = null
    val thread = Thread(null, {
      Looper.prepare()
      threadLooper = Looper.myLooper()
      ready.countDown()
      Looper.loop()
    }, "LxSandbox-$sandboxId", THREAD_STACK_SIZE)
    thread.start()
    ready.await()
    looper = threadLooper!!
    handler = Handler(looper)
  }

  /** 按 lx 的顺序启动：跑 preload、调 lx_setup 传入脚本信息、最后跑脚本。done 只会被调用一次：错误信息，或成功时的空字符串 */
  fun start(params: Params, done: (String) -> Unit) {
    // 先存回调再看 destroyed：destroy() 先设 destroyed 再结算，两边不管怎么交错，回调都恰好被取走一次
    startCallback.set(done)
    if (destroyed) settleStart(STOPPED) else post { settleStart(runStart(params)) }
  }

  /** 调用 __lx_native__(key, action, data)。销毁后静默忽略 */
  fun send(action: String, data: String?) {
    post { callJS(action, data, reportInitFailure = true) }
  }

  /** 取消定时器和排队中的消息，销毁上下文，结束线程 */
  fun destroy() {
    if (destroyed) return
    destroyed = true
    handler.removeCallbacksAndMessages(null)
    settleStart(STOPPED)
    handler.post {
      try {
        nativeEntry?.release()
        ctx?.destroy()
      } catch (e: Throwable) {
        Log.w(TAG, "destroy error: ${e.message}")
      }
      nativeEntry = null
      ctx = null
      looper.quit()
    }
  }

  // ------------------------------------------------------------------ 启动

  private fun runStart(p: Params): String {
    val preload = try {
      assets.open(PRELOAD_ASSET).use { String(it.readBytes(), Charsets.UTF_8) }
    } catch (e: Exception) {
      return "读取 preload 失败：${e.message}"
    }

    QuickJSLoader.init()
    val c = QuickJSContext.create()
    ctx = c
    key = p.key
    c.setMemoryLimit(MEMORY_LIMIT)
    c.setMaxStackSize(JS_STACK_LIMIT)
    c.setConsole(console)
    registerGlobals(c)

    try {
      release(c.evaluate(preload, "user-api-preload.js"))
    } catch (e: Exception) {
      return "preload 执行失败：${shortMessage(e)}"
    }

    try {
      val setup = c.globalObject.getJSFunction("lx_setup") ?: return "preload 里没有 lx_setup"
      try {
        setup.callVoid(p.key, p.id, p.name, p.description, p.version, p.author, p.homepage, p.script)
      } finally {
        setup.release()
      }
      nativeEntry = c.globalObject.getJSFunction("__lx_native__")
    } catch (e: Exception) {
      return "lx_setup 失败：${shortMessage(e)}"
    }

    try {
      release(c.evaluate(p.script, "user-script.js"))
    } catch (e: Exception) {
      log("error", "load script error: ${e.message}")
      callJS("__run_error__", null, reportInitFailure = false)
      if (initSent) return ""
      initSent = true
      return shortMessage(e)
    }
    return ""
  }

  private fun settleStart(result: String) {
    startCallback.getAndSet(null)?.invoke(result)
  }

  // ------------------------------------------------------------------ 调用脚本

  private fun callJS(action: String, data: String?, reportInitFailure: Boolean) {
    val fn = nativeEntry ?: return
    try {
      if (data == null) fn.callVoid(key, action) else fn.callVoid(key, action, data)
    } catch (e: Exception) {
      var msg = e.message ?: return
      if (msg.length > 1024) msg = msg.substring(0, 1024) + "..."
      log("error", "Call script error: $msg")
      if (reportInitFailure && !initSent) {
        initSent = true
        val payload = JSONObject().put("info", JSONObject.NULL).put("status", false).put("errorMessage", shortMessage(e))
        emitCall("init", payload.toString())
      }
    }
  }

  // ------------------------------------------------------------------ 原生函数

  private val console = object : QuickJSContext.Console {
    override fun log(info: String?) = this@SourceSandbox.log("log", info.orEmpty())
    override fun info(info: String?) = this@SourceSandbox.log("info", info.orEmpty())
    override fun warn(info: String?) = this@SourceSandbox.log("warn", info.orEmpty())
    override fun error(info: String?) = this@SourceSandbox.log("error", info.orEmpty())
  }

  private fun registerGlobals(c: QuickJSContext) {
    val g = c.globalObject

    g.setProperty("__lx_native_call__", nativeFn { args ->
      if (key == args.getOrNull(0)) {
        val action = args.getOrNull(1) as? String
        if (action != null && !(action == "init" && initSent)) {
          if (action == "init") initSent = true
          emitCall(action, args.getOrNull(2) as? String ?: "")
        }
      }
      null
    })

    // 到期时调用 __lx_native__(key, '__set_timeout__', id)。和 lx 一样不支持取消：clearTimeout 由 preload 在 JS 里处理
    g.setProperty("__lx_native_call__set_timeout", nativeFn { args ->
      val id = args.getOrNull(0)
      if (id is Number && !destroyed) {
        val idJson = id.toLong().toString()
        handler.postDelayed({ guarded { callJS("__set_timeout__", idJson, reportInitFailure = true) } }, delayOf(args.getOrNull(1)))
      }
      null
    })

    util(g, "str2b64") { a -> LxCrypto.b64(str(a, 0).toByteArray(Charsets.UTF_8)) }
    util(g, "b642buf") { a ->
      val bytes = Base64.decode(str(a, 0), Base64.DEFAULT)
      val sb = StringBuilder(bytes.size * 4 + 2).append('[')
      bytes.forEachIndexed { i, b ->
        if (i > 0) sb.append(',')
        sb.append(b.toInt())
      }
      sb.append(']').toString()
    }
    util(g, "str2md5") { a -> LxCrypto.digest("MD5", URLDecoder.decode(str(a, 0), "UTF-8")) }
    util(g, "aes_encrypt") { a -> LxCrypto.aesEncrypt(str(a, 0), str(a, 1), str(a, 2), str(a, 3)) }
    util(g, "rsa_encrypt") { a -> LxCrypto.rsaEncrypt(str(a, 0), str(a, 1), str(a, 2)) }
  }

  /** utils 出错时返回空字符串而不是抛给脚本（和 lx、src/core/source/native-utils.ts 一致） */
  private fun util(g: JSObject, name: String, impl: (Array<out Any?>) -> String) {
    g.setProperty("__lx_native_call__utils_$name", nativeFn { args ->
      try {
        impl(args)
      } catch (e: Exception) {
        log("error", "utils_$name error: ${e.message}")
        ""
      }
    })
  }

  /**
   * 注册给脚本的原生函数。异常绝不能从这里抛回 JNI（wrapper 不处理挂起的 Java 异常，后续调用会崩），
   * 出错时返回 null（脚本里是 null）。对象参数用完就释放。
   */
  private fun nativeFn(impl: (Array<out Any?>) -> Any?) = JSCallFunction { args ->
    try {
      impl(args)
    } catch (e: Throwable) {
      Log.e(TAG, "native function error", e)
      null
    } finally {
      try {
        release(*args)
      } catch (e: Throwable) {
        Log.e(TAG, "release error", e)
      }
    }
  }

  private fun str(args: Array<out Any?>, i: Int): String =
    args.getOrNull(i) as? String ?: throw IllegalArgumentException("第 ${i + 1} 个参数不是字符串")

  // ------------------------------------------------------------------ 工具

  private fun emitCall(action: String, data: String) {
    if (destroyed) return
    try {
      events.onCall(sandboxId, action, data)
    } catch (e: Throwable) {
      Log.e(TAG, "emit call error", e)
    }
  }

  private fun log(level: String, message: String) {
    when (level) {
      "error" -> Log.e(TAG, message)
      "warn" -> Log.w(TAG, message)
      else -> Log.d(TAG, message)
    }
    if (destroyed) return
    try {
      events.onLog(sandboxId, level, message)
    } catch (e: Throwable) {
      Log.e(TAG, "emit log error", e)
    }
  }

  /** 投递到沙箱线程；任何异常都不能逃出去，否则整个进程会崩 */
  private fun post(block: () -> Unit) {
    if (destroyed) return
    handler.post { guarded(block) }
  }

  private fun guarded(block: () -> Unit) {
    if (destroyed) return
    try {
      block()
    } catch (e: Throwable) {
      log("error", "沙箱线程出错：${e.message}")
      settleStart("沙箱线程出错：${e.message}")
    }
  }

  /** 脚本传进来的对象参数、返回值要手动释放，否则要等上下文销毁才回收 */
  private fun release(vararg values: Any?) {
    for (v in values) if (v is JSObject) v.release()
  }

  companion object {
    private const val TAG = "LxSandbox"
    private const val PRELOAD_ASSET = "script/user-api-preload.js"
    const val STOPPED = "音源已停止"

    /** 和 Node 测试版一致：内存 64MB，JS 栈 1MB。线程栈要比 JS 栈大，留出 JNI 和 C 函数的余量 */
    private const val MEMORY_LIMIT = 64 * 1024 * 1024
    private const val JS_STACK_LIMIT = 1024 * 1024
    private const val THREAD_STACK_SIZE = 4L * 1024 * 1024

    /** 脚本给的毫秒数。NaN、负数按 0；太大的截到 Int 上限，免得 uptime 加上去溢出变成立即触发 */
    fun delayOf(ms: Any?): Long {
      val d = (ms as? Number)?.toDouble() ?: 0.0
      return if (d.isNaN() || d <= 0) 0L else minOf(d, Int.MAX_VALUE.toDouble()).toLong()
    }

    /** 去掉 QuickJS 附在错误信息后面的调用栈，只留第一段 */
    fun shortMessage(e: Throwable): String {
      val msg = e.message ?: e.javaClass.simpleName
      val lines = msg.lines()
      val end = lines.indexOfFirst { it.trimStart().startsWith("at ") }
      return (if (end < 0) lines else lines.subList(0, end)).joinToString("\n").trim()
    }
  }
}
