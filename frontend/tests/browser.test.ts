import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BrowserEvents, SessionBrowserState, isBrowserActivity, browsing } from '../src/browser/store.ts'
import { groupDisplaySections, groupAssistantReplies, textMessage, type Message } from '../src/chat/transcript.ts'
const packet = (message: unknown) => ({plugin:'agent-browser',instanceId:'browser',channel:'browser',message})
const event = (event: unknown, agentSessionId='a') => packet({type:'session.event',agentSessionId,browserSession:'default',event})
const added = (agentSessionId='a') => packet({type:'session.added',agentSessionId,browserSession:'default'})
const state = (id='a') => new SessionBrowserState(id, async () => null)

test('each chat only receives its own browser; metadata and frames never create activity', () => {
 const a=state(), b=state('b'), seen: unknown[]=[]
 const events=new BrowserEvents(async()=>null)
 events.subscribe(input=>a.receive(input));events.subscribe(input=>b.receive(input))
 a.onOperation(activity=>seen.push(activity))
 events.receive(event({type:'frame',data:'aGVsbG8='}))
 assert.equal(a.get('browser/default'),undefined)
 events.receive(added()); events.receive(added('b'))
 const original=a.get('browser/default');events.receive(added());assert.equal(a.get('browser/default'),original)
 events.receive(event({type:'status',connected:true}));events.receive(event({type:'frame',data:'aGVsbG8='}))
 assert.equal(seen.length,0);assert.ok(a.get('browser/default')?.frame);assert.equal(b.get('browser/default')?.frame,undefined)
 for(const action of ['stream_status','session_info','credentials_list','unknown']) events.receive(event({type:'command',action,id:action}))
 assert.equal(seen.length,0)
 events.receive(event({type:'command',id:'one',action:'navigate',timestamp:1}))
 events.receive(event({type:'result',id:'one',action:'navigate',timestamp:2}))
 assert.equal(seen.length,2);assert.equal(a.get('browser/default')?.latestOperation?.endedAt,2)
 assert.equal(b.get('browser/default')?.latestOperation,undefined)
})
test('real command/result create records without added or initial sessions, keeping only the latest operation',()=>{
 const a=state(), seen: unknown[]=[];a.onOperation(x=>seen.push(x))
 a.receive(event({type:'result',id:'first',action:'snapshot',timestamp:1}))
 assert.equal(a.get('browser/default')?.latestOperation?.id,'first')
 a.receive(event({type:'command',id:'second',action:'click',timestamp:2}))
 a.receive(event({type:'result',id:'first',action:'snapshot',timestamp:3}))
 assert.equal(a.get('browser/default')?.latestOperation?.id,'second');assert.equal(a.get('browser/default')?.latestOperation?.endedAt,undefined)
 assert.equal(seen.length,2)
 a.receive(event({type:'result',id:'second',action:'click',timestamp:4}))
 assert.equal(a.get('browser/default')?.latestOperation?.endedAt,4)
 assert.equal('operations' in a.get('browser/default')!,false)
 a.receive(packet({type:'session.removed',agentSessionId:'a',browserSession:'default'}));assert.equal(a.get('browser/default'),undefined)
})
test('tab selection uses the owning chat and browser, and disposal removes local state',async()=>{
 const sent:unknown[]=[];const a=new SessionBrowserState('a',async input=>{sent.push(input)})
 a.receive(added());a.receive(event({type:'tabs',tabs:[{tabId:'t1',title:'First',url:'https://example.com',active:true},{tabId:'t2',title:'Other',url:'https://example.org',active:false}]}))
 await a.selectTab('browser/default','t2')
 assert.deepEqual(sent,[{instanceId:'browser',channel:'browser',message:{action:'select-tab',agentSessionId:'a',browserSession:'default',tabId:'t2'}}])
 a.receive(packet({type:'stream.closed'}));assert.equal(a.get('browser/default'),undefined)
})
test('inline browser boundaries keep one Assistant reply and preserve later content order',()=>{
 const first:Message={...textMessage('first','Before'),role:'assistant',turn:1}
 const later:Message={...textMessage('later','After'),role:'assistant',turn:1}
 const barrier=first.blocks[0].id
 const replies=groupAssistantReplies([first,later])
 assert.equal(replies.length,1)
 const sections=groupDisplaySections(replies[0].blocks,{},new Set([barrier]))
 assert.equal(sections.length,2);assert.equal(sections[0].after,barrier)
 assert.equal(sections[1].blocks[0].id,later.blocks[0].id)
 assert.equal(groupDisplaySections(replies[0].blocks,{}).length,1)
})
test('activity is classified from structured events',()=>{
 assert.ok(isBrowserActivity({type:'command',id:'x',action:'launch'}))
 assert.equal(isBrowserActivity({type:'frame',id:'x',action:'navigate'}),false)
 assert.equal(isBrowserActivity({type:'command',id:'x',action:'shellexecute',command:'agent-browser open example.com'}),false)
})

