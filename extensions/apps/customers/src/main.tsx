import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Tabs } from '@kami/apps/ui'
import { RecordSheet, Split, start, t, useScreens, useWide } from '@kami/apps/company'
import { DealPage, Deals } from './deals'
import { Next } from './next'
import { PartyPage, People } from './people'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'party' | 'deal'; id: string }

function Customers() {
  const [tab, setTab] = useState('people'), [adding, setAdding] = useState<{ what: 'party' | 'deal'; party?: string }>(), wide = useWide()
  const input = app.input as { party?: string; deal?: string } | null
  const screens = useScreens<Screen>({ at: 'list' }), { screen } = screens
  useEffect(() => { if (input?.party) screens.only({ at: 'party', id: input.party }); else if (input?.deal) screens.only({ at: 'deal', id: input.deal }) }, [])
  useEffect(() => { app.ui.setTitle(t('Customers')); app.ui.setButtons([{ id: 'add', label: t(tab === 'people' ? 'Add somebody' : 'New deal'), icon: 'add', onPress: () => setAdding({ what: tab === 'people' ? 'party' : 'deal' }) }]) }, [tab])
  useEffect(() => { scrollTo(0, 0) }, [screen])
  // From the list one thing replaces another. From a page one goes further in.
  const show = (at: 'party' | 'deal', further = false) => (id: string) => further ? screens.open({ at, id }) : screens.only({ at, id })
  const list = <>
    <Tabs label={t('Customers')} value={tab} onChange={next => { setTab(next); if (wide) screens.home() }} tabs={[{ id: 'people', label: t('People') }, { id: 'deals', label: t('Deals') }, { id: 'next', label: t('Next') }]} />
    {tab === 'people' ? <People open={show('party')} chosen={screen.at === 'party' ? screen.id : undefined} onNew={() => setAdding({ what: 'party' })} /> : tab === 'deals' ? <Deals open={show('deal')} onNew={() => setAdding({ what: 'deal' })} /> : <Next openDeal={show('deal')} openParty={show('party')} />}
  </>
  const detail = screen.at === 'party' ? <PartyPage key={screen.id} id={screen.id} openDeal={show('deal', true)} openParty={show('party', true)} onDeal={party => setAdding({ what: 'deal', party })} />
    : screen.at === 'deal' ? <DealPage key={screen.id} id={screen.id} openParty={show('party', true)} onGone={screens.back} /> : undefined
  return <>
    {/* The board of deals needs the whole width. */}
    {wide && tab === 'deals' && !detail ? <div className="b-wide"><main className="k-page">{list}</main></div> : <Split list={list} detail={detail} empty={t('Choose somebody on the left')} />}
    <RecordSheet collection="parties" open={adding?.what === 'party'} title={t('Add somebody')} start={{ kind: 'person', roles: ['customer'] }} hide={['archived']} onClose={() => setAdding(undefined)} onSaved={record => show('party')(record.id)} />
    <RecordSheet collection="deals" open={adding?.what === 'deal'} title={t('New deal')} start={{ stage: 'new', ...(adding?.party && { party: adding.party }) }} hide={['quote', 'closedOn', 'lostWhy', 'stage']} onClose={() => setAdding(undefined)} onSaved={record => show('deal', !!adding?.party)(record.id)} />
  </>
}

void start(app.place === 'chat' ? <Widget /> : <Customers />, languages)
