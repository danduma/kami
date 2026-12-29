import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Tabs } from '@kami/apps/ui'
import { Begin, RecordSheet, Split, start, t, useScreens, useWide, Wait } from '@kami/apps/company'
import { Boxes, BoxPage } from './box'
import { Drawing } from './drawing'
import { Overview, Places, Start, top } from './overview'
import { useMap } from './types'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'box'; id: string }

function Company() {
  const [tab, setTab] = useState('now'), [adding, setAdding] = useState(false), wide = useWide(), input = app.input as { box?: string } | null, live = useMap()
  const screens = useScreens<Screen>({ at: 'list' }), { screen } = screens, show = (id: string) => screens.only({ at: 'box', id }), further = (id: string) => screens.open({ at: 'box', id }), chosen = screen.at === 'box' ? screen.id : undefined
  useEffect(() => { if (input?.box) show(input.box) }, [])
  useEffect(() => { app.ui.setTitle(t('Company')); app.ui.setButtons([{ id: 'add', label: t('New box'), icon: 'add', onPress: () => setAdding(true) }]) }, [])
  useEffect(() => { scrollTo(0, 0) }, [screen, tab])
  const tabs = <Tabs label={t('Company')} value={tab} onChange={next => { setTab(next); screens.home() }} tabs={[{ id: 'now', label: t('Now') }, { id: 'map', label: t('Map') }, { id: 'places', label: t('Where things are') }]} />
  return <Wait live={live}>{known => {
    const page = chosen && <BoxPage key={chosen} known={known} id={chosen} open={further} onGone={screens.back} />, ids = top(known)
    return <>
      {tab === 'places' ? <main className="k-page">{tabs}<Places /></main>
        : tab === 'map' && wide ? <div className="b-wide"><main className="k-page">{tabs}{ids.length ? <Drawing known={known} ids={ids} open={show} chosen={chosen} /> : <Start />}{page && <div className="under">{page}</div>}</main></div>
        : tab === 'map' ? <main className="k-page">{page ?? <>{tabs}{known.boxes.some(one => one.id === 'company') ? <BoxPage known={known} id="company" open={show} onGone={screens.back} /> : ids.length ? <Boxes known={known} ids={ids} open={show} /> : <Start />}</>}</main>
        : <Split list={<>{tabs}<Overview known={known} open={show} chosen={chosen} /></>} detail={page} empty={t('Choose a part on the left')} />}
      <RecordSheet collection="boxes" open={adding} title={t('New box')} start={{ of: known.boxes.some(one => one.id === 'company') ? 'company' : undefined }} hide={['guess', 'area', 'measures', 'rank']} onClose={() => setAdding(false)} onSaved={record => show(record.id)} />
    </>
  }}</Wait>
}

void start(app.place === 'chat' ? <Widget /> : <Begin area="company" name="Company"><Company /></Begin>, languages)
