package expo.modules.radioportsystem

import android.app.UiModeManager
import android.content.Context
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 和系统打交道的零碎功能。
 *
 * setNightMode：把 App 自己的深浅色告诉系统（Android 12+ 的 UiModeManager.setApplicationNightMode）。
 * 系统会记住它，下次冷启动画启动图时就按这个选背景色。不告诉的话启动图只看系统的深浅色，
 * App 里选了深色、系统是浅色时，会先闪一下白底（2026-11-07 用户在手机上看到的）。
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
  }
}
