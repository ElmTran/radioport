import type { ExpoConfig } from 'expo/config';

import pkg from './package.json';

// 版本号只在 package.json 里改。versionCode 由它算出来（1.2.3 → 10203），每次发版都会变大，才能覆盖安装
const version: string = pkg.version;
const [major = 0, minor = 0, patch = 0] = version.split('.').map((n) => parseInt(n, 10));
const versionCode = major * 10000 + minor * 100 + patch;

// 只出 Android APK。原生配置都写在这里，不手改 android/（由 expo prebuild 生成）。
const config: ExpoConfig = {
  name: 'Radioport',
  slug: 'radioport',
  scheme: 'radioport',
  version,
  orientation: 'portrait',
  platforms: ['android'],
  icon: './assets/images/icon.png',
  // 深浅色跟随系统，由 src/ui/theme 决定实际用哪套
  userInterfaceStyle: 'automatic',
  backgroundColor: '#0b0b0c',
  android: {
    package: 'com.elmtran.radioport',
    versionCode,
    // 图标是一张唱片，源文件（SVG）在 assets/icon/
    adaptiveIcon: {
      backgroundColor: '#0b0b0c',
      foregroundImage: './assets/images/android-icon-foreground.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    // 发布包用自己的密钥签名（.local/release/ 或 CI 的环境变量），见 plugins/with-release-signing.js
    './plugins/with-release-signing',
    // 曲库接口（比如酷我搜索）和音源返回的播放链接有不少是 http，release 包默认禁止明文流量
    ['expo-build-properties', { android: { usesCleartextTraffic: true } }],
    // 启动图：Android 12 起系统一定会画，关不掉。不放图标，只有和 App 一样的底色（tokens 的 bg），
    // 看起来就是直接打开。
    // 深浅色按 App 自己的设置走：src/platform/night-mode.ts 把设置告诉系统
    [
      'expo-splash-screen',
      {
        backgroundColor: '#f5f8fc',
        dark: { backgroundColor: '#0b0b0c' },
      },
    ],
    'expo-router',
    'expo-image',
    'expo-sqlite',
    // 只用来扫 R2 配置二维码（设置 · 云端转存）。不录像，不要麦克风权限
    ['expo-camera', { recordAudioAndroid: false, barcodeScannerEnabled: true }],
    [
      'expo-font',
      {
        // Android 上用对象写法指定 family 名，样式里直接写这个名字（见 src/ui/tokens/typography.ts）
        android: {
          fonts: [
            {
              fontFamily: 'LXGWWenKaiScreen',
              fontDefinitions: [{ path: './assets/fonts/LXGWWenKaiScreen.ttf', weight: 400 }],
            },
            {
              fontFamily: 'SourceSerif4',
              fontDefinitions: [
                { path: './assets/fonts/SourceSerif4-Regular.ttf', weight: 400 },
                { path: './assets/fonts/SourceSerif4-It.ttf', weight: 400, style: 'italic' },
              ],
            },
            {
              fontFamily: 'JetBrainsMono',
              fontDefinitions: [{ path: './assets/fonts/JetBrainsMono-Regular.ttf', weight: 400 }],
            },
          ],
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
};

export default config;
