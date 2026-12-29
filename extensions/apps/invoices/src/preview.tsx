import React, { useEffect, useRef, useState } from 'react'
import { Sheet } from '@kami/apps/ui'
import { company, t, useLive, Wait } from '@kami/apps/company'

/** The paper as it is printed, made smaller until it fits. Its styles stay in a shadow tree, away from those of the app. */
function Printed({ id }: { id: string }) {
  const live = useLive(() => company.run<{ html: string }>('paper.page', { id }), ['page', id])
  return <Wait live={live}>{({ html }) => <Paper html={html} />}</Wait>
}
function Paper({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), [height, setHeight] = useState(0)
  useEffect(() => {
    const node = sheet.current!, page = new DOMParser().parseFromString(html, 'text/html'), root = node.shadowRoot ?? node.attachShadow({ mode: 'open' })
    const style = document.createElement('style'), body = document.createElement('div')
    // On paper the printer makes the margins. Here the page has them itself.
    style.textContent = [...page.querySelectorAll('style')].map(one => one.textContent!.replace(/^body\{/m, '.page{')).join('\n') + '\n.page{padding:18mm 18mm 16mm;min-height:297mm}'
    body.className = 'page'; body.lang = page.documentElement.lang; body.append(...page.body.childNodes)
    root.replaceChildren(style, body)
    const fit = () => { const scale = box.current!.clientWidth / 794; node.style.transform = `scale(${scale})`; setHeight(node.offsetHeight * scale) }
    const watch = new ResizeObserver(fit)
    watch.observe(box.current!); watch.observe(node)
    return () => watch.disconnect()
  }, [html])
  return <div ref={box} className="sheet" style={{ height }}><div ref={sheet} role="document" aria-label={t('The page')} /></div>
}
export const Preview = ({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) => <Sheet open={open} title={t('As it is printed')} closeLabel={t('Close')} onClose={onClose}>{open && <Printed id={id} />}</Sheet>
