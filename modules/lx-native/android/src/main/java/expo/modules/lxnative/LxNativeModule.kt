package expo.modules.lxnative

import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.spec.X509EncodedKeySpec
import java.util.zip.Deflater
import java.util.zip.GZIPInputStream
import java.util.zip.Inflater
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * 曲库 SDK 和音源沙箱共用的加密、压缩（TECH.md §2）。
 *
 * 语义由 src/core/platform.ts 的 Crypto、Zip 类型定义，期望值在 tests/fixtures/crypto.json（openssl 算的）。
 * 全部是同步函数：SDK 的签名是同步调用的。
 * 字节一律用 base64 字符串过桥，省得依赖 typed array 的转换细节。
 *
 * 和 lx 的 Java 实现的区别：出错时抛异常而不是返回空字符串（沙箱那边由 native-utils.ts 包一层吞掉）；
 * CBC 不给 iv 时用全零 iv，而不是让 Java 随机生成。
 */
class LxNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LxNative")

    // ------------------------------------------------------------ 加密

    Function("aesEncrypt") { dataB64: String, keyB64: String, ivB64: String, mode: String ->
      b64(aes(Cipher.ENCRYPT_MODE, unb64(dataB64), unb64(keyB64), ivB64, mode))
    }

    Function("aesDecrypt") { dataB64: String, keyB64: String, ivB64: String, mode: String ->
      String(aes(Cipher.DECRYPT_MODE, unb64(dataB64), unb64(keyB64), ivB64, mode), Charsets.UTF_8)
    }

    Function("rsaEncrypt") { dataB64: String, publicKey: String, padding: String ->
      val body = publicKey.replace(Regex("-----[^-]+-----"), "").replace(Regex("\\s+"), "")
      val key = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(unb64(body)))
      val cipher = Cipher.getInstance(padding)
      cipher.init(Cipher.ENCRYPT_MODE, key)
      b64(cipher.doFinal(unb64(dataB64)))
    }

    Function("md5") { text: String -> digest("MD5", text) }

    Function("sha1") { text: String -> digest("SHA-1", text) }

    // ------------------------------------------------------------ 压缩

    Function("inflate") { dataB64: String -> b64(inflate(unb64(dataB64), raw = false)) }

    Function("inflateRaw") { dataB64: String -> b64(inflate(unb64(dataB64), raw = true)) }

    Function("deflateRaw") { dataB64: String ->
      val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
      try {
        deflater.setInput(unb64(dataB64))
        deflater.finish()
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        while (!deflater.finished()) out.write(buf, 0, deflater.deflate(buf))
        b64(out.toByteArray())
      } finally {
        deflater.end()
      }
    }

    Function("gunzip") { dataB64: String ->
      GZIPInputStream(unb64(dataB64).inputStream()).use { b64(it.readBytes()) }
    }
  }

  private fun unb64(s: String): ByteArray = Base64.decode(s, Base64.DEFAULT)

  private fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

  /** mode 是 'AES'（Java 默认的 ECB/PKCS5Padding）或 'AES/CBC/PKCS7Padding'。iv 不足 16 字节右侧补 0，超过截断 */
  private fun aes(op: Int, data: ByteArray, key: ByteArray, ivB64: String, mode: String): ByteArray {
    val cipher = Cipher.getInstance(mode)
    val spec = SecretKeySpec(key, "AES")
    if (mode == "AES") {
      cipher.init(op, spec)
    } else {
      val iv = ByteArray(16)
      val raw = if (ivB64.isEmpty()) ByteArray(0) else unb64(ivB64)
      System.arraycopy(raw, 0, iv, 0, minOf(raw.size, 16))
      cipher.init(op, spec, IvParameterSpec(iv))
    }
    return cipher.doFinal(data)
  }

  private fun digest(alg: String, text: String): String =
    MessageDigest.getInstance(alg).digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

  /**
   * raw 为 false 时是带 zlib 头的数据（Node 的 inflateSync），true 时是裸 deflate（inflateRawSync）。
   * 数据末尾残缺时返回已经解出来的部分，不报错（见 src/core/platform.ts 的 Zip）。
   */
  private fun inflate(data: ByteArray, raw: Boolean): ByteArray {
    val inflater = Inflater(raw)
    try {
      inflater.setInput(data)
      val out = ByteArrayOutputStream()
      val buf = ByteArray(8192)
      while (!inflater.finished()) {
        val n = inflater.inflate(buf)
        if (n == 0) {
          if (inflater.needsDictionary()) error("压缩数据需要字典")
          if (inflater.needsInput()) break
        }
        out.write(buf, 0, n)
      }
      return out.toByteArray()
    } finally {
      inflater.end()
    }
  }
}
