/**
 * The host at which this server calls itself, for the address it listens on
 * (HOST, see server/index.ts). By default that is only IPv4, and `localhost`
 * can mean ::1.
 */
export function loopbackHost(): string {
  const ipv4 = ['127.0.0.1', '0.0.0.0'].includes(process.env.HOST || '127.0.0.1');
  return ipv4 ? '127.0.0.1' : 'localhost';
}
