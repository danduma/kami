const { app, BrowserWindow, Menu, Tray, nativeImage, Notification, ipcMain, protocol, net, shell, session, powerMonitor, screen, globalShortcut, systemPreferences, nativeTheme, dialog } = require('electron')
const fs = require('node:fs')
const { microphonePermission } = require('./voice-permission.cjs')
const { createQuick } = require('./quick.cjs')
const { frontWindow } = require('./front-window.cjs')
const path = require('node:path')
const { APP_ORIGIN, changedInterface, controllerURL, externalURL, gateway, mayRequest } = require('./gateway.cjs')
const { createAppFiles } = require('./app-files.cjs')
const { isLanguage, resolveLanguage, nativeText } = require('./locale.cjs')

// Installer lifecycle events must not create a window or launch an Agent.
const installerStartup = require('./installer.cjs').installerStartup()
if (process.env.KAMI_DESKTOP_USER_DATA) app.setPath('userData', path.resolve(process.env.KAMI_DESKTOP_USER_DATA))
protocol.registerSchemesAsPrivileged([{ scheme: 'kami', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])

const oauth = require('./oauth-loopback.cjs').createLoopbackReceiver({ openExternal: url => shell.openExternal(url) })
let appFiles // The files of mini apps on this computer.
let win, tray, quick, config = {}, quitting = false, tucked = false
/** The windows of Kami itself. Requests can still arrive while the app quits, after they are gone. */
const own = new Set()
const ofKami = contents => !!contents && (contents === win?.webContents || contents === quick?.contents)
let identity
let language = 'en'
const { menuTemplate, trayTemplate } = require('./menus.cjs')
const localServer = 'http://127.0.0.1:8080'
let controller = localServer
let looked = false // Whether the first pages are chosen.
let changed = '' // The version with changed pages that the Controller has.
// The choice belongs to one server. Its pages never run in the app unless the owner chose that.
const usesChanged = () => !!changed && config.changedInterface === controller
const configFile = () => path.join(app.getPath('userData'), 'desktop.json')
async function loadConfig() {
  try { config = JSON.parse(fs.readFileSync(configFile(), 'utf8')) } catch { config = {} }
  // Kami on this computer, unless the user chose another server. The environment
  // override is used by isolated native integration tests.
  try { controller = controllerURL(process.env.KAMI_DESKTOP_CONTROLLER || config.server || localServer) } catch { controller = localServer }
  delete config.controller
  delete config.keepInTray
  const { computerName, desktopIdentity } = require('./client-identity.cjs')
  identity = desktopIdentity(await computerName())
  delete config.clientId
  language = resolveLanguage(app.getPreferredSystemLanguages(), config.language)
  persist()
}
function persist() {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true })
  const temporary = configFile() + '.tmp'
  fs.writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 })
  fs.renameSync(temporary, configFile())
}
function show() { tucked = false; if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } }
/** macOS shows all windows of a hidden app when one of them comes. The large one waits until the owner goes to Kami. */
function alone() { if (process.platform === 'darwin' && app.isHidden() && win?.isVisible() === false) { win.hide(); tucked = true } }
function command(value) { show(); win?.webContents.send('desktop:command', value) }
function validSender(event, small) {
  const contents = small && quick?.contents === event.sender ? quick.contents : win?.webContents
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !event.senderFrame.url.startsWith(APP_ORIGIN + '/')) throw new Error('Untrusted sender')
}
/** `small`: the quick window may ask for it too. */
function handle(name, fn, small = false) { ipcMain.handle(name, async (event, ...args) => { validSender(event, small); return fn(...args) }) }
function openExternal(value) { const url = externalURL(value); if (url) void shell.openExternal(url) }

