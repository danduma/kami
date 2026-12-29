import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactElement, ReactNode } from 'react'
type Box = HTMLAttributes<HTMLElement>
type Labelled = {label:ReactNode;note?:ReactNode;error?:ReactNode}
export function Page(props:Omit<Box,'title'>&{title?:ReactNode}):ReactElement
export function Section(props:Omit<Box,'title'>&{title?:ReactNode}):ReactElement
/** Rows glide when one comes, goes or moves. Give each a key of its own. */
export function List(props:Box):ReactElement
export function Row(props:{title:ReactNode;note?:ReactNode;before?:ReactNode;after?:ReactNode;onPress?:()=>void;disabled?:boolean;className?:string;'aria-label'?:string}):ReactElement
export function Button(props:ButtonHTMLAttributes<HTMLButtonElement>&{kind?:'main'|'danger';onPress?:()=>void}):ReactElement
export function Buttons(props:Box):ReactElement
export function Field(props:Omit<InputHTMLAttributes<HTMLInputElement>,'onChange'>&Labelled&{multiline?:boolean;onChange?:(value:string)=>void}):ReactElement
export function Select(props:Partial<Labelled>&{options:(string|{value:string;label:string})[];value?:string;onChange?:(value:string)=>void;placeholder?:string;disabled?:boolean;className?:string;'aria-label'?:string}):ReactElement
export function Toggle(props:{label:ReactNode;note?:ReactNode;checked:boolean;disabled?:boolean;onChange?:(checked:boolean)=>void}):ReactElement
/** A round box to tick off. For the `before` of a Row without onPress. */
export function Tick(props:{label:string;checked:boolean;disabled?:boolean;onChange?:(checked:boolean)=>void}):ReactElement
/** A number that counts to its new value. */
export function Count(props:{value:number;format?:(value:number)=>string}):ReactElement
export function Tabs(props:{label:string;tabs:{id:string;label:ReactNode}[];value:string;onChange:(id:string)=>void}):ReactElement
export function Sheet(props:{open:boolean;title:ReactNode;closeLabel?:string;onClose:()=>void;children?:ReactNode}):ReactElement
export function Stats(props:Box):ReactElement
/** A `value` that is a number counts when it changes; `format` writes it. */
export function Stat(props:{label:ReactNode;value:ReactNode;note?:ReactNode;format?:(value:number)=>string}):ReactElement
export function Empty(props:{title:ReactNode;children?:ReactNode;action?:ReactNode}):ReactElement
export function Loading(props:{children:ReactNode}):ReactElement
export function Problem(props:{children:ReactNode;action?:ReactNode}):ReactElement
/** One series from zero. A visually hidden table carries the same numbers. */
export function BarChart(props:{label:string;data:{label:string;value:number}[];format?:(value:number)=>string}):ReactElement
/** One to four series over the same labels. A value that is not a number leaves a gap. */
export function LineChart(props:{label:string;labels:string[];series:{name?:string;values:number[]}[];format?:(value:number)=>string}):ReactElement
