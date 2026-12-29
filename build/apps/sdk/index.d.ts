import type { CSSProperties, ReactNode } from 'react'
export type AssetReference = {assetId: string}
export type Upload = {id:string;name:string;mime:string;bytes:number;status:'processing'|'ready'|'failed';error?:string;hasThumbnail:boolean;hasPlayback:boolean}
export type RecordValue = Record<string, unknown>
export type AppRecord<T extends RecordValue = RecordValue> = {collection:string;id:string;value:T;deleted:boolean;position:number;updatedAt:string}
export type RecordOptions = {where?:Record<string,unknown>;orderBy?:string;limit?:number;offset?:number}
export type RecordStatus = {pending:number;error?:string;approval?:unknown}
export interface Collection<T extends RecordValue = RecordValue> {
 put(value:Partial<T>, id?:string):Promise<AppRecord<T>>
 patch(id:string,value:Partial<T>):Promise<AppRecord<T>>
 get(id:string):Promise<AppRecord<T>>
 list(options?:RecordOptions):Promise<AppRecord<T>[]>
 delete(id:string):Promise<AppRecord<T>>
 watch(options:RecordOptions,listener:(rows:AppRecord<T>[])=>void,onError?:(error:Error)=>void):()=>void
}
export type RecordChange = {changeId?:string;collection:string} & ({operation:'put';id?:string;value:RecordValue}|{operation:'patch';id:string;value:RecordValue}|{operation:'delete';id:string})
export interface Records {
 write(changes:RecordChange[]):Promise<AppRecord[]>
 collection<T extends RecordValue = RecordValue>(name:string):Collection<T>
 collections():Promise<string[]>
 status():Promise<RecordStatus>
 watchStatus(listener:(status:RecordStatus)=>void,onError?:(error:Error)=>void):()=>void
}
/** Records that are not the app's own. The Host answers each time; the last answers stay for offline use. */
export type ForeignCollection<T extends RecordValue = RecordValue> = Omit<Collection<T>,'delete'>
export type ForeignChange = {changeId?:string;collection:string;id?:string;value:RecordValue;operation:'put'|'patch'}
/** Data of another app, under the name that the link has. Error codes: app_not_linked, app_link_off, app_link_not_shared, app_link_read_only, linked_app_gone. */
export interface LinkedApp {
 collection<T extends RecordValue = RecordValue>(name:string):ForeignCollection<T>
 write(changes:ForeignChange[]):Promise<AppRecord[]>
 /** Asks the owner for the link, with the other app's title. Call it when the owner taps something, not when the app starts. */
 connect(options:{app:string;collections:string[];write?:boolean}):Promise<{link:unknown}|{pending:true;approval:unknown}>
}
/** An amount is whole cents with a currency: {amount: 1250, currency: 'EUR'} is 12.50. */
export type Amount = {amount:number;currency:string}
/** A file kept in a shared database. AppFile, AppImage and `app.assets` take it like an upload. */
export type SharedFile = {file:string;name:string;mime?:string;bytes?:number}
/** where: a value, or {eq,ne,gt,gte,lt,lte,in,has,set}. `has` looks into a list, `set` asks whether there is anything. */
export type SharedOptions = RecordOptions & {q?:string}
export type SharedPage<T extends RecordValue = RecordValue> = {records:AppRecord<T>[];total:number}
export type SharedField = {name:string;title?:string;about?:string;kind:'text'|'number'|'amount'|'date'|'time'|'yesno'|'choice'|'link'|'file'|'group';many?:boolean;choices?:{id:string;title?:string}[];to?:string;fields?:SharedField[];needed?:boolean;search?:boolean;sort?:boolean;hidden?:boolean;place?:'list'|'form'|'more';own?:boolean}
export type SharedDefinition = {collection:string;title?:string;about?:string;fields:SharedField[];commands?:string[];locked?:string;open?:string[]}
export interface SharedCollection<T extends RecordValue = RecordValue> extends Collection<T> {
 list(options?:SharedOptions):Promise<AppRecord<T>[]>
 /** Also says how many there are in all. */
 page(options?:SharedOptions):Promise<SharedPage<T>>
 watchPage(options:SharedOptions,listener:(page:SharedPage<T>)=>void,onError?:(error:Error)=>void):()=>void
 /** Finds the beginnings of all words, in the fields that are searched. */
 search(text:string,options?:SharedOptions):Promise<AppRecord<T>[]>
 /** Adds up an amount or a number on the Host. Different currencies stay apart. Without a field it only counts. */
 sum(field?:string,options?:SharedOptions&{by?:string|string[]}):Promise<{by?:Record<string,unknown>;currency?:string;sum:number;count:number}[]>
 history(id:string):Promise<{position:number;operation:string;command?:string;value:T;author:{kind:string;name?:string;chat?:string};at:string}[]>
}
/** A database that belongs to the owner and that many apps use. kami.json names what the app needs: "shared":{"company":{"read":["parties"],"write":["touches"],"run":["report"]}}. An error has `code`, and `reason` with `field` when a value does not fit. */
export interface SharedDatabase {
 collection<T extends RecordValue = RecordValue>(name:string):SharedCollection<T>
 write(changes:RecordChange[]):Promise<AppRecord[]>
 definitions():Promise<{collections:SharedDefinition[];commands:{name:string;about:string;input:string}[]}>
 /** Commands do what an ordinary change may not. They need a connection. Give the same `once` when you try again. */
 run<T=unknown>(command:string,input?:unknown,options?:{once?:string}):Promise<T>
 /** Moves an upload of `app.assets.pick` into the database, where it stays without this app. Save the answer in a file field. */
 keep(asset:AssetReference|string):Promise<SharedFile>
 /** Reads again whenever anything in the database changes. */
 watch<T>(read:()=>Promise<T>,listener:(value:T)=>void,onError?:(error:Error)=>void):()=>void
}
export type FetchOptions = RequestInit & {key?:string}
export type FetchPending = {pending:true;approval:unknown}
export type AppEnvironment = {
 dark:boolean
 colors:Record<'canvas'|'surface'|'raised'|'ink'|'muted'|'line'|'accent'|'accentSoft'|'button'|'buttonText'|'danger'|'dangerSoft',string>
 safeArea:{top:number;right:number;bottom:number;left:number}
 textScale:number
 language:string
 reducedMotion:boolean
}
export type AppButton = {id:string;label:string;icon?:'add'|'calendar'|'check'|'edit'|'filter'|'more'|'refresh'|'search'|'settings'|'share';disabled?:boolean;onPress:()=>void}
export type AppQuestion = {title:string;text?:string;confirm?:string;cancel?:string;danger?:boolean}
/** Drawn by Kami around the page. None of it approves anything in Kami. */
export interface AppUI {
 setTitle(title:string):void
 /** At most three. A new list replaces the old one. */
 setButtons(buttons:AppButton[]):void
 /** Call the returned function on the app's first screen. Returning false lets Kami leave the app, and so does no answer within 500 ms. Time in which a question of `ui` is open does not count. */
 onBack(handler:()=>boolean|void|Promise<boolean|void>):()=>void
 message(text:string):void
 alert(question:string|{title:string;text?:string;confirm?:string}):Promise<null>
 confirm(question:string|AppQuestion):Promise<boolean>
 prompt(question:string|(AppQuestion&{value?:string;placeholder?:string})):Promise<string|null>
 sheet(options:{title?:string;text?:string;cancel?:string;items:{id:string;label:string;danger?:boolean}[]}):Promise<string|null>
 /** Only https. Kami shows the address and asks first. */
 open(url:string):Promise<boolean>
 /** From a widget in a chat to the full screen, with the same input. */
 expand():void
 /** While the page has something that is not saved yet, Kami's card around it waits with its own buttons. */
 saving(on:boolean):void
}
export interface AppSDK {
 readonly environment:AppEnvironment
 watchEnvironment(listener:(environment:AppEnvironment)=>void):()=>void
 ui:AppUI
 /** 'chat' in a widget. Also `<html data-kami-place="chat">`. */
 readonly place:'page'|'chat'
 /** What the page was opened with, or null. Read it as something that can be missing or old. */
 readonly input:any
 /** Tells the input now and whenever it changes. */
 watchInput<T=any>(listener:(input:T|null)=>void):()=>void
 /** Says something in the chat as the owner. One message for each tap: without one, or without a chat, it is 'unavailable'. For an App from the market it is only put into the message box: 'filled'. */
 chat:{send(text:string):Promise<'sent'|'filled'|'unavailable'>}
 /** Kami's own tools and those of the connected accounts. `call` gives the tool's text, which is JSON for many tools, and throws if it failed. */
 tools:{list():Promise<{name:string;description:string;parameters:unknown}[]>;call(name:string,args?:Record<string,unknown>):Promise<string>}
 /** Uncaught errors are reported by themselves. */
 reportError(error:unknown,options?:{detail?:string}):void
 fetch(input:string|URL|Request,options?:FetchOptions):Promise<Response|FetchPending>
 ask<T=unknown>(prompt:string,schema:Record<string,unknown>):Promise<T>
 /** The live line under the app's icon in Kami, at most 40 characters. An empty text removes it. */
 tile:{set(text:string):Promise<void>}
 records: Records
 db: Records
 linked(name:string):LinkedApp
 shared(name:string):SharedDatabase
 newId():string
 subscribe(listener:(state:{sequence:string;dataUpdatedAt:string})=>void):()=>void
 assets:{pick(options?:{kind?:'image'|'video'|'file'}):Promise<AssetReference|null>;url(ref:AssetReference|SharedFile|string,variant?:'original'|'thumbnail'|'playback'):string;get(ref:AssetReference|SharedFile|string):Promise<Upload>;retry(ref:AssetReference|SharedFile|string):Promise<Upload>;open(ref:AssetReference|SharedFile|string):Promise<void>;download(ref:AssetReference|SharedFile|string):Promise<void>}
}
export const app:AppSDK
export function AppImage(props:{asset:AssetReference|SharedFile|string;alt?:string;style?:CSSProperties;[key:string]:unknown}):ReactNode
export function AppVideo(props:{asset:AssetReference|SharedFile|string;style?:CSSProperties;[key:string]:unknown}):ReactNode
export function AppFile(props:{asset:AssetReference|SharedFile|string;children?:ReactNode;[key:string]:unknown}):ReactNode
