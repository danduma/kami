package apps

import _ "embed"

//go:embed media_runtime.js
var mediaRuntime string

// The client tells the page about data saved elsewhere, so nothing here polls.
const bridgeJS = `(()=>{
const pending=new Map(),watching=new Set();
const recordWatchers=new Set(),sourceWatchers=new Map();
const newId=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=[...b].map(v=>v.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)};
const receive=e=>{const m=e.data;if(window.parent!==window&&e.source!==window.parent)return;if(!m)return;if(m.channel==='kami-app-records-changed'){for(const tell of [...recordWatchers])tell();return}if(m.channel==='kami-app-source-changed'){for(const [tell,source] of [...sourceWatchers])if(!m.source||m.source===source)tell();return}if(m.channel==='kami-app-changed'){for(const tell of [...watching])try{tell(m.value)}catch(error){setTimeout(()=>{throw error})}return}if(m.channel!=='kami-app-result')return;const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Object.assign(new Error(m.error),{code:m.code,reason:m.reason,field:m.field})):p.resolve(m.value)};
window.addEventListener('message',receive);
window.kamiReceive=m=>receive({data:m,source:window.parent});
function call(method,args,timeout=20000){return new Promise((resolve,reject)=>{
 const id=newId();let retry;const timer=setTimeout(()=>{pending.delete(id);clearTimeout(retry);reject(new Error('App request timed out'))},timeout);
 pending.set(id,{resolve,reject,timer});const m={channel:'kami-app',id,method,args};
 const send=()=>{if(!pending.has(id))return;if(window.ReactNativeWebView){if(window.ReactNativeWebView.postMessage(JSON.stringify(m))===false)retry=setTimeout(send,100)}else window.parent.postMessage(m,'*')};send();
})}
function watch(read,listener,onError,source){
 let live=true,running=false,again=false;
 const tell=async()=>{if(!live)return;if(running){again=true;return}running=true;do{again=false;try{const value=await read();if(live)listener(value)}catch(error){if(live){if(onError)onError(error);else setTimeout(()=>{throw error})}}}while(live&&again);running=false};
 source?sourceWatchers.set(tell,source):recordWatchers.add(tell);tell();return()=>{live=false;recordWatchers.delete(tell);sourceWatchers.delete(tell)};
}
let queued=[];
function mutation(change){
 change=JSON.parse(JSON.stringify(change));
 return new Promise((resolve,reject)=>{
  let previous=queued.findLast(item=>item.change.collection===change.collection&&item.change.id===change.id);
  if(previous&&previous.change.operation!=='delete'&&change.operation!=='delete'){
   previous.change.value={...previous.change.value,...change.value};previous.waiting.push({resolve,reject});
  }else queued.push({change,waiting:[{resolve,reject}]});
  if(queued.length===1&&queued[0].waiting.length===1)Promise.resolve().then(flush);
 });
}
function flush(){
 const batch=queued;queued=[];
 for(let start=0;start<batch.length;start+=100){
  const items=batch.slice(start,start+100);
  call('records.mutate',{changes:items.map(item=>item.change)}).then(rows=>items.forEach((item,n)=>item.waiting.forEach(p=>p.resolve(rows[n]))),error=>items.forEach(item=>item.waiting.forEach(p=>p.reject(error))));
 }
}
const collection=name=>({
 put:(value,id=newId())=>mutation({changeId:newId(),operation:'put',collection:name,id,value}),
 patch:(id,value)=>mutation({changeId:newId(),operation:'patch',collection:name,id,value}),
 delete:id=>mutation({changeId:newId(),operation:'delete',collection:name,id}),
 get:id=>call('records.get',{collection:name,id}),
 list:(options={})=>call('records.list',{collection:name,options}),
 watch:(options,listener,onError)=>watch(()=>call('records.list',{collection:name,options}),listener,onError)
});
const records={collection,write:(changes)=>call('records.mutate',{changes:changes.map(change=>({...change,changeId:change.changeId||newId(),...(change.operation==='put'?{id:change.id||newId()}:{})}))}),collections:()=>call('records.collections',{}),status:()=>call('records.status',{}),watchStatus:(listener,onError)=>watch(()=>call('records.status',{}),listener,onError)};
// Data that is not the app's own: of another app, or of a shared database.
const elsewhere=(kind,name)=>{
 const source=[kind,name],key=kind+'/'+name;
 const read=(path,options)=>call('source.read',{source,path,options});
 const save=async changes=>(await call('source.write',{source,changes:JSON.parse(JSON.stringify(changes)).map(change=>({changeId:newId(),...change,id:change.id||newId()}))})).results.map(result=>result.record);
 const collection=name=>{
  const list=async(options={})=>(await read(['records',name],options)).records;
  return {
   list,get:id=>read(['records',name,id]),
   put:async(value,id)=>(await save([{operation:'put',collection:name,id,value}]))[0],
   patch:async(id,value)=>(await save([{operation:'patch',collection:name,id,value}]))[0],
   watch:(options,listener,onError)=>watch(()=>list(options),listener,onError,key)
  };
 };
 return {source,read,save,collection,send:(path,body)=>call('source.send',{source,path,body},120000)};
};
const linked=name=>{const {collection,save,send}=elsewhere('linked',name);return {collection,write:save,connect:options=>send(['connect'],options)}};
const shared=name=>{
 const {collection,read,save,send}=elsewhere('shared',name),key='shared/'+name;
 return {
  collection:name=>{
   const base=collection(name),page=options=>read(['records',name],options);
   return {...base,page,
    watchPage:(options,listener,onError)=>watch(()=>page(options),listener,onError,key),
    search:async(q,options={})=>(await page({limit:50,...options,q})).records,
    delete:async id=>(await save([{operation:'delete',collection:name,id}]))[0],
    history:async id=>(await read(['history',name,id])).history,
    sum:async(field,{by,...options}={})=>(await read(['sum',name],{...options,field,by:by&&[].concat(by).join(',')})).groups,
   };
  },
  write:save,
  definitions:()=>read(['definitions']),
  run:async(command,input={},{once=newId()}={})=>(await send(['commands',command],{once,input})).output,
  keep:asset=>send(['keep'],{assetId:asset.assetId||asset}),
  watch:(read,listener,onError)=>watch(read,listener,onError,key)
 };
};
window.kami={
 linked,shared,
 __call:call,
 newId,
 records,db:records,
 subscribe:listener=>{let live=true,told=false;const tell=state=>{told=true;listener(state)};watching.add(tell);call('state.read',{}).then(state=>{if(live&&!told)tell(state)},()=>{});return()=>{live=false;watching.delete(tell)}}
};
})();`
