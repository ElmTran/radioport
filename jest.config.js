/**
 * Node 环境的测试：src/core 的单测、tokens 等纯数据的检查。
 * 依赖 RN 的测试以后需要时再加一个 jest-expo 的 project。
 */
// 和 lx 的差分 fixture 是在北京时间下生成的（日期格式化用的是本地时区），CI 的机器是 UTC。
// 在这里设，jest 的 worker 进程都会继承
process.env.TZ = 'Asia/Shanghai';

module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  transform: { '^.+\\.[jt]sx?$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
};
