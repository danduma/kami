const { withAndroidManifest, withMainActivity } = require('expo/config-plugins')

// The module app-icon has a launcher entry for every look of Kami and turns one of them on.
// An entry can only be turned off if it is an alias, so the activity itself gets another name.
// The alias of the default look takes the old one: home screens keep pointing to it after an update.
const launcher = filter => filter.category?.some(category => category.$['android:name'] === 'android.intent.category.LAUNCHER')
function aliasLauncher(manifest) {
  const application = manifest.manifest.application[0]
  const activity = application.activity.find(entry => entry.$['android:name'] === '.MainActivity')
  const filters = activity?.['intent-filter']?.filter(launcher) ?? []
  if (filters.length !== 1) throw new Error('Expected one launcher activity, .MainActivity')
  activity.$['android:name'] = '.KamiActivity'
  activity['intent-filter'] = activity['intent-filter'].filter(filter => !launcher(filter))
  application['activity-alias'] = [...application['activity-alias'] ?? [], {
    $: { 'android:name': '.MainActivity', 'android:targetActivity': '.KamiActivity', 'android:exported': 'true' }, 'intent-filter': filters,
  }]
  return manifest
}
function renameActivity(source) {
  if (!/\bclass MainActivity\b/.test(source)) throw new Error('Expected the class MainActivity')
  return source.replace(/\bclass MainActivity\b/, 'class KamiActivity')
}

module.exports = config => withMainActivity(withAndroidManifest(config, next => {
  next.modResults = aliasLauncher(next.modResults)
  return next
}), next => {
  next.modResults.contents = renameActivity(next.modResults.contents)
  return next
})
Object.assign(module.exports, { aliasLauncher, renameActivity })
