const macRelease = require('./scripts/macos-release-config.cjs').macReleaseConfig()

module.exports = {
  packagerConfig: {
    asar: true,
    ...(process.env.ELECTRON_ZIP_DIR ? { electronZipDir: process.env.ELECTRON_ZIP_DIR } : {}),
    executableName: 'kami',
    appBundleId: 'io.kami.desktop',
    icon: require('node:path').join(__dirname, 'assets/icon'),
    appCategoryType: 'public.app-category.productivity',
    extraResource: ['en', 'zh-Hans', 'zh-Hant', 'es', 'ja', 'pt-BR', 'fr', 'de', 'ko'].map(locale => require('node:path').join(__dirname, 'assets/privacy', locale + '.lproj')),
    extendInfo: {
      NSMicrophoneUsageDescription: 'Kami uses the microphone for dictation when you tap the microphone button.',
      NSAppleEventsUsageDescription: 'Kami uses this to see which apps are open and to work in them for you.',
    },
    // Sign the App here. release:mac notarizes the final DMG once, including its
    // nested code, instead of submitting the App and DMG separately.
    ...(macRelease.osxSign ? { osxSign: macRelease.osxSign } : {}),
    ignore: [/^\/renderer(?:\/|$)/, /^\/tests(?:\/|$)/, /^\/design(?:\/|$)/, /^\/scripts(?:\/|$)/, /^\/out(?:\/|$)/, /^\/\.local(?:\/|$)/, /\.(?:p8|p12|pfx)$/i, /(?:^|\/)\.env(?:\.|$)/],
  },
  // The mini apps that come with Kami open without a download. electron/app-files.cjs reads them.
  hooks: { prePackage: async () => { require('../build/apps/ready-files.cjs').addReadyFiles([require('node:path').join(__dirname, 'ready-apps')]) } },
  makers: [
    { name: '@electron-forge/maker-zip', platforms: ['darwin'] },
    { name: '@electron-forge/maker-squirrel', config: { name: 'kami' } },
    { name: '@electron-forge/maker-deb', config: { options: { maintainer: 'Kami contributors', homepage: 'https://github.com/kamiagent/kami' } } },
    { name: '@electron-forge/maker-rpm', config: {} },
  ],
}