test('switching tabs or navigating clears the old page image until a new frame arrives',()=>{
 const a=state();a.receive(added());
 const tabs=(active:string)=>event({type:'tabs',tabs:[{tabId:'t1',title:'First',url:'https://example.com',active:active==='t1'},{tabId:'t2',title:'Second',url:'https://example.org',active:active==='t2'}]})
 a.receive(tabs('t1'));a.receive(event({type:'frame',data:'aGVsbG8='}));assert.ok(a.get('browser/default')?.frame)
 a.receive(tabs('t2'));assert.equal(a.get('browser/default')?.frame,undefined)
 a.receive(event({type:'frame',data:'aGVsbG8='}));a.receive(event({type:'url',url:'https://example.org/next'}));assert.equal(a.get('browser/default')?.frame,undefined)
})

test('says what the Agent does with the names on the page, and never what it types',()=>{
 const a=state();let id=0
 const does=(action:string,params:object={})=>{a.receive(event({type:'command',id:String(++id),action,params:{action,...params},timestamp:id*10}));return a.get('browser/default')!.latestOperation!.sentence}
 const done=(action:string,data:object)=>a.receive(event({type:'result',id:String(id),action,data,timestamp:id*10+5}))
 assert.deepEqual(does('navigate',{url:'https://www.example.com/rooms/1?token=abc'}),{text:'Opening {name}',name:'example.com'})
 done('navigate',{url:'https://www.example.com/rooms/1'});assert.equal(a.get('browser/default')!.latestOperation!.sentence.name,'example.com')
 assert.deepEqual(does('snapshot',{interactive:true}),{text:'Reading the page'})
 done('snapshot',{refs:{e1:{name:'Learn  more',role:'link'},e2:{name:'Password',role:'textbox'},e3:{name:'',role:'button'}}})
 assert.deepEqual(does('click',{selector:'@e1'}),{text:'Pressing “{name}”',name:'Learn more'})
 assert.deepEqual(does('click',{selector:'@e3'}),{text:'Using the page'})
 assert.deepEqual(does('click',{selector:'#buy'}),{text:'Using the page'})
 assert.deepEqual(does('fill',{selector:'@e2',value:'hunter2'}),{text:'Typing in “{name}”',name:'Password'})
 for(const [action,params] of [['type',{selector:'input',text:'hunter2'}],['keyboard',{subaction:'type',text:'hunter2'}],['press',{key:'h'}],['getbylabel',{label:'Password',subaction:'fill',value:'hunter2'}],['find',{subaction:'fill',value:'hunter2'}]] as const)
  assert.ok(!JSON.stringify(does(action,params)).includes('hunter2'),action)
 assert.deepEqual(does('getbytext',{text:'Sign in',subaction:'click'}),{text:'Pressing “{name}”',name:'Sign in'})
 assert.deepEqual(does('snapshot'),{text:'Reading the page'});done('snapshot',{refs:{},removedRefs:['e1']})
 assert.deepEqual(does('click',{selector:'@e1'}),{text:'Using the page'})
 assert.deepEqual(does('scroll'),{text:'Scrolling'});assert.deepEqual(does('back'),{text:'Going back'})
})
test('every sentence is in the catalogue',async()=>{
 const {default:words}=await import('../src/i18n/en.json',{with:{type:'json'}}) as {default:Record<string,string>}
 const a=state();let id=0
 for(const action of browsing) for(const params of [{},{selector:'@e1'},{name:'Go',subaction:'click'},{url:'https://example.com'}]) {
  a.receive(event({type:'command',id:String(++id),action,params,timestamp:id}))
  assert.ok(words[a.get('browser/default')!.latestOperation!.sentence.text],action)
 }
})
