/** Kami's surroundings, as the page sees them. Clients supply it before author scripts and update it live. */
export type AppColors = {
  canvas: string; surface: string; raised: string; ink: string; muted: string; line: string
  accent: string; accentSoft: string; button: string; buttonText: string; danger: string; dangerSoft: string
}
export type AppEnvironment = {
  dark: boolean
  colors: AppColors
  safeArea: { top: number; right: number; bottom: number; left: number }
  /** What the page has to enlarge itself. 1 where the browser or web view already follows the system's text size. */
  textScale: number
  language: string
  reducedMotion: boolean
}

/** Where the page is shown and what it was given there. */
export type AppStart = {
  place: 'page' | 'chat'; input?: unknown
  /** A widget that has just come into the chat, and not one that is started again in an old message. */
  fresh?: boolean
}

const value = (raw: unknown) => JSON.stringify(raw).replace(/</g, '\\u003c')
export const environmentScript = (environment: AppEnvironment, start: AppStart = { place: 'page' }) =>
  'window.__kamiEnvironment=' + value(environment) + ';window.__kamiStart=' + value(start) + ';\n'

/** Runs after the records runtime and before author scripts. */
export const shellSDKScript = String.raw`(()=>{
const kami=window.kami;
if(!kami||kami.ui||!window.document)return;
let environment=window.__kamiEnvironment||{dark:false,colors:{},safeArea:{top:0,right:0,bottom:0,left:0},textScale:1,language:'en',reducedMotion:false};
const start=window.__kamiStart||{},inChat=start.place==='chat';
let input=start.input??null;
const changed=new Set(),given=new Set(),call=kami.__call;
const tell=(method,args)=>{call(method,args).catch(()=>{})};
// A question waits for its owner, not for the usual request deadline.
const ask=(method,args)=>call(method,args,2000000000);
const sheet=document.createElement('style');
// The app's own address. A preview may have none.
const home=()=>{try{return new URL('.',document.baseURI).href}catch{return location.href}};
function apply(){
 const root=document.documentElement,e=environment;
 if(!root)return false;
 const values=Object.entries(e.colors).map(([name,value])=>'--kami-'+name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+':'+value);
 for(const side of ['top','right','bottom','left'])values.push('--kami-safe-'+side+':'+(e.safeArea[side]||0)+'px');
 values.push('--kami-scheme:'+(e.dark?'dark':'light'),'--kami-text-scale:'+e.textScale);
 // It comes before the app's own styles, and :where() has no weight, so an app can change any of it.
 sheet.textContent=':root{'+values.join(';')+'}'
  +':where(html){-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;text-size-adjust:100%;overscroll-behavior:'+(inChat?'auto':'none')+';touch-action:manipulation'+(e.textScale===1?'':';font-size:'+e.textScale*100+'%')+'}'
  // In a chat a page is as tall as what is in it, with the margins of the first and last element, and the chat scrolls it.
  +(inChat?':where(html){overflow:hidden}:where(html,body){height:auto;min-height:0}:where(body){margin:0;display:flow-root}':'')
  +'@media (pointer:coarse){:where(input,select,textarea){font-size:max(16px,1em)}}';
 root.dataset.kamiTheme=e.dark?'dark':'light';
 root.dataset.kamiPlace=inChat?'chat':'page';
 // Read by the shared controls. A picture of an app, and one for an owner who wants no motion, has none.
 const calm=e.reducedMotion||root.hasAttribute('inert');
 if(calm)root.dataset.kamiStill='';else delete root.dataset.kamiStill;
 if((inChat?start.fresh:true)&&!calm)root.dataset.kamiOpens='';else delete root.dataset.kamiOpens;
 if(!sheet.isConnected)(document.head||root).append(sheet);
 return true;
}
// On Android this runs before the page has any element.
if(!apply()){const wait=new MutationObserver(()=>{if(apply())wait.disconnect()});wait.observe(document,{childList:true})}
let press=new Map();
const backs=[];
async function back(id){
 let handled=false;
 const handler=backs[backs.length-1];
 if(handler)try{handled=await handler()!==false}catch(error){handled=true;report(error)}
 tell('ui.backed',{id,handled});
}
function handle(m){
 if(!m)return false;
 if(m.channel==='kami-app-environment'){environment=m.value;apply();for(const listener of [...changed])try{listener(environment)}catch(error){report(error)}return true}
 if(m.channel==='kami-app-input'){
  const next=m.value??null;
  // It is told again when a page has started, so that none is missed.
  if(JSON.stringify(next)===JSON.stringify(input))return true;
  input=next;for(const listener of [...given])try{listener(input)}catch(error){report(error)}
  return true;
 }
 if(m.channel!=='kami-app-ui')return false;
 if(m.event==='button')try{press.get(m.id)?.()}catch(error){report(error)}
 if(m.event==='back')back(m.id);
 return true;
}
window.addEventListener('message',e=>{if(window.parent===window||e.source===window.parent)handle(e.data)});
const receive=window.kamiReceive;
window.kamiReceive=m=>{if(!handle(m))receive(m)};
Object.defineProperty(kami,'environment',{get:()=>environment});
kami.watchEnvironment=listener=>{changed.add(listener);listener(environment);return()=>{changed.delete(listener)}};
kami.place=inChat?'chat':'page';
Object.defineProperty(kami,'input',{get:()=>input});
kami.watchInput=listener=>{given.add(listener);listener(input);return()=>{given.delete(listener)}};
// One message for each tap or key of the owner. A page that sent when it starts would send again whenever the chat is opened.
let touched=false;
for(const type of ['pointerup','keydown','click'])window.addEventListener(type,e=>{
 // The click after a pointer is the same tap. One without comes from a key or a screen reader.
 if(e.isTrusted&&!(type==='click'&&e.detail))touched=true;
},true);
kami.chat={send:async text=>{
 if(!touched)return 'unavailable';
 touched=false;
 return call('chat.send',{text:String(text)});
}};
kami.ui={
 expand:()=>tell('ui.expand',{}),
 saving:on=>tell('ui.saving',{on:on===true}),
 setTitle:title=>tell('ui.title',{title:String(title)}),
 setButtons:buttons=>{press=new Map(buttons.map(button=>[String(button.id),button.onPress]));tell('ui.buttons',{buttons:buttons.map(({id,label,icon,disabled})=>({id:String(id),label,icon,disabled}))})},
 onBack:handler=>{backs.push(handler);tell('ui.back',{on:true});return()=>{const at=backs.lastIndexOf(handler);if(at>=0)backs.splice(at,1);tell('ui.back',{on:backs.length>0})}},
 message:text=>tell('ui.message',{text:String(text)}),
 alert:options=>ask('ui.alert',typeof options==='string'?{title:options}:options),
 confirm:options=>ask('ui.confirm',typeof options==='string'?{title:options}:options),
 prompt:options=>ask('ui.prompt',typeof options==='string'?{title:options}:options),
 sheet:options=>ask('ui.sheet',options),
 open:url=>ask('ui.open',{url:String(url)})
};
// The frame cannot open windows, so an ordinary link outside the app asks Kami.
window.addEventListener('click',e=>{
 if(e.defaultPrevented||e.button||!e.isTrusted)return;
 const link=e.target.closest?.('a[href]');
 if(!link||link.protocol!=='https:'||link.href.startsWith(home()))return;
 e.preventDefault();kami.ui.open(link.href).catch(()=>{});
});
const seen=new Set();
// File addresses hold the page's access key and inline scripts are whole data addresses. Neither belongs in a report.
const clean=text=>String(text).replace(/data:text\/javascript\S*?(?=:\d+:\d+)/g,'page').split(home()).join('');
function report(error,options){
 const message=clean(error?.message?(error.name||'Error')+': '+error.message:error).slice(0,500);
 if(!message||seen.has(message)||seen.size>=20)return;
 seen.add(message);
 tell('error',{message,detail:clean([options?.detail,error?.stack].filter(Boolean).join('\n')).slice(0,4000)});
}
kami.reportError=report;
window.addEventListener('error',e=>{
 if(e.target!==window){if(/^(SCRIPT|LINK)$/.test(e.target?.tagName))report('Could not load '+(e.target.src||e.target.href));return}
 if(!/^ResizeObserver loop/.test(e.message))report(e.error||e.message,{detail:e.filename?e.filename+':'+e.lineno+':'+e.colno:''});
},true);
window.addEventListener('unhandledrejection',e=>{if(e.reason?.name!=='AbortError')report(e.reason)});
if(inChat){
 let height;
 const measure=()=>{
  const body=document.body;
  if(!body||!window.innerHeight)return;
  const style=getComputedStyle(body),content=body.scrollHeight;
  // A page that is as tall as its frame, whatever that is, would grow by its margins for ever.
  const next=content===window.innerHeight?content:Math.ceil(content+parseFloat(style.marginTop)+parseFloat(style.marginBottom));
  if(next!==height)tell('ui.size',{height:height=next});
 };
 const watch=()=>{
  // It tells once a frame, after the page was laid out, also when something was taken away.
  const sizes=new ResizeObserver(measure),seen=new WeakSet();
  const follow=()=>{for(const node of [document.body,...document.body.querySelectorAll('*')])if(!seen.has(node)){seen.add(node);sizes.observe(node)}};
  new MutationObserver(follow).observe(document.body,{childList:true,subtree:true});
  follow();
 };
 if(document.body)watch();else document.addEventListener('DOMContentLoaded',watch);
 // Kami keeps the field that is being used above the keyboard, and the page as it is until then.
 const field=()=>{
  const at=document.activeElement;
  if(!at?.matches('input,textarea,select,[contenteditable]'))return tell('ui.focus',{});
  const box=at.getBoundingClientRect();tell('ui.focus',{top:box.top,bottom:box.bottom});
 };
 for(const type of ['focusin','focusout'])window.addEventListener(type,()=>setTimeout(field,0));
 window.addEventListener('keydown',e=>{if(e.key==='Escape')setTimeout(()=>{if(!e.defaultPrevented)tell('ui.leave',{})},0)});
}
const ready=()=>setTimeout(()=>tell('ui.ready',{}),0);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();
})();`
