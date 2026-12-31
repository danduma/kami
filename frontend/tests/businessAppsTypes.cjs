// The Apps of a business fit the SDK that they are built with, and every text is there in every language.
//   node --test frontend/tests/businessAppsTypes.cjs     (needs the packages of build/apps)
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { mkdirSync, rmSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const { pathToFileURL } = require('node:url')

const root = resolve(__dirname, '../..'), deps = resolve(root, 'build/apps/node_modules'), sdk = resolve(root, 'build/apps/sdk')

test('the Apps of a business and their kit typecheck', () => {
  const work = resolve(root, 'work/tmp/business-types-' + process.pid)
  mkdirSync(work, { recursive: true })
  try {
    writeFileSync(work + '/css.d.ts', "declare module '*.css'")
    writeFileSync(work + '/tsconfig.json', JSON.stringify({
      compilerOptions: {
        noEmit: true, strict: true, noUnusedLocals: true, skipLibCheck: true, target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'bundler',
        jsx: 'react', allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, typeRoots: [deps + '/@types'], types: ['react', 'react-dom'],
        paths: { 'maplibre-gl': [deps + '/maplibre-gl/dist/maplibre-gl.d.ts'], react: [deps + '/@types/react/index.d.ts'], 'react-dom/client': [deps + '/@types/react-dom/client.d.ts'], '@kami/apps': [sdk + '/index.d.ts'], '@kami/apps/ui': [sdk + '/ui/index.d.ts'], '@kami/apps/company': [sdk + '/company/index.tsx'] },
      },
      include: ['css.d.ts', sdk + '/company/*', ...['company', 'customers', 'invoices', 'map', 'marketing', 'money', 'support'].map(name => resolve(root, 'extensions/apps', name, 'src/**/*'))],
    }))
    const done = spawnSync(deps + '/.bin/tsc', ['-p', work + '/tsconfig.json'], { encoding: 'utf8' })
    assert.equal(done.status, 0, done.stdout + done.stderr)
  } finally { rmSync(work, { recursive: true, force: true }) }
})

test('every text of the Apps is there in every language', async () => {
  const { problems } = await import(pathToFileURL(resolve(root, 'build/apps/words.mjs')).href)
  assert.deepEqual(problems(), [])
})
