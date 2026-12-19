/** Escapes text that users typed before it is placed inside an HTML email. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Escaped text with line breaks kept, for multi-line messages in emails. */
export const escapeMultiline = (s: string) => escapeHtml(s).replace(/\r?\n/g, '<br />')
