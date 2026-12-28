import { defineConfig } from '@tarojs/cli'

export default defineConfig<'vite'>({
  projectName: 'mystery-atlas-miniapp',
  date: '2026-10-22',
  designWidth: 390,
  deviceRatio: { 390: 750 / 390, 640: 1.17, 750: 1, 828: 0.905 },
  sourceRoot: 'src',
  outputRoot: `dist/${process.env.TARO_ENV || 'weapp'}`,
  framework: 'react',
  compiler: 'vite',
  plugins: ['@tarojs/plugin-platform-weapp', '@tarojs/plugin-platform-h5'],
  defineConstants: {
    API_ORIGIN: JSON.stringify(process.env.MINIAPP_API_ORIGIN || 'http://127.0.0.1:8010'),
  },
  copy: { patterns: [], options: {} },
  mini: { postcss: { pxtransform: { enable: true }, cssModules: { enable: false } } },
  h5: {
    publicPath: '/',
    router: { mode: 'hash' },
    devServer: {
      host: '127.0.0.1',
      port: 3101,
      proxy: { '/api': { target: process.env.MINIAPP_API_ORIGIN || 'http://127.0.0.1:8010', changeOrigin: true } },
    },
    postcss: { pxtransform: { enable: false } },
  },
})
