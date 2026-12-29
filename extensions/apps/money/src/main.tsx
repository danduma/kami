import React, { useEffect, useState } from 'react'
import { app } from '@kami/apps'
import { Sheet, Tabs } from '@kami/apps/ui'
import { Begin, Elsewhere, RecordSheet, Split, start, t, useScreens, useWide } from '@kami/apps/company'
import { Bring } from './bring'
import { BooksPage } from './books'
import { AddLine, LinePage, Lines } from './lines'
import { MonthPage, Months } from './months'
import { Now } from './now'
import { Questions, useQuestions } from './questions'
import { Widget } from './widget'
import { languages } from './words'
import './app.css'

type Screen = { at: 'list' } | { at: 'line' | 'month' | 'books'; id: string }

function Money() {
  const input = app.input as { show?: string; month?: string; line?: string } | null
  const [tab, setTab] = useState(input?.show === 'questions' ? 'questions' : input?.month ? 'months' : 'now'), [sheet, setSheet] = useState<'bring' | 'add' | 'business'>(), wide = useWide()
  const screens = useScreens<Screen>({ at: 'list' }), { screen } = screens, questions = useQuestions().value?.length ?? 0
  const show = (at: 'line' | 'month' | 'books') => (id: string) => screens.only({ at, id })
  useEffect(() => { if (input?.month) show('month')(input.month); else if (input?.line) show('line')(input.line) }, [])
  useEffect(() => { app.ui.setTitle(t('Money')); app.ui.setButtons([{ id: 'add', label: t('Bring in or write'), icon: 'add', onPress: () => void app.ui.sheet({ title: t('Bank lines'), items: [{ id: 'bring', label: t('Bring in bank lines') }, { id: 'add', label: t('Write a line') }] }).then(id => { if (id === 'bring' || id === 'add') setSheet(id) }) }, { id: 'business', label: t('Your business'), icon: 'settings', onPress: () => setSheet('business') }]) }, [])
  useEffect(() => { scrollTo(0, 0) }, [screen, tab])
  const go = (next: string) => { setTab(next); screens.home() }
  const list = <>
    <Tabs label={t('Money')} value={tab} onChange={go} tabs={[{ id: 'now', label: t('Now') }, { id: 'questions', label: questions ? t('Questions ({count})', { count: questions }) : t('Questions') }, { id: 'lines', label: t('Lines') }, { id: 'months', label: t('Months') }]} />
    <Elsewhere area="money" />
    {tab === 'now' ? <Now bring={() => setSheet('bring')} questions={questions} ask={() => go('questions')} /> : tab === 'questions' ? <Questions /> : tab === 'lines' ? <Lines open={show('line')} chosen={screen.at === 'line' ? screen.id : undefined} bring={() => setSheet('bring')} /> : <Months open={show('month')} chosen={screen.at === 'month' ? screen.id : undefined} books={show('books')} page={screen.at === 'books' ? screen.id : undefined} />}
  </>
  const detail = screen.at === 'line' ? <LinePage key={screen.id} id={screen.id} onGone={screens.back} /> : screen.at === 'month' ? <MonthPage key={screen.id} id={screen.id} /> : screen.at === 'books' ? <BooksPage key={screen.id} id={screen.id} /> : undefined
  return <>
    {/* What is now, and the questions, have nothing beside them. */}
    {wide && !detail && (tab === 'now' || tab === 'questions') ? <main className="k-page">{list}</main> : <Split list={list} detail={detail} empty={t(tab === 'months' ? 'Choose a month on the left' : 'Choose a line on the left')} />}
    <Sheet open={sheet === 'bring'} title={t('Bring in bank lines')} closeLabel={t('Close')} onClose={() => setSheet(undefined)}>{sheet === 'bring' && <Bring onDone={() => setSheet(undefined)} onQuestions={() => { setSheet(undefined); go('questions') }} />}</Sheet>
    <AddLine open={sheet === 'add'} onClose={() => setSheet(undefined)} onSaved={id => { setSheet(undefined); setTab('lines'); show('line')(id) }} />
    <RecordSheet collection="business" id="main" open={sheet === 'business'} title={t('Your business')} first={['minimumCash', 'currency', 'yearStarts']} onClose={() => setSheet(undefined)} />
  </>
}

void start(app.place === 'chat' ? <Widget /> : <Begin area="money" name="Money"><Money /></Begin>, languages)
