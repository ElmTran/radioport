/**
 * 发布包签名（expo config plugin）。android/ 由 prebuild 生成，不手改，签名配置在这里注入。
 *
 * 密钥从这两处找，先到先用：
 * 1. 环境变量（CI）：RADIOPORT_KEYSTORE_FILE（.jks 的路径）、RADIOPORT_STORE_PASSWORD、
 *    RADIOPORT_KEY_ALIAS、RADIOPORT_KEY_PASSWORD
 * 2. 本机的 .local/release/keystore.properties（不进 git），里面写 storeFile（相对这个文件）、
 *    storePassword、keyAlias、keyPassword
 *
 * 都没有时 release 仍用调试密钥签名（Expo 模板的默认），本地开发不受影响。
 * 只有在 gradle 运行时才读密码，生成的 build.gradle 里不写明文。
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// radioport: release signing';

const SNIPPET = `
    ${MARKER}
    def rpProps = new Properties()
    def rpLocal = rootProject.file('../.local/release/keystore.properties')
    if (rpLocal.exists()) rpLocal.withInputStream { rpProps.load(it) }
    def rpStoreFile = System.getenv('RADIOPORT_KEYSTORE_FILE') ?: (rpProps['storeFile'] ? new File(rpLocal.parentFile, rpProps['storeFile']).path : null)
    def rpRelease = rpStoreFile != null && new File(rpStoreFile).exists()
    signingConfigs {
        if (rpRelease) {
            release {
                storeFile file(rpStoreFile)
                storePassword System.getenv('RADIOPORT_STORE_PASSWORD') ?: rpProps['storePassword']
                keyAlias System.getenv('RADIOPORT_KEY_ALIAS') ?: rpProps['keyAlias']
                keyPassword System.getenv('RADIOPORT_KEY_PASSWORD') ?: rpProps['keyPassword']
            }
        }
    }
    buildTypes {
        release {
            if (rpRelease) signingConfig signingConfigs.release
        }
    }
`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    // 加在 android { } 的最后：后面的 buildTypes.release 会覆盖模板里的 signingConfig signingConfigs.debug
    const androidStart = src.search(/^android\s*\{/m);
    if (androidStart < 0) throw new Error('with-release-signing: app/build.gradle 里找不到 android { }');
    let depth = 0;
    let end = -1;
    for (let i = src.indexOf('{', androidStart); i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) throw new Error('with-release-signing: android { } 没有闭合');
    src = src.slice(0, end) + SNIPPET + src.slice(end);
    cfg.modResults.contents = src;
    return cfg;
  });
};
