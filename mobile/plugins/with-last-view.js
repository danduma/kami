const { AndroidConfig, withAndroidColors, withAndroidColorsNight, withAndroidStyles } = require('expo/config-plugins')

// What Android shows from the tap on the icon until the app can draw: the ground of Kami's pages, light or dark.
// Then the module last-view puts the picture of the last time there. See src/darkColor.ts for the dark page.
const name = 'splashscreen_background', light = '#FFFFFF', dark = '#131313'
const set = value => next => { next.modResults = AndroidConfig.Colors.assignColorValue(next.modResults, { name, value }); return next }

function plainStart(styles) {
  const style = styles.resources.style.find(entry => entry.$.name === 'Theme.App.SplashScreen')
  if (!style) throw new Error('Expected the style Theme.App.SplashScreen')
  const own = ['android:windowBackground', 'android:windowSplashScreenBackground']
  style.item = [...(style.item ?? []).filter(item => !own.includes(item.$.name)),
    { $: { name: own[0] }, _: '@color/' + name }, { $: { name: own[1], 'tools:targetApi': '31' }, _: '@color/' + name }]
  styles.resources.$ = { ...styles.resources.$, 'xmlns:tools': 'http://schemas.android.com/tools' }
  return styles
}

module.exports = config => withAndroidStyles(withAndroidColorsNight(withAndroidColors(config, set(light)), set(dark)), next => { next.modResults = plainStart(next.modResults); return next })
Object.assign(module.exports, { plainStart })
