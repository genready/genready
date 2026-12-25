import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from './ownAddress';

/**
 * The end of a message: a space, the words, and the link to the prices. Empty
 * in a self-hosted copy, which has no prices and no page for them.
 */
export function pricingHint(words: string, end = '.'): string {
  return isSelfHosted() ? '' : ` ${words} ${ownAddress()}/pricing${end}`;
}
