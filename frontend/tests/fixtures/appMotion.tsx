// The shared controls that move, one of each. The test changes what they show.
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BarChart, Button, LineChart, List, Page, Row, Sheet, Stat, Stats, Tabs, Tick } from '@kami/apps/ui'

const first = { rows: ['Milk', 'Bread', 'Apples', 'Rice'], left: 420, note: 'Monday', bars: [3, 5, 2], tab: 'one', open: false, done: [] as string[] }
function Motion() {
  const [state, set] = useState(first)
  useEffect(() => { (window as any).change = (next: Partial<typeof first>) => set(old => ({ ...old, ...next })) }, [])
  return <Page title="Shopping">
    <Stats><Stat label="Left" value={state.left} format={value => '€' + value} /><Stat label="Day" value={state.note} /></Stats>
    <Tabs label="View" value={state.tab} onChange={tab => set(old => ({ ...old, tab }))} tabs={[{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }, { id: 'three', label: 'Three' }]} />
    <List>{state.rows.map(row => <Row key={row} title={row} before={<Tick label={row} checked={state.done.includes(row)} onChange={on => set(old => ({ ...old, done: on ? [...old.done, row] : old.done.filter(item => item !== row) }))} />} />)}</List>
    <BarChart label="Bars" data={state.bars.map((value, n) => ({ label: 'd' + n, value }))} />
    <LineChart label="Line" labels={['a', 'b', 'c']} series={[{ values: state.bars }]} />
    <Button kind="main" onPress={() => set(old => ({ ...old, open: true }))}>Add</Button>
    <Sheet open={state.open} title="Add something" onClose={() => set(old => ({ ...old, open: false }))}><p>Words</p></Sheet>
  </Page>
}
const app = <Motion />
createRoot(document.getElementById('root')!).render(location.search.includes('strict') ? <React.StrictMode>{app}</React.StrictMode> : app)
