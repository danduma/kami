import { useId, useState, type ReactNode } from 'react'
import { APIError, editSchedule } from '../api/controller'
import { weekdayLabels } from '../i18n/format'
import { useLocale } from '../locale'
import { clockParts, initialScheduleForm, scheduleSubmission, ScheduleFormError, zonedInstant, type IntervalUnit, type ScheduleForm, type SimpleScheduleKind } from './scheduleForm'
import { scheduleProblem, type Schedule } from './schedules'

const kinds: { kind: SimpleScheduleKind; label: string }[] = [
  { kind: 'at', label: 'Once' }, { kind: 'daily', label: 'Daily' }, { kind: 'weekly', label: 'Weekly' }, { kind: 'every', label: 'Fixed interval' }, { kind: 'news', label: 'When something new comes in' },
]
const units: { unit: IntervalUnit; label: string }[] = [{ unit: 'minutes', label: 'minute(s)' }, { unit: 'hours', label: 'hour(s)' }, { unit: 'days', label: 'day(s)' }]

function Choice({ chosen, disabled, onChoose, children }: { chosen: boolean; disabled: boolean; onChoose: () => void; children: ReactNode }) {
  return <button type="button" disabled={disabled} aria-pressed={chosen} onClick={onChoose}>{children}</button>
}

export function ScheduleEditor({ userId, task, close }: { userId: string; task: Schedule; close: () => void }) {
  const { t, language } = useLocale()
  const [initial] = useState(() => initialScheduleForm(task)), [form, setForm] = useState(initial), when = useId()
  // The date field shows what was typed, which may not be a complete date yet.
  const [typedDate, setTypedDate] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const change = (patch: Partial<ScheduleForm>, timing = true) => {
    setForm(previous => ({ ...previous, ...patch, ...(timing && { timingChanged: true }) }))
    if (timing) setTypedDate(undefined)
    setError('')
  }
  const local = Number.isFinite(form.when.getTime()) ? clockParts(form.when, form.zone) : { date: '', time: '' }
  async function save() {
    setError('')
    try {
      const patch = scheduleSubmission(form, task, '')
      setBusy(true)
      if (Object.keys(patch).length) await editSchedule(userId, task, patch)
      close()
    } catch (cause) {
      setError(cause instanceof ScheduleFormError ? cause.message : scheduleProblem(cause instanceof APIError ? cause.message : undefined))
      setBusy(false)
    }
  }
  return <form className="task-form" aria-label={t('Edit task')} onSubmit={event => { event.preventDefault(); void save() }}>
    <label>{t('Task name')}<input value={form.title} maxLength={120} disabled={busy} onChange={event => change({ title: event.target.value }, false)} /></label>
    <label>{t('Task content')}<textarea rows={6} value={form.prompt} disabled={busy} onChange={event => change({ prompt: event.target.value }, false)} /></label>
    <div className="task-when"><span id={when}>{t('When to run')}</span><div className="task-days" role="group" aria-labelledby={when}>
      {initial.kind === 'custom' && <Choice chosen={form.kind === 'custom'} disabled={busy} onChoose={() => change({ kind: 'custom', timingChanged: false }, false)}>{t('Keep the current schedule')}</Choice>}
      {kinds.map(({ kind, label }) => <Choice key={kind} chosen={form.kind === kind} disabled={busy} onChoose={() => { if (form.kind !== kind) change({ kind }) }}>{t(label)}</Choice>)}
    </div></div>
    {form.kind === 'at' && <label>{t('Date')}<input type="datetime-local" value={typedDate ?? (local.date && local.date + 'T' + local.time.slice(0, 5))} disabled={busy}
      onChange={event => { change({ when: zonedInstant(event.target.value, form.zone) }); setTypedDate(event.target.value) }} /></label>}
    {(form.kind === 'daily' || form.kind === 'weekly') && <label>{t('Time')}<input type="time" value={local.time.slice(0, 5)} disabled={busy}
      onChange={event => change({ when: zonedInstant((local.date || clockParts(new Date(), form.zone).date) + 'T' + event.target.value, form.zone) })} /></label>}
    {form.kind === 'weekly' && <div className="task-days" role="group" aria-label={t('Weekly')}>{weekdayLabels(language).map((label, index) => <Choice key={index} disabled={busy} chosen={form.weekdays.includes(index + 1)}
      onChoose={() => change({ weekdays: form.weekdays.includes(index + 1) ? form.weekdays.filter(day => day !== index + 1) : [...form.weekdays, index + 1] })}>{label}</Choice>)}</div>}
    {form.kind === 'every' && <div className="task-interval"><label>{t('Repeat every')}<input type="number" min={1} step={1} value={form.interval} disabled={busy} onChange={event => change({ interval: event.target.value })} /></label>
      <div className="task-days" role="group" aria-label={t('Repeat every')}>{units.map(({ unit, label }) => <Choice key={unit} chosen={form.unit === unit} disabled={busy} onChoose={() => change({ unit })}>{t(label)}</Choice>)}</div></div>}
    {(form.kind === 'at' || form.kind === 'daily' || form.kind === 'weekly') && <small>{t('Time zone')} · {form.zone}</small>}
    {error && <p className="feedback" role="alert">{t(error)}</p>}
    <div className="task-actions">
      <button type="submit" className="primary-button" disabled={busy || !form.prompt.trim()}>{t('Save changes')}</button>
      <button type="button" className="model-secondary" disabled={busy} onClick={close}>{t('Cancel')}</button>
    </div>
  </form>
}
