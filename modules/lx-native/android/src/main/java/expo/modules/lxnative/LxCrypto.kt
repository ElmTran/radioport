package expo.modules.lxnative

import android.util.Base64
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
 * 加密、压缩的实现，曲库 SDK（LxNativeModule 的同步函数）和音源沙箱（SourceSandbox 的 utils）共用。
 *
 * 语义由 src/core/platform.ts 的 Crypto、Zip 类型定义，期望值在 tests/fixtures/crypto.json（openssl 算的）。
 * 字节一律用 base64 字符串过桥。出错时抛异常，由调用方决定是抛给 JS 还是吞掉。
 *
 * 和 lx 的 Java 实现（crypto/AES.java、RSA.java）的区别：
 * CBC 不给 iv 时用全零 iv，而不是让 Java 随机生成；'AES'（ECB）模式忽略 iv，而不是报错。
 */
internal object LxCrypto {
  fun unb64(s: String): ByteArray = Base64.decode(s, Base64.DEFAULT)

  fun b64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

  fun aesEncrypt(dataB64: String, keyB64: String, ivB64: String, mode: String): String =
    b64(aes(Cipher.ENCRYPT_MODE, unb64(dataB64), unb64(keyB64), ivB64, mode))

  fun aesDecrypt(dataB64: String, keyB64: String, ivB64: String, mode: String): String =
    String(aes(Cipher.DECRYPT_MODE, unb64(dataB64), unb64(keyB64), ivB64, mode), Charsets.UTF_8)

  /** publicKey 是 PEM 的 base64 正文，首尾行和空白都可以带着 */
  fun rsaEncrypt(dataB64: String, publicKey: String, padding: String): String {
    val body = publicKey.replace(Regex("-----[^-]+-----"), "").replace(Regex("\\s+"), "")
    val key = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(unb64(body)))
    val cipher = Cipher.getInstance(padding)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    return b64(cipher.doFinal(unb64(dataB64)))
  }

  /** 小写 hex。输入按 UTF-8 编码 */
  fun digest(alg: String, text: String): String =
    MessageDigest.getInstance(alg).digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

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

  /**
   * raw 为 false 时是带 zlib 头的数据（Node 的 inflateSync），true 时是裸 deflate（inflateRawSync）。
   * 数据末尾残缺时返回已经解出来的部分，不报错（见 src/core/platform.ts 的 Zip）。
   */
  fun inflate(data: ByteArray, raw: Boolean): ByteArray {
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

  fun deflateRaw(data: ByteArray): ByteArray {
    val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
    try {
      deflater.setInput(data)
      deflater.finish()
      val out = ByteArrayOutputStream()
      val buf = ByteArray(8192)
      while (!deflater.finished()) out.write(buf, 0, deflater.deflate(buf))
      return out.toByteArray()
    } finally {
      deflater.end()
    }
  }

  fun gunzip(data: ByteArray): ByteArray = GZIPInputStream(data.inputStream()).use { it.readBytes() }
}
