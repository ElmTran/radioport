package expo.modules.lxnative

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * lx-native 本地模块（TECH.md §2）：
 * - 加密、压缩：曲库 SDK 用的同步函数，实现在 LxCrypto（语义见 src/core/platform.ts，期望值在 tests/fixtures/crypto.json）
 *
 * 加密函数出错时抛异常而不是返回空字符串（沙箱那边由 native-utils.ts 包一层吞掉）。
 * CBC 不给 iv 时用全零 iv，而不是让 Java 随机生成。
 */
class LxNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LxNative")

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
  }
}
