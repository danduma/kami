const { withDangerousMod } = require('expo/config-plugins')

// The mini apps that come with Kami are inside the phone app, so that the first one opens without a download.
const add = platform => config => withDangerousMod(config, [platform, next => {
  require('../scripts/ready-apps.cjs').addReadyApps([platform])
  return next
}])
module.exports = config => add('ios')(add('android')(config))
