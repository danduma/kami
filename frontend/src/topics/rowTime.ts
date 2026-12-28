/** When something last happened, as short as a list has room for: the time today, the weekday this week, and the date before. */
export function rowTime(at: string, language: string, now = new Date()) {
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return ''
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000)
  if (days <= 0) return date.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })
  if (days < 7) return date.toLocaleDateString(language, { weekday: 'short' })
  return date.toLocaleDateString(language, date.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' })
}
