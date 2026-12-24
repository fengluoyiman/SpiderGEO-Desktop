import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' + 剥离 crossorigin 保证 build 产物可通过 file:// 直接加载
// （module script 的 crossorigin 属性会在 file:// 下触发 CORS 拦截导致白屏）
const stripCrossorigin = () => ({
  name: 'strip-crossorigin',
  transformIndexHtml(html) {
    return html.replaceAll(' crossorigin', '');
  },
});

export default defineConfig(({ mode }) => ({
  base: './',
  crossorigin: false,
  plugins: [react(), stripCrossorigin(), mode === 'distribution' && {
    name: 'omit-private-presets',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('CustomQuestions.mjs')) return 'export {};';
    },
  }],
  root: 'src',
  build: {
    outDir: '../dist',
    emptyOutDir: false,
    rollupOptions: {
      output: { manualChunks: { canvas: ['react', 'react-dom', '@xyflow/react'] } },
    },
  },
}));
