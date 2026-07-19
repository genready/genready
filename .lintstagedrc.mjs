// lint-staged configuration — invoked by .husky/pre-commit via `npx lint-staged`.
// `--fix` auto-repairs formatting (prettier runs as an ESLint rule) and fixable
// issues; `--quiet` means remaining *errors* in staged files block the commit
// while pre-existing warnings (tracked debt) do not.

export default {
  '*.{ts,tsx,js,jsx,cjs,mjs}': ['eslint --fix --quiet'],
  '*.{json,md,yml,yaml,css}': ['prettier --write'],
};
