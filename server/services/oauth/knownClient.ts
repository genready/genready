/** The name that an event keeps, and how to find it in the name of a client. */
const KNOWN_CLIENTS: [name: string, form: RegExp][] = [
  ['claude_code', /claude[ _-]code/i],
  ['claude', /claude/i],
  ['chatgpt', /chatgpt/i],
  ['cursor', /cursor/i],
];

/** The name comes from the document of the client, so the event keeps only a name we know. */
export function knownClient(clientName: string | null | undefined): string {
  return KNOWN_CLIENTS.find(([, form]) => form.test(clientName ?? ''))?.[0] ?? 'other';
}
