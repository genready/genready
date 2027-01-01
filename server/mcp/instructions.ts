import { ownText } from '@shared/planSentences';

/**
 * The `instructions` of the MCP handshake: what the server is for and which
 * tool works on a new account. Claude often starts with the lists, and those
 * are empty for a new account.
 *
 * It only describes the tools. The Claude directory refuses a text that tells
 * the model how to behave or that promotes a product.
 */
export const serverInstructions = (): string =>
  [
    'GenReady checks if AI search engines can find, read and quote a web page, and if AI agents can use it.',
    '',
    '- To check one page: analyze_website. It needs only the public address of the page, and it works on a new account with no reports and no sites. The answer has the scores and the problems to fix, the most important first.' +
      ownText(' Each scan uses one credit.', ''),
    '- To read earlier scans: list_reports, then get_report. A new account has no reports.',
    '- To work on a whole site: list_domains, then get_fix_plan. A site is there only after its owner added it in the GenReady dashboard.',
  ].join('\n');
