package expo.modules.radioportsystem

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest

/**
 * 和系统打交道的零碎功能。
 *
 * setNightMode：把 App 自己的深浅色告诉系统（Android 12+ 的 UiModeManager.setApplicationNightMode）。
 * 系统会记住它，下次冷启动画启动图时就按这个选背景色。不告诉的话启动图只看系统的深浅色，
 * App 里选了深色、系统是浅色时，会先闪一下白底。
 * Android 12 以下没有这个接口，什么也不做。
 */
class RadioportSystemModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RadioportSystem")

    Function("setNightMode") { mode: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@Function
      val context = appContext.reactContext?.applicationContext ?: return@Function
      val ui = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager ?: return@Function
      val value = when (mode) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      }
      ui.setApplicationNightMode(value)
    }

    AsyncFunction("installUpdate") { version: String, sha256: String ->
      installUpdate(version, sha256)
    }

    AsyncFunction("openInstallSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val activity = appContext.throwingActivity
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
      }
    }
  }

  // 只接受私有缓存中的更新包。授权返回后再次检查，不把下载成功当作校验成功。
  @Suppress("DEPRECATION")
  private fun installUpdate(version: String, sha256: String): String {
    val context = requireNotNull(appContext.reactContext)
    val apk = File(context.cacheDir, "radioport-update.apk")
    if (!apk.isFile) return "invalid"
    val digest = MessageDigest.getInstance("SHA-256")
    apk.inputStream().use { stream ->
      val buffer = ByteArray(65536)
      while (true) {
        val read = stream.read(buffer)
        if (read == -1) break
        digest.update(buffer, 0, read)
      }
    }
    if (digest.digest().joinToString("") { "%02x".format(it) } != sha256) return "invalid"

    val pm = context.packageManager
    // 轮换密钥后，旧版 GET_SIGNATURES 返回的可能是最早的证书，而不是当前签名。
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val installed = pm.getPackageInfo(context.packageName, flags)
    val next = pm.getPackageArchiveInfo(apk.path, flags) ?: return "invalid"
    if (next.packageName != context.packageName || next.versionName != version || next.versionCode <= installed.versionCode) return "invalid"
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) installed.signingInfo?.apkContentsSigners else installed.signatures
    val incoming = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) next.signingInfo?.apkContentsSigners else next.signatures
    if (signatures.isNullOrEmpty() || !signatures.contentEquals(incoming)) return "signature"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) return "permission"

    // 下载期间用户可能已切到别的应用，这时等用户回来点「继续安装」。
    val activity = appContext.currentActivity ?: return "ready"
    if (!activity.hasWindowFocus()) return "ready"
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", apk)
    activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    })
    return "opened"
  }
}
