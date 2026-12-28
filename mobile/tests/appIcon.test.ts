import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { icons, lookName, manifest } from '../modules/app-icon/android/looks.mjs'
import { CHIEF, bodyIds, colourIds, tipIds } from '../../frontend/src/bots/looks.ts'

const { aliasLauncher, renameActivity } = createRequire(import.meta.url)('../plugins/with-look-icons.js')

test('every look has an icon, and one launcher entry that is off', () => {
  const { files, looks } = icons()
  assert.equal(looks.length, bodyIds.length * colourIds.length * tipIds.length)
  assert.ok(looks.includes(lookName(CHIEF)))
  const text = manifest(looks), paths = files.get('values/kami_paths.xml')
  for (const look of looks) {
    // Android takes only these characters in the name of a resource.
    assert.match(look, /^[a-z0-9_]+$/)
    const icon = files.get(`drawable-anydpi-v26/kami_look_${look}.xml`)
    for (const [, name] of icon.matchAll(/@string\/(\w+)/g)) assert.ok(paths.includes(`"${name}"`))
    assert.ok(files.has(`drawable/${icon.match(/monochrome android:drawable="@drawable\/(\w+)"/)[1]}.xml`))
  }
  assert.equal(text.split('android:enabled="false"').length - 1, looks.length)
})

test('the entry that installed apps have stays, as an alias of the renamed activity', () => {
  const filter = { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }], category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }] }
  const next = aliasLauncher({ manifest: { application: [{ activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': [filter] }] }] } }).manifest.application[0]
  assert.equal(next.activity[0].$['android:name'], '.KamiActivity')
  assert.deepEqual(next.activity[0]['intent-filter'], [])
  assert.equal(next['activity-alias'][0].$['android:name'], '.MainActivity')
  assert.equal(next['activity-alias'][0].$['android:targetActivity'], '.KamiActivity')
  assert.deepEqual(next['activity-alias'][0]['intent-filter'], [filter])
  assert.equal(renameActivity('class MainActivity : ReactActivity()'), 'class KamiActivity : ReactActivity()')
})
