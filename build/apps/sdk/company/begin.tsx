import React from 'react'
import { Section } from '../ui/index.jsx'
import { run, useRecord } from './data.ts'
import { RecordForm } from './fields.tsx'
import { Wait } from './parts.tsx'
import { t } from './words.ts'
import type { ReactNode } from 'react'

/** The app itself, or first the few questions about the business when nobody has answered them.
 *  With the answers the area is set up too, with its first categories. Kami's own setup does the same. */
export function Begin({ area, name, children }: { area: string; name: string; children: ReactNode }) {
  const live = useRecord('business', 'main')
  return <Wait live={live}>{record => record ? <>{children}</> : <main className="k-page"><Section title={t('First, your business')}>
    <span className="k-muted">{t('Only the name and the country are needed. The rest can wait. You can also ask Kami to fill this in.')}</span>
    <RecordForm collection="business" as="main" start={{ currency: currencyHere(), language: navigator.language.split('-')[0] }} first={['name', 'country', 'currency']} onSaved={() => void run('area.set', { id: area, name, home: 'kami' }).catch(() => {})} />
  </Section></main>}</Wait>
}
const euro = ['AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK'], others: Record<string, string> = { US: 'USD', GB: 'GBP', CH: 'CHF', JP: 'JPY', KR: 'KRW', CN: 'CNY', TW: 'TWD', BR: 'BRL', CA: 'CAD', AU: 'AUD', MX: 'MXN', IN: 'INR', PL: 'PLN', SE: 'SEK', NO: 'NOK', DK: 'DKK' }
const currencyHere = () => { const region = new Intl.Locale(navigator.language).maximize().region ?? ''; return others[region] ?? (euro.includes(region) ? 'EUR' : undefined) }
