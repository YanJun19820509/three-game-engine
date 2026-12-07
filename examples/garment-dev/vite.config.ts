import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 与 secondary-dev 相同：直接 alias 到引擎源码入口，效果等价于源码链接。
const engineEntry = fileURLToPath(new URL('../../src/engine/index.ts', import.meta.url))
const garmentEntry = fileURLToPath(new URL('../../src/garment/index.ts', import.meta.url))
const garmentPreviewEntry = fileURLToPath(new URL('../../src/garment/preview.tsx', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^three-game-engine\/garment\/preview$/, replacement: garmentPreviewEntry },
      { find: /^three-game-engine\/garment$/, replacement: garmentEntry },
      { find: /^three-game-engine$/, replacement: engineEntry },
    ],
    dedupe: [
      'react',
      'react-dom',
      'three',
      '@react-three/fiber',
      '@react-three/drei',
      'react-three-game',
      'three-text',
      'three-mesh-bvh',
      'crashcat',
    ],
  },
  server: {
    port: 5175,
    fs: {
      allow: ['../..'],
    },
  },
})
