// Every rule is inside :where(), so one plain class of the app is enough to change it.
const css = `
:where(html){--b-good:#1a7f4b;--b-good-soft:#e5f5ec;--b-warn:#8f5b00;--b-warn-soft:#fdf1d8}
:where(html[data-kami-theme=dark]){--b-good:#6fd3a0;--b-good-soft:#17352a;--b-warn:#f0bf62;--b-warn-soft:#3a2d14}
:where(.b-split){display:grid;grid-template-columns:minmax(300px,380px) minmax(0,1fr);gap:28px;align-items:start;max-width:1180px;margin:0 auto;padding:calc(20px + var(--kami-safe-top,0px)) calc(20px + var(--kami-safe-right,0px)) calc(32px + var(--kami-safe-bottom,0px)) calc(20px + var(--kami-safe-left,0px))}
:where(.b-split,.b-split *){box-sizing:border-box}
:where(.b-split>*){display:flex;flex-direction:column;gap:22px;min-width:0}
:where(.b-split>*>*){flex-shrink:0}
:where(.b-split>:last-child>.k-empty){padding-top:22vh}
:where(.b-top){display:flex;flex-direction:column;gap:14px;min-width:0}
:where(.b-split>:first-child){position:sticky;top:20px;max-height:calc(100vh - 40px);overflow:auto;scrollbar-width:thin}
:where(.b-wide .k-page){max-width:1080px}
:where(.b-round){flex:none;display:grid;place-items:center;width:38px;height:38px;border-radius:50%;font-size:.8125rem;font-weight:600;color:var(--kami-accent);background:var(--kami-accent-soft)}
:where(.b-round[data-large]){width:56px;height:56px;font-size:1.125rem}
:where(.b-round>svg){width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
:where(.b-pill){flex:none;display:inline-block;padding:2px 9px;border-radius:999px;font-size:.8125rem;font-weight:550;white-space:nowrap;color:var(--kami-muted);background:var(--kami-raised)}
:where(.b-pill[data-tone=good]){color:var(--b-good);background:var(--b-good-soft)}
:where(.b-pill[data-tone=warn]){color:var(--b-warn);background:var(--b-warn-soft)}
:where(.b-pill[data-tone=bad]){color:var(--kami-danger);background:var(--kami-danger-soft)}
:where(.b-pill[data-tone=accent]){color:var(--kami-accent);background:var(--kami-accent-soft)}
:where(.b-end){flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:3px;font-variant-numeric:tabular-nums}
:where(.b-end>b){font-weight:550}
:where(.k-row[data-on]){background:var(--kami-accent-soft)}
:where(.b-chips){display:flex;gap:7px;overflow-x:auto;scrollbar-width:none;margin:0 -16px;padding:2px 16px}
:where(.k-sheet .b-chips,.b-split .b-chips,.b-chips[data-wrap]){flex-wrap:wrap;margin:0;padding:0}
:where(.b-chips>button){flex:none;min-height:36px;padding:6px 13px;border:1px solid var(--kami-line);border-radius:999px;font:inherit;font-size:.9375rem;color:var(--kami-ink);background:none;cursor:pointer;transition:background .15s,color .15s}
:where(.b-chips>button[aria-pressed=true]){border-color:transparent;color:var(--kami-button-text);background:var(--kami-button)}
:where(.b-chips>button>small){margin-left:5px;font-size:inherit;opacity:.65}
:where(.b-search){position:relative}
:where(.b-search>input){width:100%;min-height:44px;padding:9px 14px 9px 40px;border:0;border-radius:12px;font:inherit;font-size:max(16px,1rem);color:var(--kami-ink);background:var(--kami-raised)}
:where(.b-search>svg){position:absolute;left:12px;top:12px;width:20px;height:20px;fill:none;stroke:var(--kami-muted);stroke-width:2;stroke-linecap:round}
:where(.b-form){display:flex;flex-direction:column;gap:14px;min-width:0}
:where(.b-two){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:12px;align-items:start}
:where(.b-group){display:flex;flex-direction:column;gap:12px;padding:14px;border-radius:14px;background:var(--kami-surface)}
:where(.b-group>strong){font-size:.9375rem;font-weight:600}
:where(.b-money){display:flex;align-items:center;gap:8px;min-height:46px;padding:0 12px;border:1px solid var(--kami-line);border-radius:11px;background:var(--kami-canvas)}
:where(.b-money:focus-within){outline:2px solid var(--kami-accent);outline-offset:1px}
:where(.b-money>input){flex:1;min-width:0;width:100%;padding:10px 0;border:0;outline:0!important;font:inherit;font-size:max(16px,1rem);font-variant-numeric:tabular-nums;color:inherit;background:none}
:where(.b-money>span){color:var(--kami-muted);font-size:.9375rem}
:where(.b-facts){margin:0;display:grid;grid-template-columns:minmax(96px,34%) minmax(0,1fr);gap:9px 14px}
:where(.b-facts>dt){color:var(--kami-muted);font-size:.9375rem}
:where(.b-facts>dd){margin:0;white-space:pre-line}
:where(.b-link){padding:0;border:0;font:inherit;color:var(--kami-accent);background:none;text-align:left;cursor:pointer}
:where(.b-line){display:flex;align-items:center;justify-content:space-between;gap:12px}
:where(.b-line>h2){margin:0;font-size:1.0625rem;font-weight:600}
:where(.b-head){display:flex;align-items:center;gap:14px;min-width:0}
:where(.b-head h1){margin:0;font-size:1.375rem;line-height:1.25;font-weight:600;letter-spacing:-.01em}
:where(.b-head>div){flex:1;min-width:0}
:where(.b-note){padding:12px 14px;border-radius:13px;background:var(--kami-surface)}
:where(.b-note[data-tone=warn]){color:var(--b-warn);background:var(--b-warn-soft)}
:where(.b-note[data-tone=accent]){background:var(--kami-accent-soft)}
:where(.b-note){display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
:where(.b-note>span){flex:1;min-width:180px}
:where(.b-time){position:relative;margin:0;padding:0;list-style:none}
:where(.b-time>li){position:relative;padding:0 0 18px 24px}
:where(.b-time>li)::before{content:'';position:absolute;left:4px;top:8px;width:8px;height:8px;border-radius:50%;background:var(--kami-accent)}
:where(.b-time>li:not(:last-child))::after{content:'';position:absolute;left:7px;top:20px;bottom:-4px;width:2px;background:var(--kami-line)}
:where(.b-time p){margin:0;white-space:pre-line}
:where(.b-pick){display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:46px;padding:10px 12px;border:1px solid var(--kami-line);border-radius:11px;font:inherit;color:var(--kami-ink);background:var(--kami-canvas);text-align:left;cursor:pointer}
:where(.b-pick>span[data-empty]){color:var(--kami-muted)}
:where(.b-field){display:flex;flex-direction:column;gap:6px;min-width:0}
:where(.b-field>span:first-child){font-size:.875rem;font-weight:550}
:where(.b-small){min-height:36px;padding:6px 13px;font-size:.9375rem}
:where(.b-plain){min-height:36px;padding:6px 4px;border:0;font:inherit;font-size:.9375rem;font-weight:550;color:var(--kami-accent);background:none;cursor:pointer}
:where(.b-search,.b-chips,.b-split,.b-field) :where(button,input):focus-visible,:where(.b-link,.b-plain,.b-pick):focus-visible{outline:2px solid var(--kami-accent);outline-offset:2px}
`
if (typeof document !== 'undefined' && !document.getElementById('kami-company')) {
  const style = document.createElement('style')
  style.id = 'kami-company'
  style.textContent = css
  // After the shared controls and before the app's own styles.
  const controls = document.getElementById('kami-ui')
  if (controls) controls.after(style)
  else document.head.prepend(style)
}
