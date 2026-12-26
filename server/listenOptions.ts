/**
 * How the server opens its port.
 *
 * `backlog` is the number of new connections that wait while the server is
 * busy. When no place is left, the system drops a connection without a word,
 * and the other side tries again after 1, 3, 7 and 15 seconds. Linux allows at
 * most net.core.somaxconn places, which is 4096 by default.
 */
export function listenOptions(env: NodeJS.ProcessEnv) {
  return {
    port: parseInt(env.PORT || '5000', 10),
    // Loopback by default: the app runs behind a reverse proxy (Caddy).
    // The Docker image sets HOST=0.0.0.0.
    host: env.HOST || '127.0.0.1',
    backlog: 4096,
  };
}
