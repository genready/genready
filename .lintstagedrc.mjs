// lint-staged configuration
// TODO: Once the codebase is clean of ESLint errors, replace './scripts/eslint-fix.sh' with:
//   'eslint --fix --max-warnings=0'
// The wrapper script suppresses eslint exit code so pre-existing errors don't block commits.

export default {
  '*.{ts,tsx,js,jsx}': ['./scripts/eslint-fix.sh', 'prettier --write'],
  '*.{json,md,yml,yaml,css}': ['prettier --write'],
};
