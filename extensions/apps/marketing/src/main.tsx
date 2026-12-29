import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Tabs } from '@kami/apps/ui'
import { Elsewhere, RecordSheet, Split, start, t, useScreens, useWide } from '@kami/apps/company'
import { Calendar } from './calendar'
import { CampaignPage, Campaigns } from './campaigns'
import { News, Outcome } from './news'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'campaign'; id: string }

function Marketing() {
  const [tab, setTab] = useState('campaigns'), [adding, setAdding] = useState(false), wide = useWide(), input = app.input as { campaign?: string } | null
  const screens = useScreens<Screen>({ at: 'list' }), { screen } = screens, show = (id: string) => screens.only({ at: 'campaign', id }), chosen = screen.at === 'campaign' ? screen.id : undefined
  useEffect(() => { if (input?.campaign) show(input.campaign) }, [])
  useEffect(() => { app.ui.setTitle(t('Marketing')); app.ui.setButtons([{ id: 'add', label: t('New campaign'), icon: 'add', onPress: () => setAdding(true) }]) }, [])
  useEffect(() => { scrollTo(0, 0) }, [screen])
  const list = <>
    <Tabs label={t('Marketing')} value={tab} onChange={next => { setTab(next); if (wide) screens.home() }} tabs={[{ id: 'campaigns', label: t('Campaigns') }, { id: 'calendar', label: t('Calendar') }, { id: 'news', label: t('News') }, { id: 'results', label: t('Results') }]} />
    <Elsewhere area="marketing" />
    {tab === 'campaigns' ? <Campaigns open={show} chosen={chosen} onNew={() => setAdding(true)} /> : tab === 'calendar' ? <Calendar open={show} chosen={chosen} /> : tab === 'news' ? <News /> : <Outcome open={show} />}
  </>
  return <>
    {wide && tab === 'news' && !chosen ? <main className="k-page">{list}</main> : <Split list={list} detail={chosen && <CampaignPage key={chosen} id={chosen} onGone={screens.back} />} empty={t('Choose a campaign on the left')} />}
    <RecordSheet collection="campaigns" open={adding} title={t('New campaign')} start={{ state: 'idea' }} hide={['spent', 'reached', 'answers', 'customers', 'learned']} onClose={() => setAdding(false)} onSaved={record => show(record.id)} />
  </>
}

void start(app.place === 'chat' ? <Widget /> : <Marketing />, languages)
