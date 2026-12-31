const KNOWN_CLIENTS = ['claude', 'chatgpt', 'cursor'];

/** The name comes from the document of the client, so the event keeps only a name we know. */
export function knownClient(clientName: string | null | undefined): string {
  const name = clientName?.toLowerCase() ?? '';
  return KNOWN_CLIENTS.find((known) => name.includes(known)) ?? 'other';
}
