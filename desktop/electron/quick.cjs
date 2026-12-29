// The small window that opens over any app with a hotkey, to say something to Kami without going there.
const width = 560, first = 48, most = 640, gap = 12
const standard = platform => platform === 'darwin' ? 'Alt+Shift+Space' : 'Control+Shift+Space'

const modifier = /^(Command|Control|Alt|Shift|Super)$/
const key = /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|[`\-=[\]\\;',./])$/
/** Whether these keys may call Kami. A letter alone, or with Shift, would be lost to every other app. */
function usable(shortcut) {
  if (typeof shortcut !== 'string' || shortcut.length > 60) return false
  const parts = shortcut.split('+'), last = parts.pop()
  return key.test(last) && parts.every(part => modifier.test(part)) && new Set(parts).size === parts.length && (/^F\d/.test(last) || parts.some(part => part !== 'Shift'))
}
/** Near the top of the screen that the owner works on, and never larger than it. */
function place({ x, y, width: wide, height: high }, height) {
  const w = Math.min(width, wide - 2 * gap), h = Math.min(Math.max(48, Math.round(height)), most, high - 2 * gap)
  return { x: Math.round(x + (wide - w) / 2), y: Math.round(y + Math.min(high * .16, high - h - gap)), width: w, height: h }
}

/** `config` has `quick`: the keys, or false when the owner turned them off. `create` makes the window, `front` says what was in front, and `alone` keeps the other windows of Kami away. */
function createQuick({ platform = process.platform, config, persist, create, screen, globalShortcut, front, alone = () => {} }) {
  let win, last, busy = false, height = first, area, calls = 0, registered = ''
  const wanted = () => config.quick === false ? '' : usable(config.quick) ? config.quick : standard(platform)
  const send = value => { if (alive()) win.webContents.send('desktop:command', value) }
  const alive = () => win && !win.isDestroyed()
  function register() {
    if (registered) globalShortcut.unregister(registered)
    registered = ''
    const keys = wanted()
    try { if (keys && globalShortcut.register(keys, () => { void toggle() })) registered = keys } catch { /* The system does not know these keys. */ }
    return state()
  }
  const state = () => ({ shortcut: wanted(), standard: standard(platform), works: !wanted() || registered === wanted() })
  function hide() { if (alive() && win.isVisible()) win.hide() }
  async function show() {
    const call = ++calls
    // Asked before the window comes, because it takes the keyboard.
    const app = await front.app()
    if (call !== calls) return
    area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    if (!alive()) {
      busy = false; height = first
      win = create(place(area, height))
      win.on('blur', () => { if (!busy) hide() })
      win.on('hide', () => send({ type: 'quick-gone' }))
      win.on('closed', () => { win = undefined })
      await new Promise(resolve => win.once('ready-to-show', resolve))
      if (call !== calls || !alive()) return
    }
    alone()
    win.setBounds(place(area, height))
    win.show(); win.focus()
    const tell = title => { last = { type: 'quick', call, ...(app && { app }), ...(title && { title }) }; send(last) }
    tell()
    const title = app && await front.title()
    if (title && call === calls) tell(title)
  }
  async function toggle() { if (alive() && win.isVisible() && win.isFocused()) hide(); else await show() }
  return {
    show, hide, toggle, register, state,
    get contents() { return alive() ? win.webContents : undefined },
    /** New keys, `false` for none, and nothing for those that Kami came with. */
    choose(value) {
      if (value !== undefined && value !== false && !usable(value)) throw new Error('Unknown keys')
      const before = config.quick
      if (value === undefined || value === standard(platform)) delete config.quick; else config.quick = value
      const now = register()
      // Keys that another app has stay as they were, so that Kami can still be called.
      if (!now.works) { if (before === undefined) delete config.quick; else config.quick = before; register(); return { ...state(), taken: value ?? standard(platform) } }
      persist()
      return now
    },
    /** What the page needs: its height, and whether something in it would be lost to the eye if it hid by itself. */
    fit(value) {
      if (!alive() || !value || !Number.isFinite(value.height)) return
      busy = value.busy === true
      if (value.starts === true && last && win.isVisible()) send(last) // It came before the page could listen.
      if (Math.abs(value.height - height) < 1) return
      height = value.height
      if (area) win.setBounds(place(area, height))
      win.invalidateShadow?.() // The shadow of a clear window follows its shape only when told.
    },
    stop() { if (registered) globalShortcut.unregister(registered); registered = '' },
  }
}
module.exports = { createQuick, place, standard, usable }
