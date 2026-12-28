import type { Node } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'

const key = new PluginKey<DecorationSet>('kami-changes')
/** Shows which parts of the document somebody else has just changed. */
export const changesPlugin = $prose(() => new Plugin<DecorationSet>({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply: (transaction, marks) => transaction.getMeta(key) as DecorationSet | undefined ?? marks.map(transaction.mapping, transaction.doc),
  },
  props: { decorations: state => key.getState(state) },
}))

/** A block as the owner sees it. How it was written in the file does not count. */
function look(node: Node): string {
  if (node.isText) return node.marks.map(mark => mark.type.name).join() + ':' + node.text
  const inside: string[] = []
  node.forEach(child => { inside.push(look(child)) })
  return node.type.name + (node.attrs.level ?? '') + (node.attrs.checked ?? '') + '(' + inside.join('|') + ')'
}
export type Block = { look: string; from: number; to: number }
/** The smallest blocks that are worth marking: items of a list by themselves, all else as a whole. */
export function blocksOf(doc: Node): Block[] {
  const blocks: Block[] = []
  doc.descendants((node, at) => {
    if (/list$/.test(node.type.name)) return true
    blocks.push({ look: look(node), from: at, to: at + node.nodeSize })
    return false
  })
  return blocks
}
/** The blocks of `next` that are not in `before`, in the same order. */
export function changedBlocks(before: Pick<Block, 'look'>[], next: Block[]) {
  // The longest common run of blocks tells moved and equal ones apart. Very long documents only compare what they have.
  if (before.length * next.length > 1_000_000) { const known = new Set(before.map(block => block.look)); return next.filter(block => !known.has(block.look)) }
  const length = Array.from({ length: before.length + 1 }, () => new Uint32Array(next.length + 1))
  for (let i = before.length - 1; i >= 0; i--) for (let j = next.length - 1; j >= 0; j--) length[i][j] = before[i].look === next[j].look ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1])
  const changed: Block[] = []
  for (let i = 0, j = 0; j < next.length;) {
    if (i < before.length && before[i].look === next[j].look) { i++; j++ } else if (i < before.length && length[i + 1][j] >= length[i][j + 1]) i++; else changed.push(next[j++])
  }
  return changed
}
export function markChanges(view: EditorView, blocks: Block[]) {
  view.dispatch(view.state.tr.setMeta(key, DecorationSet.create(view.state.doc, blocks.map(({ from, to }) => Decoration.node(from, to, { class: 'editor-changed' })))).setMeta('addToHistory', false))
  // The first change comes into view, without taking the keyboard.
  const [first] = blocks, node = first && view.nodeDOM(first.from)
  if (node instanceof HTMLElement) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}