function syncTray() {
  const mac = process.platform === 'darwin', menu = () => Menu.buildFromTemplate(trayTemplate(language, show, () => { void quick.show() }))
  if (!tray) {
    // The one of macOS is a template, which takes the colour of the menu bar.
    tray = new Tray(mac ? nativeImage.createFromPath(path.join(__dirname, '../assets/trayTemplate.png')) : nativeImage.createFromPath(path.join(__dirname, '../dist/tray.png')).resize({ width: 18, height: 18 }))
    tray.setToolTip('Kami')
    // There a click opens the quick window, and Kami itself is in the Dock.
    if (mac) { tray.on('click', () => { void quick.toggle() }); tray.on('right-click', () => tray.popUpContextMenu(menu())) } else tray.on('click', show)
  }
  if (!mac) tray.setContextMenu(menu())
}

function reloadPages() { win?.webContents.reload(); quick.contents?.reload() }
function useChanged(on = !usesChanged()) {
  if (on) config.changedInterface = controller
  else delete config.changedInterface
  config.changedAsked = controller
  persist(); updateMenus(); reloadPages()
}
async function lookForChanged() {
  const asked = controller, found = await changedInterface(asked, (...args) => net.fetch(...args))
  if (found === undefined || asked !== controller || found === changed) return // It is away while Kami is changed.
  const shown = usesChanged()
  changed = found; updateMenus()
  if (shown || usesChanged()) { if (looked) reloadPages() } else void askForChanged()
}
/** Once for each server: the pages of its Kami differ from those of the app, and the owner may look for what they changed. */
async function askForChanged() {
  if (!looked || !changed || !win || config.changedAsked === controller) return
  config.changedAsked = controller; persist()
  const asked = controller, say = key => nativeText(language, key)
  const { response } = await dialog.showMessageBox(win, { type: 'question', message: say('Show your changes in this app too?'), detail: say('Your Kami has pages that you changed. This app has its own copy and shows them only if you allow it. You can change this in the menu.'), buttons: [say('Show them'), say('Not now')], defaultId: 0, cancelId: 1 })
  if (response === 0 && asked === controller) useChanged(true)
}

function updateMenus() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(language, process.platform, () => command({ type: 'new-chat' }), () => openExternal('https://github.com/kamiagent/kami/releases'), changed && { on: usesChanged(), toggle: () => useChanged() }, () => { void quick.show() })))
  syncTray()
}

