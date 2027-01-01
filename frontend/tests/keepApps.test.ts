import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keepApps } from '../src/apps/keepApps.ts'
import { setPlatform } from '../src/platform.ts'
import type { AppList } from '../src/apps/cache.ts'
import type { AppRow } from '../src/apps/bridge.ts'

const row = (id: string, changes: Partial<AppRow> = {}): AppRow => ({ id, title: id, type: 'other', projectPath: '', published: true, pinned: false, updatedAt: '2026-12-01', build: 'build-' + id, ...changes })

test('the desktop app hears of new builds, the pinned and newest apps first, and not of live lines', t => {
  const told: string[][] = []
  setPlatform({ apps: { keep: ({ userId, access, apps }) => { assert.deepEqual([userId, access], ['alice', 'key']); told.push(apps.map(({ app, build }) => app + ':' + build)) }, forget() {}, follow: () => () => {} } })
  t.after(() => setPlatform({ apps: undefined }))
  let changed = () => {}
  const cache = { list: { error: false } as AppList, subscribe: (_id: string, fn: () => void) => { changed = fn; return () => {} } }
  const show = (rows: AppRow[]) => { cache.list = { rows, error: false }; changed() }
  keepApps(cache, { userId: 'alice', appAccess: 'key' })
  assert.deepEqual(told, [], 'the list is not known yet')
  const rows = [row('old'), row('draft', { build: undefined }), row('new', { updatedAt: '2026-12-09' }), row('pinned', { pinned: true })]
  show(rows)
  assert.deepEqual(told, [['pinned:build-pinned', 'new:build-new', 'old:build-old']])
  show(rows.map(item => ({ ...item, tile: 'Two left', updatedAt: '2026-12-10' })))
  assert.equal(told.length, 1)
  show([row('old', { build: 'next' })])
  assert.deepEqual(told.at(-1), ['old:next'])
})
