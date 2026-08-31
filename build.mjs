// Build script: host half (lib/index.js, ESM) and client half (lib/client.js,
// CJS + window.__ModuleLoader__.load wrap). The client wrap is required so
// dsh's client-modules loader registers the plugin.

import { build } from 'tsdown'

const ID = '@royenheart/dsh-plugin-skills-manager'

// 1. host 半边: dsh loader 用 import() 加载, 保持 ESM
await build({
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: 'es',
  platform: 'node',
  clean: true,
  external: [/^@deepseek-ai\//],
})

// 2. client 半边: CJS + __ModuleLoader__.load 包装; react 等从 loader 的
//    module table 走 require, 其余(相对导入)打进 bundle
await build({
  entry: { client: 'src/client.ts' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  external: ['react', /^react\//, /^@deepseek-ai\//],
  clean: false,
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(ID)}, factory: (require) => {`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
    footer: 'return module.exports; } });',
  },
})