function setupIPC() {
  handle('desktop:oauth-open', (id, value) => oauth.open(id, value))
  handle('desktop:oauth-cancel', id => oauth.cancel(id))
  handle('desktop:language', value => {
    if (!isLanguage(value)) throw new Error('Invalid language')
    if (value !== language) { language = value; config.language = value; persist(); updateMenus() }
  }, true)
  handle('desktop:configuration', () => ({ controller, version: app.getVersion(), identity, language }), true)
  handle('desktop:pages', async () => { await lookForChanged(); return !changed ? 'none' : usesChanged() ? 'on' : 'off' })
  handle('desktop:pages-show', on => useChanged(!!on))
  handle('desktop:apps-keep', value => { void appFiles.keep({ ...value, origin: controller }) })
  handle('desktop:apps-forget', userId => appFiles.forget(userId))
  handle('desktop:apps-arrival', (app, build) => appFiles.arrival(app, build), true)
  handle('desktop:quick-keys', () => quick.state())
  handle('desktop:quick-choose', value => quick.choose(value))
  handle('desktop:quick-fit', value => quick.fit(value), true)
  handle('desktop:quick-hide', () => quick.hide(), true)
  // Goes on in the window of Kami itself, with what was written so far.
  handle('desktop:quick-open', value => {
    if (!value || !/^\/(?:(?:chat|apps)\/[\da-f-]{36}|settings\/[a-z-]+|tasks|goals|memory)?$/i.test(value.path)) throw new Error('Unknown page')
    quick.hide()
    command({ type: 'navigate', path: value.path, ...(typeof value.account === 'string' && { account: value.account }), ...(typeof value.text === 'string' && value.text && { text: value.text.slice(0, 100_000) }) })
  }, true)
  // Changes to a server that answers, and starts the interface anew there. It returns what is wrong, if anything.
  handle('desktop:server', async value => {
    let next
    try { next = controllerURL(/^[a-z]+:\/\//i.test(String(value).trim()) ? value : 'https://' + String(value).trim()) } catch { return 'invalid' }
    const answer = await net.fetch(next + '/readyz', { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) }).catch(() => undefined)
    if (answer?.status !== 200) return 'unreachable'
    void oauth.cancel()
    appFiles.leave()
    controller = next
    changed = ''
    delete config.changedInterface
    if (next === localServer) delete config.server
    else config.server = next
    persist()
    updateMenus()
    void lookForChanged()
    win.webContents.reload(); quick.contents?.reload()
  })
  const notifications = new Map(), open = new Set()
  handle('desktop:notify', value => {
    if (!Notification.isSupported() || win.isFocused()) return false
    if (!value || !/^[\da-f-]{36}$/i.test(value.sessionId) || !['approval', 'question', 'completed'].includes(value.kind)) return false
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value.account)) return false
    const said = (text, most) => typeof text === 'string' ? text.trim().slice(0, most) : ''
    const title = (said(value.name, 60) || 'Kami') + (value.named === true ? ' · ' + value.account : ''), text = said(value.text, 600)
    if (text) {
      const { answer } = value, replies = Array.isArray(answer?.replies) ? answer.replies.map(reply => said(reply, 200)).filter(Boolean) : []
      const notice = new Notification({ title, body: text, ...(answer && { hasReply: true, replyPlaceholder: nativeText(language, 'Reply'), actions: replies.map(reply => ({ type: 'button', text: reply })) }) })
      const send = (words, chosen) => { if (words?.trim()) win?.webContents.send('desktop:command', { type: 'answer', answer: { chat: value.sessionId, account: value.account, text: words.trim(), chosen, question: answer.question, about: answer.about } }) }
      notice.on('reply', ({ reply }) => send(reply, false))
      notice.on('action', ({ actionIndex }) => send(replies[actionIndex], true))
      // Without this the notification would be collected, and a click on it would do nothing.
      open.add(notice); setTimeout(() => open.delete(notice), 24 * 3600_000).unref()
      notice.on('click', () => command({ type: 'navigate', path: '/chat/' + value.sessionId, account: value.account }))
      notice.show(); return true
    }
    // Pages from before they sent the text.
    const key = value.account + ':' + value.sessionId + ':' + value.kind
    if (Date.now() - (notifications.get(key) || 0) < 30000) return false
    if (notifications.size > 200) notifications.clear()
    notifications.set(key, Date.now())
    const texts = { approval: 'A chat needs your approval', question: 'A chat has a question', completed: 'A reply is ready' }
    const notice = new Notification({ title, body: nativeText(language, texts[value.kind]) })
    notice.on('click', () => command({ type: 'navigate', path: '/chat/' + value.sessionId, account: value.account }))
    notice.show(); return true
  })
}

const webPreferences = { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false }
/** Pages of Kami stay in its windows, and all others open in the browser. */
function contain({ webContents }) {
  own.add(webContents.id)
  webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' } })
  webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(APP_ORIGIN + '/')) { event.preventDefault(); openExternal(url) }
  })
  webContents.on('will-attach-webview', event => event.preventDefault())
}
function createQuickWindow(bounds) {
  const mac = process.platform === 'darwin', small = new BrowserWindow({
    ...bounds, show: false, frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Kami',
    // On the Mac the page draws the round bar, and the window around it is clear.
    ...(mac ? { transparent: true, backgroundColor: '#00000000' } : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#35373d' : '#ffffff' }),
    // A panel takes the keyboard without bringing the other windows of Kami to the front.
    ...(mac ? { type: 'panel' } : {}), webPreferences,
  })
  contain(small)
  small.setAlwaysOnTop(true, 'floating')
  if (mac) small.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  small.on('close', event => { if (!quitting) { event.preventDefault(); small.hide() } })
  void small.loadURL(APP_ORIGIN + '/quick')
  return small
}

function createWindow() {
  const bounds = config.bounds
  const usableBounds = bounds && Number.isInteger(bounds.width) && Number.isInteger(bounds.height) && bounds.width >= 960 && bounds.height >= 680 &&
    Number.isInteger(bounds.x) && Number.isInteger(bounds.y) && screen.getAllDisplays().some(({ workArea: a }) => bounds.x + bounds.width > a.x + 80 && bounds.x < a.x + a.width - 80 && bounds.y + bounds.height > a.y + 80 && bounds.y < a.y + a.height - 80)
  win = new BrowserWindow({
    width: 1440, height: 960, minWidth: 960, minHeight: 680,
    ...(usableBounds ? bounds : {}),
    title: 'Kami', icon: path.join(__dirname, '../assets/icon.png'), backgroundColor: '#ffffff', show: false,
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 17 } } : {}),
    webPreferences,
  })
  contain(win)
  win.on('closed', () => { win = undefined })
  win.webContents.on('render-process-gone', () => { void oauth.cancel() })
  win.webContents.on('did-start-navigation', (_event, _url, _inPlace, mainFrame) => { if (mainFrame) void oauth.cancel() })
  win.on('close', event => {
    if (!quitting) { event.preventDefault(); win.hide() }
    if (!win.isMaximized() && !win.isFullScreen()) { config.bounds = win.getBounds(); persist() }
  })
  win.once('ready-to-show', show)
  win.on('focus', () => { void lookForChanged() })
  void win.loadURL(APP_ORIGIN + '/')
}

