// The two macOS permissions that Kami needs to use this computer. The driver
// uses Kami's and never asks by itself.
const page = 'x-apple.systempreferences:com.apple.preference.security?Privacy_'
const pages = { accessibility: page + 'Accessibility', screen: page + 'ScreenCapture' }

function permissions({ platform = process.platform, systemPreferences, desktopCapturer, openExternal }) {
  return {
    /** What `check_permissions` of a driver that was started just now means for the owner. */
    read(result) {
      if (platform !== 'darwin') return { accessibility: true, screen: true }
      const { accessibility, screen_recording } = result.structuredContent
      return { accessibility, screen: screen_recording }
    },
    /** Asking puts Kami on the list in System Settings, where the owner turns it on. */
    async ask(kind) {
      if (platform !== 'darwin' || !Object.hasOwn(pages, kind)) return
      if (kind === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true)
      else await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {})
      await openExternal(pages[kind])
    },
  }
}

module.exports = { permissions }
