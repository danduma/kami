import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Tabs } from '@kami/apps/ui'
import { Elsewhere, RecordSheet, Split, start, t, useScreens, useWide } from '@kami/apps/company'
import { Causes, OpenCases, Solved } from './lists'
import { CasePage } from './page'
import { now } from './types'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'case'; id: string }

function Support() {
  const [tab, setTab] = useState('open'), [adding, setAdding] = useState(false), wide = useWide(), input = app.input as { case?: string } | null
  const screens = useScreens<Screen>({ at: 'list' }), { screen } = screens, show = (id: string) => screens.only({ at: 'case', id }), chosen = screen.at === 'case' ? screen.id : undefined
  useEffect(() => { if (input?.case) show(input.case) }, [])
  useEffect(() => { app.ui.setTitle(t('Support')); app.ui.setButtons([{ id: 'add', label: t('New case'), icon: 'add', onPress: () => setAdding(true) }]) }, [])
  useEffect(() => { scrollTo(0, 0) }, [screen])
  const list = <>
    <Tabs label={t('Support')} value={tab} onChange={next => { setTab(next); if (wide) screens.home() }} tabs={[{ id: 'open', label: t('Open') }, { id: 'solved', label: t('Solved') }, { id: 'causes', label: t('What goes wrong') }]} />
    <Elsewhere area="support" />
    {tab === 'open' ? <OpenCases open={show} chosen={chosen} onNew={() => setAdding(true)} /> : tab === 'solved' ? <Solved open={show} chosen={chosen} /> : <Causes open={show} />}
  </>
  return <>
    <Split list={list} detail={chosen && <CasePage key={chosen} id={chosen} onGone={screens.back} open={id => screens.open({ at: 'case', id })} />} empty={t('Choose a case on the left')} />
    <RecordSheet collection="cases" open={adding} title={t('New case')} start={{ state: 'new', kind: 'question', urgency: 'normal', receivedAt: now() }} first={['title', 'party', 'kind', 'urgency', 'due']} hide={['draft', 'answeredAt', 'solvedAt', 'state', 'cause', 'outcome', 'cost', 'rating']} onClose={() => setAdding(false)} onSaved={record => show(record.id)} />
  </>
}

void start(app.place === 'chat' ? <Widget /> : <Support />, languages)
