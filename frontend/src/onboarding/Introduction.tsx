import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { BriefcaseBusiness, Check, House, Shuffle, X } from 'lucide-react'
import type { AccountKind } from '../accounts/kind'
import { request } from '../api/controller'
import { COLOURS } from '../bots/bits'
import { Bit } from '../bots/Bit'
import { useChief } from '../bots/ChiefContext'
import { Shapes, Swatches } from '../bots/LookPicker'
import { calledName, surprise, tidyName } from '../bots/looks'
import { useLocale } from '../locale'
import type { ModelRequest } from '../settings/modelOAuth'
import { Ai } from './screens/Ai'
import { aiWords, asksForApp, firstShapes, goals, goalsFor, kinds, mannerOf, manners, mannerText, starterShapes, steps as allSteps } from './steps'
import { useAI } from './useAI'
import './introduction.css'

const kindIcons = { personal: House, business: BriefcaseBusiness }

/** The first meeting with Kami. `close` gets the first request, if the user picked one,
 *  and whether it is for an app. `onKind` saves what the account is for.
 *  With `starters` the chat behind it offers first requests itself, so it does not ask here. */
export function Introduction({ userId, kind, onKind, close, starters = false }: {
  userId: string; kind?: AccountKind; onKind: (kind: AccountKind) => Promise<unknown>; close: (prompt?: string, app?: boolean) => void; starters?: boolean
}) {
  const { t } = useLocale()
  const { look, name, personality, save } = useChief()
  const dialog = useRef<HTMLDialogElement>(null), next = useRef<HTMLButtonElement>(null), first = useRef<HTMLButtonElement>(null)
  const [index, setIndex] = useState(0), [goal, setGoal] = useState<typeof goals[number]>()
  const [draft, setDraft] = useState(name), called = calledName(tidyName(draft))
  // A new account is a personal one until its owner says so, so the first time nothing is chosen.
  const [chosen, setChosen] = useState(starters ? undefined : kind), [saving, setSaving] = useState(false), [kindError, setKindError] = useState(false)
  const [allShapes, setAllShapes] = useState(() => starterShapes.indexOf(look.body) >= firstShapes)
  const manner = mannerOf(personality, t), [own, setOwn] = useState('')
  const ai = useAI(useCallback<ModelRequest>((path, options) => request(path, options, userId), [userId]))
  const steps = starters ? allSteps.filter(step => step.id !== 'start') : allSteps
  const step = steps[index], last = index === steps.length - 1, choosing = step.id === 'start'
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => { (step.id === 'kind' ? first : next).current?.focus() }, [step.id])
  // What the user wrote in Settings stays one of the choices.
  useEffect(() => { if (!manner) setOwn(personality) }, [manner, personality])
  function go(to: number) { save({ name: draft }); setIndex(to) }
  function finish(prompt?: string) { save({ name: draft, introduced: true }); close(prompt, asksForApp(goal?.id)) }
  async function forward() {
    if (step.id === 'kind' && chosen !== kind) {
      setSaving(true); setKindError(false)
      try { await onKind(chosen!) } catch { setKindError(true); return } finally { setSaving(false) }
    }
    if (last) finish(goal?.prompt ? t(goal.prompt) : undefined); else go(index + 1)
  }
  const blocked = saving || step.id === 'kind' && !chosen || step.id === 'ai' && !ai.state.names.length && !ai.state.waiting || choosing && !goal
  const words = step.id === 'ai' ? aiWords(ai.state, t) : step.id === 'yours' ? { title: t(step.title), text: manner ? t(manner.sample) : own } : undefined
  const shown = choosing && goal && goal.id !== 'chat' ? { ...look, body: goal.body } : look
  const state = choosing && goal || step.id === 'ai' && ai.state.names.length ? 'done' : step.state
  return <dialog ref={dialog} className={'intro is-' + step.id} aria-label={t('Meet {name}', { name: called })} onCancel={event => { event.preventDefault(); if (event.target === event.currentTarget) finish() }}>
    <header><button type="button" className="icon-button" aria-label={t('Skip')} title={t('Skip')} onClick={() => finish()}><X size={24} /></button>
      <div className="intro-progress" role="progressbar" aria-label={t('Progress')} aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1}><i style={{ width: (index + 1) / steps.length * 100 + '%' }} /></div></header>
    <div key={step.id} className="intro-scene" style={{ '--stage': COLOURS[look.colour][0] } as CSSProperties}>
      <div className="intro-bubble" aria-live={index ? 'polite' : 'off'}><h1>{words?.title ?? t(step.title, { name: called })}</h1><p>{words?.text ?? t(step.text)}</p></div>
      <div className="intro-kami"><Bit look={shown} state={state} size={210} /></div>
      <div className={'intro-props intro-' + step.id}>
        {step.id === 'kind' && <>{kinds.map((item, at) => {
          const Icon = kindIcons[item.id]
          return <button ref={at ? undefined : first} type="button" key={item.id} className="intro-choice intro-side" aria-pressed={chosen === item.id} onClick={() => { setChosen(item.id); setKindError(false) }}>
            <Icon size={34} strokeWidth={1.7} aria-hidden="true" /><strong>{t(item.title)}</strong><span>{t(item.text)}</span>{chosen === item.id && <i className="intro-tick"><Check size={15} strokeWidth={3.2} /></i>}</button>
        })}<p>{t('Both? Pick one now. The other gets its own account, side by side.')}</p>
          {kindError && <p role="alert" className="intro-problem">{t('Could not save this. Try again.')}</p>}</>}
        {step.id === 'ai' && <Ai ai={ai} onNone={() => go(index + 1)} />}
        {step.id === 'yours' && <>
          <input className="intro-name" aria-label={t('Name')} placeholder="Kami" maxLength={40} autoComplete="off" spellCheck={false} value={draft} onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); next.current?.focus() } }} />
          <Swatches look={look} t={t} onChange={look => save({ look })} />
          <Shapes look={look} bodies={allShapes ? starterShapes : starterShapes.slice(0, firstShapes)} t={t} onChange={look => save({ look })} />
          <div className="intro-manners"><button type="button" className="intro-choice" onClick={() => save({ look: surprise(look) })}><Shuffle size={17} />{t('Surprise me')}</button>
            {!allShapes && <button type="button" className="intro-choice" onClick={() => setAllShapes(true)}>{t('More shapes')}</button>}</div>
          <div className="intro-manners" role="group" aria-label={t('Personality')}>
            {own && <button type="button" className="intro-choice" aria-pressed={!manner} onClick={() => save({ personality: own })}>{t('My own words')}</button>}
            {manners.map(item => <button type="button" key={item.id} className="intro-choice" aria-pressed={manner === item} onClick={() => save({ personality: mannerText(item, t) })}>{t(item.label)}</button>)}</div>
        </>}
        {choosing && goalsFor(chosen === 'business').map(item => <button type="button" key={item.id} className="intro-choice" aria-pressed={goal === item} onClick={() => setGoal(item)}><Bit look={{ ...look, body: item.id === 'chat' ? look.body : item.body }} size={40} still />{t(item.label)}</button>)}
      </div>
    </div>
    <footer>{index > 0 && <button type="button" className="intro-back" onClick={() => go(index - 1)}>{t('Back')}</button>}
      <button ref={next} type="button" className="intro-next" disabled={blocked} onClick={() => { void forward() }}>{t(last ? 'Let’s go' : 'Continue')}</button></footer>
  </dialog>
}
