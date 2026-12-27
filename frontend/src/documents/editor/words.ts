/** Its words, already in the owner's language, because the phone shows it in a page of its own. */
export const editorWords = ['Undo', 'Redo', 'Heading', 'Bold', 'Italic', 'Bulleted list', 'Numbered list', 'Checklist', 'Quote', 'Link', 'Address', 'Open link', 'Remove link', 'Done', 'Write something…', 'Formatting'] as const
export type EditorWords = Record<typeof editorWords[number], string>
