import { selfHost } from '@shared/selfHost';

/** Null in the cloud. In shared/, because shared/pageMeta.ts needs the address too. */
export { selfHost, type SelfHostInfo } from '@shared/selfHost';

/** Items of a list or a table that only the cloud has. Use it as `...inCloud('1 credit')`. */
export function inCloud<T>(...items: T[]): T[] {
  return selfHost() ? [] : items;
}
