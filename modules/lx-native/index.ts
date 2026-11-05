/**
 * lx-native 本地模块的 JS 接口（Android）。加密和压缩的语义见 src/core/platform.ts。
 * 字节都用 base64 过桥，src/platform 负责和 Uint8Array 互转。
 *
 * 音源沙箱（QuickJS）还没写，之后加在这里。
 */
import { requireNativeModule } from 'expo';

export type LxNativeModule = {
  aesEncrypt(dataB64: string, keyB64: string, ivB64: string, mode: string): string;
  aesDecrypt(dataB64: string, keyB64: string, ivB64: string, mode: string): string;
  rsaEncrypt(dataB64: string, publicKey: string, padding: string): string;
  md5(text: string): string;
  sha1(text: string): string;
  inflate(dataB64: string): string;
  inflateRaw(dataB64: string): string;
  deflateRaw(dataB64: string): string;
  gunzip(dataB64: string): string;
};

export default requireNativeModule<LxNativeModule>('LxNative');
