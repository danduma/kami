// Puts the files of the mini apps that come with Kami into the phone app: node scripts/ready-apps.cjs
const path = require('node:path')
const { addReadyFiles } = require('../../build/apps/ready-files.cjs')

const native = path.resolve(__dirname, '../modules/app-view')
// A folder with a dot does not count as native code (native-parts.cjs).
const places = { android: path.join(native, 'android/.ready/ready-apps'), ios: path.join(native, 'ios/.ready') }
const addReadyApps = (platforms = Object.keys(places)) => addReadyFiles(platforms.map(platform => places[platform]))

if (require.main === module) console.log(`${addReadyApps()} files of the mini apps are in the phone app.`)
module.exports = { addReadyApps }
