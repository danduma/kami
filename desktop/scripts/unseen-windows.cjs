// Loaded into Electron before Kami by ./electron.cjs. The windows of a test are real, so their size and
// whether they are open can be checked, but nobody sees them and they never take the keyboard or a click.
const Module = require('node:module')
const electron = require('electron')
const { app, dialog } = electron

// Electron shows an error of the main process in a box over everything, and then waits for a click.
const failed = error => { console.error(error); app.exit(1) }
process.on('uncaughtException', failed)
dialog.showErrorBox = (title, content) => failed(new Error(title + '\n' + content))

// The system may take a window that nobody sees for a covered one, and then its page would be slowed down.
for (const name of ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling']) app.commandLine.appendSwitch(name)
app.focus = () => {}
app.on('browser-window-created', (_event, win) => {
  win.setOpacity(0); win.setIgnoreMouseEvents(true); win.setHasShadow(false)
  win.show = () => win.showInactive()
  win.focus = () => {}
})
// An icon in the menu bar and a notification would be seen too.
class UnseenTray extends require('node:events') {
  destroyed = false
  destroy() { this.destroyed = true }
  isDestroyed() { return this.destroyed }
  setImage() {} setPressedImage() {} setToolTip() {} setTitle() {} setContextMenu() {} popUpContextMenu() {} closeContextMenu() {}
}
class UnseenNotification extends require('node:events') {
  static isSupported() { return true }
  constructor(options) { super(); this.options = options }
  show() { (globalThis.unseenNotifications ??= []).push(this); this.emit('show') }
  close() { this.emit('close') }
}
// The properties of the module itself cannot be replaced.
const unseen = Object.create(electron, { Tray: { enumerable: true, value: UnseenTray }, Notification: { enumerable: true, value: UnseenNotification } })
const load = Module._load
Module._load = function (request, ...rest) { return request === 'electron' ? unseen : load.call(this, request, ...rest) }
