/**
 * The texts of the ready Apps in every language.
 *
 *   node build/apps/words.mjs            says what has no translation, or one that is no longer used
 *   node build/apps/words.mjs list       writes all texts as JSON
 *
 * A text is what stands in t('…') in the source, or a literal marked with say('…') that reaches t() later. The kit
 * also translates the names of fields and choices, because every App shows them.
 */
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const { parseAst } = await import(pathToFileURL(createRequire(import.meta.url).resolve('rolldown/parseAst')).href)
const root = fileURLToPath(new URL('../..', import.meta.url)), kit = join(root, 'build/apps/sdk/company'), apps = join(root, 'extensions/apps'), data = join(root, 'internal/company')
export const languages = ['de', 'es', 'fr', 'ja', 'ko', 'pt-BR', 'zh-CN', 'zh-TW']

const files = folder => readdirSync(folder).flatMap(name => { const path = join(folder, name); return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [] })
const json = path => JSON.parse(readFileSync(path, 'utf8'))

/** The literals in t() and say(), and the calls whose text is only known later. */
export function texts(folder) {
  const found = new Set(), later = []
  for (const path of files(folder)) {
    const source = readFileSync(path, 'utf8')
    const take = (node, call) => {
      if (node.type === 'Literal' && typeof node.value === 'string') found.add(node.value)
      else if (node.type === 'TemplateLiteral' && !node.expressions.length) found.add(node.quasis[0].value.cooked)
      else if (node.type === 'ConditionalExpression') { take(node.consequent, call); take(node.alternate, call) }
      else if (node.type === 'LogicalExpression') { if (node.operator !== '&&') take(node.left, call); take(node.right, call) }
      else later.push(`${path.slice(root.length)}:${source.slice(0, call.start).split('\n').length} ${source.slice(call.start, call.end).slice(0, 100)}`)
    }
    const walk = node => {
      if (node?.type === 'CallExpression' && ['t', 'say'].includes(node.callee.name) && node.arguments[0]) take(node.arguments[0], node)
      for (const part of Object.values(node ?? {})) if (part && typeof part === 'object') walk(part)
    }
    walk(parseAst(source, { lang: path.endsWith('x') ? 'tsx' : 'ts' }))
  }
  return { found, later }
}

/** Names of collections, fields and choices. */
function definitions() {
  const found = new Set(), field = one => { if (one.hidden) return; for (const text of [one.title, one.help, one.unit]) if (text) found.add(text); for (const choice of one.choices ?? []) found.add(choice.title); for (const inner of one.fields ?? []) field(inner) }
  for (const name of readdirSync(join(data, 'definitions'))) { const one = json(join(data, 'definitions', name)); found.add(one.title); for (const inner of one.fields) field(inner) }
  return found
}

/** The ready texts of the map, which only the App Company shows. */
function boxes() {
  const found = new Set()
  for (const box of json(join(data, 'boxes.json'))) { found.add(box.name); found.add(box.what); for (const one of [...box.takes ?? [], ...box.gives ?? []]) { found.add(one.what); if (one.outside) found.add(one.outside) } for (const one of box.measures ?? []) { found.add(one.name); if (one.unit) found.add(one.unit) } }
  return found
}

/** One entry for the kit and for each App: the texts it needs, and where its translations are. */
export function places() {
  const own = texts(kit), shared = new Set([...own.found, ...definitions()]), all = [{ name: 'kit', needed: shared, words: join(kit, 'words'), later: own.later }]
  for (const name of readdirSync(apps)) {
    const folder = join(apps, name); if (!existsSync(join(folder, 'src/words'))) continue
    const { found, later } = texts(join(folder, 'src')), needed = new Set([...found, ...(name === 'company' ? boxes() : [])])
    all.push({ name, needed: new Set([...needed].filter(text => !shared.has(text))), words: join(folder, 'src/words'), later })
  }
  return all
}

const marks = text => [...text.matchAll(/\{\w+\}/g)].map(one => one[0]).sort().join()
export function problems() {
  const wrong = []
  for (const { name, needed, words } of places()) for (const language of languages) {
    const have = json(join(words, language + '.json'))
    for (const text of needed) if (!have[text]) wrong.push(`${name} ${language}: no translation of "${text}"`); else if (marks(text) !== marks(have[text])) wrong.push(`${name} ${language}: other places in "${text}"`)
    for (const text of Object.keys(have)) if (!needed.has(text)) wrong.push(`${name} ${language}: "${text}" is not used`)
  }
  return wrong
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'list') console.log(JSON.stringify(Object.fromEntries(places().map(one => [one.name, [...one.needed]])), null, 1))
  else if (process.argv[2] === 'later') console.log(places().flatMap(one => one.later).join('\n'))
  else { const wrong = problems(); console.log(wrong.join('\n') || 'Every text of the ready Apps is there in every language.'); process.exitCode = wrong.length ? 1 : 0 }
}
