/** On every request. Kami gives times in the zone of the device that was used last. */
export const timeZoneHeader = 'X-Client-Time-Zone'
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || ''
