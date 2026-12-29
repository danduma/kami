/** On every request. Kami gives times in the zone of the device that was used last. */
export const timeZoneHeader = 'X-Client-Time-Zone'
/** The app a request comes from. The apps look different, so Kami has to know which one the owner sees. */
export const appHeader = 'X-Client-App'
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || ''
