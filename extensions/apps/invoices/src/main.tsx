import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Sheet, Tabs } from '@kami/apps/ui'
import { Begin, Elsewhere, RecordForm, run, Split, start, t, useAct, useScreens, useWide, Wrong } from '@kami/apps/company'
import { Bills, NewBill } from './bills'
import { PaperPage } from './paper'
import { Repeating } from './repeating'
import { Sales } from './sales'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'paper'; id: string }

function Invoices() {
  const [tab, setTab] = useState('out'), [adding, setAdding] = useState(false), [settings, setSettings] = useState(false), wide = useWide(), { act, error } = useAct()
  const input = app.input as { paper?: string } | null, screens = useScreens<Screen>({ at: 'list' }), { screen } = screens
  const show = (id: string) => screens.only({ at: 'paper', id }), further = (id: string) => screens.open({ at: 'paper', id })
  const make = async (kind: string) => show((await run<{ id: string }>('paper.save', { kind, lines: [] })).id), write = (kind: string) => act(() => make(kind))
  const add = () => tab === 'bills' ? setAdding(true) : void act(async () => {
    const kind = await app.ui.sheet({ title: t('New'), items: [{ id: 'invoice', label: t('Invoice') }, { id: 'quote', label: t('Quote') }] })
    if (kind) await make(kind)
  })
  useEffect(() => { if (input?.paper) show(input.paper) }, [])
  useEffect(() => { app.ui.setTitle(t('Invoices')); app.ui.setButtons([{ id: 'add', label: t(tab === 'bills' ? 'Add a bill' : 'New'), icon: 'add', onPress: add }, { id: 'business', label: t('Your business'), icon: 'settings', onPress: () => setSettings(true) }]) }, [tab])
  useEffect(() => { scrollTo(0, 0) }, [screen])
  const chosen = screen.at === 'paper' ? screen.id : undefined
  const list = <>
    <Tabs label={t('Invoices')} value={tab} onChange={next => { setTab(next); if (wide) screens.home() }} tabs={[{ id: 'out', label: t('Written') }, { id: 'bills', label: t('Bills') }, { id: 'repeating', label: t('Repeating') }]} />
    <Elsewhere area="money" /><Wrong>{error}</Wrong>
    {tab === 'out' ? <Sales open={show} chosen={chosen} onNew={() => void write('invoice')} settings={() => setSettings(true)} /> : tab === 'bills' ? <Bills open={show} chosen={chosen} onNew={() => setAdding(true)} /> : <Repeating open={show} />}
  </>
  return <>
    <Split list={list} detail={chosen && <PaperPage key={chosen} id={chosen} onGone={screens.back} open={further} />} empty={t('Choose a paper on the left')} />
    <Sheet open={adding} title={t('Add a bill')} closeLabel={t('Cancel')} onClose={() => setAdding(false)}>{adding && <NewBill onSaved={id => { setAdding(false); show(id) }} />}</Sheet>
    <Sheet open={settings} title={t('Your business')} closeLabel={t('Close')} onClose={() => setSettings(false)}>{settings && <RecordForm collection="business" id="main" onSaved={() => setSettings(false)} />}</Sheet>
  </>
}

void start(app.place === 'chat' ? <Widget /> : <Begin area="money" name="Money"><Invoices /></Begin>, languages)
