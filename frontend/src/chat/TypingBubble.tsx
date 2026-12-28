/** Shows that Kami is writing: three dots, or an emoji for what it is thinking about. Screen
 *  readers hear only the label, so a new emoji is not read out. */
export function TypingBubble({ label, emoji }: { label: string; emoji?: string }) {
  return <span className="typing-bubble">
    <span className="sr-only">{label}</span>
    {emoji && <span className="typing-emoji" aria-hidden="true"><span key={emoji}>{emoji}</span></span>}
    <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>
  </span>
}