if (installerStartup || !app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', show)
  app.on('before-quit', () => { quitting = true; quick?.stop(); void oauth.cancel() })
  app.on('activate', show)
  app.on('did-become-active', () => { if (tucked) show() })
  // Closing a window never quits the app; only an explicit Quit does.
  app.on('window-all-closed', () => {})
  app.whenReady().then(async () => {
    await loadConfig()
    const ses = session.defaultSession
    ses.setPermissionRequestHandler((contents, permission, callback, details) => callback(permission === 'clipboard-sanitized-write' || microphonePermission(contents, ofKami(contents) && contents, permission, details, details.isMainFrame)))
    ses.setPermissionCheckHandler((contents, permission, origin, details) => permission === 'clipboard-sanitized-write' || microphonePermission(contents, ofKami(contents) && contents, permission, { ...details, securityOrigin: origin }, details.isMainFrame))
    // All remote data passes through the gateway to the chosen Controller. Remote HTML executes only
    // after the owner chose their changed interface, and then under the same policy.
    // Write a new sign-in to disk at once; a crash must not sign the user out.
    ses.cookies.on('changed', () => { void ses.cookies.flushStore().catch(console.error) })
    ses.webRequest.onBeforeRequest((details, callback) => {
      const remote = details.resourceType !== 'mainFrame' && !['kami:', 'blob:', 'data:'].some(scheme => details.url.startsWith(scheme)) && own.has(details.webContentsId) // The app's own requests have no ID.
      const shell = !!details.frame && (details.frame === win?.webContents.mainFrame || details.frame === quick?.contents?.mainFrame)
      callback({ cancel: remote || !mayRequest(details.url, shell) })
    })
    appFiles = createAppFiles({
      folder: path.join(app.getPath('userData'), 'app-files'), ready: path.join(__dirname, '../ready-apps'), fetchImpl: (...args) => net.fetch(...args),
      tell: value => { for (const contents of [win?.webContents, quick?.contents]) if (contents && !contents.isDestroyed()) contents.send('desktop:apps-arrived', value) },
    })
    protocol.handle('kami', gateway({ root: path.join(__dirname, '../dist'), getController: () => controller, usesChanged, appFiles, fetchImpl: (...args) => net.fetch(...args) }))
    const looking = lookForChanged()
    if (config.changedInterface === controller) await looking // Or the app's own pages would show first.
    quick = createQuick({ config, persist, create: createQuickWindow, screen, globalShortcut, alone, front: frontWindow({ trusted: () => systemPreferences.isTrustedAccessibilityClient(false) }) })
    setupIPC(); createWindow(); updateMenus()
    void looking.then(() => { looked = true; if (!usesChanged()) void askForChanged() })
    quick.register()
    powerMonitor.on('resume', () => { for (const contents of [win?.webContents, quick.contents]) contents?.send('desktop:command', { type: 'resume' }) })
  }).catch(error => { console.error(error); app.exit(1) })
}
