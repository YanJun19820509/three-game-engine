import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // e2e 目录由 Playwright 运行，避免被单元测试收集
    include: ['src/**/*.test.{ts,tsx}'],
    server: {
      deps: {
        // react-three-game 的 dist 使用无扩展名相对导入，需交给 Vite 解析
        inline: ['react-three-game'],
      },
    },
  },
})
