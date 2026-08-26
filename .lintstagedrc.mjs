// lint-staged configuration - invoked by .husky/pre-commit via `npx lint-staged`.
//
// TypeScript/JavaScript files get two passes, in this order:
//
//   1. `eslint --fix --quiet` repairs fixable lint issues. `--quiet` means
//      remaining *errors* in staged files block the commit while pre-existing
//      warnings (tracked debt) do not.
//
//   2. `prettier --write` applies formatting.
//
// Step 2 is not redundant. `prettier/prettier` is configured as a WARNING in
// eslint.config.js, and ESLint 9's `--quiet` skips warn-level rules entirely
// rather than merely hiding their output - so `eslint --fix --quiet` never
// applies prettier fixes. Before this second pass existed, TS files were
// committed unformatted and the formatting surfaced later as working-tree
// drift, which repeatedly tripped the deploy guard's dirty-checkout check.
//
// Verified: on a deliberately misformatted file, `eslint --fix --quiet` alone
// leaves it byte-identical; adding `prettier --write` formats it, and the pair
// is idempotent.
//
// Prettier runs last because eslint-config-prettier disables the ESLint rules
// that would fight it, making prettier the final formatting authority.

export default {
  '*.{ts,tsx,js,jsx,cjs,mjs}': ['eslint --fix --quiet', 'prettier --write'],
  '*.{json,md,yml,yaml,css}': ['prettier --write'],
};
