# Radioport

个人自用的 Android 音乐播放器，兼容 [LX Music](https://github.com/lyswhut/lx-music-mobile) 的自定义源。安装包不内置任何音源，要自己导入。

名字来自《赛博朋克2077》里的随身收音机。

## 功能

- 搜索、排行榜、歌单广场，用链接打开歌单
- 导入 LX 自定义源，取不到链接时自动换到其他平台的同一首歌
- 手动换源：长按歌曲，或在播放页点「···」，选另一个版本替换它
- 我喜欢、自建歌单、收藏在线歌单、最近播放，导入 LX 的备份
- 逐字歌词、翻译、罗马音
- 后台播放，通知栏和锁屏控制，听过的歌有缓存

## 安装

在 [Releases](../../releases) 下载 `radioport-v*.apk`，在手机上打开安装。只编了 arm64-v8a，近几年的手机都能装。

## 开发

需要 Node 24 以上、JDK 17、Android SDK（`ANDROID_HOME`）。

```bash
npm ci
npx tsc --noEmit && npm run lint && npx jest
CI=1 npx expo prebuild -p android --clean
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
```

APK 在 `android/app/build/outputs/apk/release/`。代码规则见 [AGENTS.md](AGENTS.md)。

## 发版

1. 改 `package.json` 的 `version`（比如 `1.0.1`），提交。
2. 打 tag 并推上去：

   ```bash
   git tag v1.0.1 && git push origin main v1.0.1
   ```

3. GitHub Actions（`.github/workflows/release.yml`）会跑检查、编 APK、用发布密钥签名，发到 Releases。tag 和 `package.json` 的版本对不上时会直接失败。

### 签名

发布包用自己的密钥签名，同一把密钥签的新版本才能覆盖安装。密钥和密码不进 git，放在：

- 本机：`.local/release/radioport-release.jks` 和 `.local/release/keystore.properties`。本地打包时 `plugins/with-release-signing.js` 会自动用上；没有这两个文件时退回调试密钥。
- GitHub：仓库的 Settings → Secrets and variables → Actions，四个 secret：

  | 名字 | 内容 |
  |---|---|
  | `RADIOPORT_KEYSTORE_BASE64` | `.jks` 文件的 base64 |
  | `RADIOPORT_STORE_PASSWORD` | 密钥库密码 |
  | `RADIOPORT_KEY_ALIAS` | 密钥别名 |
  | `RADIOPORT_KEY_PASSWORD` | 密钥密码 |

**密钥丢了就没法再发能覆盖安装的新版本**，只能卸载重装（数据会丢）。请另外备份 `.jks` 和密码。

## 声明

本项目只用于技术学习和个人使用。安装包不内置任何音源，也不提供任何音乐内容；音源由使用者自己导入，内容的版权归各自的权利人所有。

## 致谢

曲库与自定义源的兼容参考了 LX Music Mobile（Apache-2.0）的实现。
