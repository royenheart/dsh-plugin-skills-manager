// Build script: host half (lib/index.js, ESM), client half (lib/client.js,
// CJS + window.__ModuleLoader__.load wrap), then declaration files under
// lib/types. The client wrap is required so dsh's client-modules loader
// registers the plugin.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'tsdown'

const ID = '@royenheart/dsh-plugin-skills-manager'
const require = createRequire(import.meta.url)

// 1. host half: dsh loader uses import() to load it, keep ESM.
await build({
  entry: ['src/index.ts'],
  outDir: 'lib',
  format: 'es',
  platform: 'node',
  clean: true,
  external: [/^@deepseek-ai\//],
})

// 2. client half: CJS + __ModuleLoader__.load wrapper; react and dsh modules
//    come from the loader's module table, everything else is bundled.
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

// 3. Declaration output is a real tsc program (isolated-declaration bundling
//    cannot represent Service.init or the slot component closures), so
//    package.json can keep its ./types export paths honest.
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.build.json'], {
  stdio: 'inherit',
})

// `allowImportingTsExtensions` is required by the source tree and node --test,
// but tsc leaves `.ts` specifiers in the emitted .d.ts files. The published
// package ships only lib/types/*.d.ts, so rewrite those relative specifiers to
// the `.js` form TypeScript resolves to the sibling .d.ts files.
function rewriteDeclarationSpecifiers(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      rewriteDeclarationSpecifiers(path)
      continue
    }
    if (!entry.name.endsWith('.d.ts')) continue
    const source = readFileSync(path, 'utf8')
    const rewritten = source.replaceAll('.ts\'', '.js\'')
    if (rewritten !== source) writeFileSync(path, rewritten)
  }
}

rewriteDeclarationSpecifiers(join(dirname(fileURLToPath(import.meta.url)), 'lib', 'types'))
