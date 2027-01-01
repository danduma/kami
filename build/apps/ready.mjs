// Builds the Apps of a business from extensions/apps into whole projects, each with its finished page:
//   node build/apps/ready.mjs <extensions/apps> <output> [name …]
// The Host installs them as the owner's own, so a project has all that is needed to change and build it again there.
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), modules = join(here, 'node_modules')
const [from, to, ...only] = process.argv.slice(2)
if (!to) { console.error('usage: node ready.mjs <extensions/apps> <output> [name …]'); process.exit(2) }
process.env.NODE_ENV = 'production' // Expo says development while it prepares the phone app, and the pages then hold React's slow build.
const { build } = await import(pathToFileURL(createRequire(join(modules, 'x.js')).resolve('vite')).href.replace(/index\.cjs$/, 'dist/node/index.js'))

const config = `// \`vite build\` writes the finished page to page/, which is what gets published.
export default { base: './', build: { outDir: 'page', emptyOutDir: true, chunkSizeWarningLimit: 2000 } }
`
const notes = (name, shared) => `# ${name}

This App came with Kami and belongs to the owner now. ${shared ? `Its records are in the shared database \`company\`, so they are
never kept here. ` : ''}\`@kami/apps/company\` has the lists, the forms, the amounts and the languages.

- Build with \`vite build\`, and publish the folder \`page\`.
- A new text needs its translation in every file of \`src/words\`. The English text is the key.
- Kami updates this App only while nobody has changed it.
`
const names = (await readdir(from, { withFileTypes: true })).filter(entry => entry.isDirectory() && existsSync(join(from, entry.name, 'src/main.tsx')) && (!only.length || only.includes(entry.name))).map(entry => entry.name)
await Promise.all(names.map(async name => {
  const project = resolve(to, name), { name: title, shared } = JSON.parse(await readFile(join(from, name, 'kami.json'), 'utf8'))
  await rm(project, { recursive: true, force: true })
  await mkdir(project, { recursive: true })
  for (const part of ['kami.json', 'index.html', 'src']) await cp(join(from, name, part), join(project, part), { recursive: true })
  // A package that only this App needs is installed there before it is built again.
  const own = existsSync(join(from, name, 'package.json')) ? JSON.parse(await readFile(join(from, name, 'package.json'), 'utf8')) : {}
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'kami-' + name, private: true, type: 'module', scripts: { build: 'vite build' }, ...own }, null, 2) + '\n')
  await writeFile(join(project, 'vite.config.js'), config)
  await writeFile(join(project, 'AGENTS.md'), notes(title, shared))
  // Vite's own names hold a sum that depends on the folder. With these the same source gives the same files everywhere:
  // the phone app has them inside, and a phone keeps the parts that an update leaves alone.
  const output = { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' }
  await build({
    root: project, configFile: false, base: './', logLevel: 'warn',
    resolve: { alias: [{ find: /^@kami\/apps$/, replacement: join(here, 'sdk/index.jsx') }, { find: /^@kami\/apps\/ui$/, replacement: join(here, 'sdk/ui/index.jsx') }, { find: /^@kami\/apps\/company$/, replacement: join(here, 'sdk/company/index.tsx') }, { find: /^(react|react-dom|maplibre-gl)(\/.*)?$/, replacement: modules + '/$1$2' }] },
    build: { outDir: join(project, 'page'), emptyOutDir: true, chunkSizeWarningLimit: 2000, rolldownOptions: { output } },
  })
}))
console.log('Built ' + names.join(', '))
