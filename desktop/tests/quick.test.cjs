const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { createQuick, place, usable } = require('../electron/quick.cjs')
const { appName, frontWindow } = require('../electron/front-window.cjs')

function setup(config = {}, taken = []) {
  const world = { keys: new Map(), sent: [], saved: 0, made: 0, app: 'Safari', config }
  const create = bounds => {
    const win = new EventEmitter()
    Object.assign(win, { bounds, visible: false, focused: false, webContents: { send: (_, value) => world.sent.push(value) },
      isDestroyed: () => false, isVisible: () => win.visible, isFocused: () => win.focused, setBounds: next => { win.bounds = next },
      show: () => { win.visible = true }, focus: () => { win.focused = true }, hide: () => { win.visible = win.focused = false; win.emit('hide') } })
    world.win = win; world.made++
    setImmediate(() => win.emit('ready-to-show'))
    return win
  }
  world.quick = createQuick({ platform: 'darwin', config, persist: () => { world.saved++ }, create,
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }) },
    globalShortcut: { register: (keys, run) => { if (taken.includes(keys)) return false; world.keys.set(keys, run); return true }, unregister: keys => { world.keys.delete(keys) } },
    front: { app: async () => world.app, title: async () => world.title } })
  return world
}

test('the hotkey opens the window over the app that one is in, and closes it again', async () => {
  const world = setup(); world.title = 'Night trains'
  assert.deepEqual(world.quick.register(), { shortcut: 'Alt+Shift+Space', standard: 'Alt+Shift+Space', works: true })
  await world.quick.toggle()
  assert.equal(world.win.visible, true); assert.deepEqual(world.sent, [{ type: 'quick', call: 1, app: 'Safari' }, { type: 'quick', call: 1, app: 'Safari', title: 'Night trains' }])
  world.quick.fit({ height: 200, starts: true }); assert.deepEqual(world.sent.pop(), world.sent.at(-1), 'a page that has just loaded hears it too')
  await world.quick.toggle(); assert.equal(world.win.visible, false); assert.deepEqual(world.sent.at(-1), { type: 'quick-gone' })
  world.app = undefined; await world.quick.toggle(); assert.equal(world.made, 1, 'the same window comes back'); assert.deepEqual(world.sent.at(-1), { type: 'quick', call: 2 })
})
test('it goes when one goes on elsewhere, unless there is something in it', async () => {
  const world = setup(); await world.quick.show()
  world.quick.fit({ height: 400, busy: true }); assert.equal(world.win.bounds.height, 400)
  world.win.emit('blur'); assert.equal(world.win.visible, true)
  world.quick.fit({ height: 9999, busy: false }); assert.equal(world.win.bounds.height, 640); world.quick.fit({ height: 'x' }); world.quick.fit()
  world.win.emit('blur'); assert.equal(world.win.visible, false)
})
test('other keys can be chosen, and those of another app are not taken', () => {
  const world = setup({}, ['Command+Space'])
  world.quick.register()
  assert.deepEqual(world.quick.choose('Command+Space'), { shortcut: 'Alt+Shift+Space', standard: 'Alt+Shift+Space', works: true, taken: 'Command+Space' })
  assert.deepEqual([...world.keys.keys()], ['Alt+Shift+Space']); assert.equal(world.saved, 0)
  assert.equal(world.quick.choose('Control+K').shortcut, 'Control+K'); assert.deepEqual([...world.keys.keys()], ['Control+K']); assert.equal(world.config.quick, 'Control+K')
  assert.deepEqual(world.quick.choose(false), { shortcut: '', standard: 'Alt+Shift+Space', works: true }); assert.equal(world.keys.size, 0)
  world.quick.choose(undefined); assert.equal('quick' in world.config, false); assert.equal(world.keys.size, 1)
  for (const wrong of ['K', 'Shift+K', 'Command', 'Command+Command+K', 'Command+Enter+K', 7, '']) { assert.equal(usable(wrong), false, String(wrong)); assert.throws(() => world.quick.choose(wrong)) }
  assert.equal(usable('F19'), true); assert.equal(setup({ quick: 'nonsense' }).quick.state().shortcut, 'Alt+Shift+Space')
})
test('it fits on a small screen', () => {
  assert.deepEqual(place({ x: 100, y: 0, width: 500, height: 300 }, 640), { x: 112, y: 12, width: 476, height: 276 })
})
test('the app in front has a name, and the title of its window needs the permission', async () => {
  assert.equal(appName('"LSDisplayName"="Safari"\n'), 'Safari'); assert.equal(appName('"LSDisplayName"="A \\"b\\""'), 'A "b"'); assert.equal(appName('[ NULL ]'), '')
  const asked = [], ask = answers => async file => { asked.push(file); return answers[file.split('/').at(-1)] ?? '' }
  const at = (name, more) => frontWindow({ platform: 'darwin', ask: ask({ lsappinfo: name && '"LSDisplayName"="' + name + '"', osascript: ' Night\n trains ' }), ...more })
  assert.equal(await at('Safari').app(), 'Safari'); assert.equal(await at('Kami').app(), undefined); assert.equal(await at('').app(), undefined); assert.equal(await at('Safari', { platform: 'linux' }).app(), undefined)
  assert.equal(await at('Safari').title(), undefined); assert.equal(asked.includes('/usr/bin/osascript'), false)
  assert.equal(await at('Safari', { trusted: () => true }).title(), 'Night trains')
})
