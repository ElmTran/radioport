// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores(['dist/*', 'android/*', 'design/*', '.local/*', '.expo/*']),
  expoConfig,
  {
    // fixture 生成脚本在 Node 里跑（npm run lint 不检查 .mjs，直接用 eslint 检查时才会用到）
    files: ['tests/fixtures/**/*.mjs'],
    languageOptions: { globals: { Buffer: 'readonly', process: 'readonly' } },
  },
  {
    // AGENTS.md 硬性规则 2：core 只依赖注入的平台能力，能在 Node 里跑
    files: ['src/core/**/*.{ts,tsx,js}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'react-native', message: 'src/core 不准 import react-native，平台能力走 src/core/platform.ts 注入。' }],
          patterns: [
            { group: ['expo', 'expo-*', '@expo/*'], message: 'src/core 不准 import expo 包，平台能力走 src/core/platform.ts 注入。' },
            { group: ['react-native-*', '@react-native/*', '@shopify/*'], message: 'src/core 不准依赖 RN 生态的包。' },
            { group: ['@/ui/*', '@/features/*', '@/player/*', '@/store/*', '@/platform/*', '@/data/*'], message: 'src/core 不能反向依赖 app 层。' },
          ],
        },
      ],
    },
  },
]);
