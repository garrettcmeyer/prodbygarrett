/**
 * Whether an address is this computer's own name. The edit page and its
 * routes answer to nothing else, so a phone or another machine on the same
 * network is not offered them.
 */
export function isLocalHost(host: string | null | undefined): boolean {
  const name = (host ?? '').toLowerCase().replace(/:\d+$/, '');
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name.endsWith('.localhost');
}
