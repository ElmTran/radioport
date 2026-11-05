/**
 * Node 环境的测试：src/core 的单测、tokens 等纯数据的检查。
 * 依赖 RN 的测试以后需要时再加一个 jest-expo 的 project。
 */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  transform: { '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
};
