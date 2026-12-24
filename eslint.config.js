import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactPlugin from 'eslint-plugin-react';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import prettierConfig from 'eslint-config-prettier';
import prettierPlugin from 'eslint-plugin-prettier';
import globals from 'globals';

const DRIVER_PACKAGES =
  '^(@neondatabase/serverless|drizzle-orm/(neon-serverless|neon-http|node-postgres|postgres-js)|pg)(/|$)';
const DRIVER_MESSAGE =
  'Import `db` and `pool` from server/db.ts, and the types `Pool` and `PoolClient` from server/dbTypes.ts. A test that only builds SQL uses server/tests/helpers/queryBuilder.ts.';
const DRIVER_FILES = [
  'server/db.ts',
  'server/dbTypes.ts',
  'server/dbDriver.ts',
  'server/dbDriver.test.ts',
  'server/tests/helpers/**',
  // Scripts with their own connection.
  'scripts/check-selfhost-schema.ts',
  'scripts/encrypt-webhook-secrets.ts',
  'scripts/migrate-screenshots.mjs',
];

export default tseslint.config(
  // Global ignores
  {
    ignores: [
      'node_modules/**',
      '**/dist/**',
      'build/**',
      '**/*.db',
      'attached_assets/**',
      '.claude/**',
      'coverage/**',
      'logs/**',
      'cache/**',
      'drafts/**',
    ],
  },

  // Base JS recommended rules
  js.configs.recommended,

  // TypeScript strict rules for all TS files
  ...tseslint.configs.strict,

  // Server files (Node.js environment)
  {
    files: ['server/**/*.{ts,tsx}', 'scripts/**/*.{ts,js,cjs}', 'migrations/**/*.{ts,js}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      // Relax some strict rules for server code
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // Client files (React + Browser environment)
  {
    files: ['client/**/*.{ts,tsx}'],
    plugins: {
      react: reactPlugin,
      'react-hooks': reactHooksPlugin,
    },
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
    rules: {
      // React rules
      ...reactPlugin.configs.recommended.rules,
      ...reactHooksPlugin.configs.recommended.rules,
      'react/react-in-jsx-scope': 'off', // Not needed with React 17+ JSX transform
      'react/prop-types': 'off', // Using TypeScript for prop validation
    },
  },

  // Root-level build/config scripts and tooling (Node.js environment)
  {
    files: ['*.{js,cjs,mjs,ts}', 'scripts/**/*.{js,cjs,mjs}', 'e2e/**/*.{ts,js}'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },

  // Shared files
  {
    files: ['shared/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },

  // Baseline adjustments (2026-07-19): the codebase predates linting, so
  // strictness/style rules run as warnings (tracked debt, auto-fixed or cleaned
  // as files are touched via lint-staged) while the error level stays at zero
  // and is enforced in CI with `eslint --quiet`.
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      // TS compiler owns undefined-variable checking; no-undef false-positives on TS
      'no-undef': 'off',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      'no-empty': 'warn',
      'no-useless-escape': 'warn',
      'no-misleading-character-class': 'warn',
    },
  },
  {
    files: ['client/**/*.{ts,tsx}'],
    rules: {
      'react/no-unescaped-entities': 'warn',
      // React Compiler-era rules: pre-existing violations need careful
      // behavioral fixes, not drive-by edits. Warn until cleaned up.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  {
    rules: {
      '@typescript-eslint/no-dynamic-delete': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      'no-control-regex': 'warn',
      'no-case-declarations': 'warn',
    },
  },

  // server/db.ts picks the Postgres driver from the database address. Code that
  // names a driver works with one kind of database only.
  {
    files: ['server/**/*.{ts,tsx}', 'shared/**/*.{ts,tsx}', 'scripts/**/*.{ts,js,cjs,mjs}'],
    ignores: DRIVER_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: DRIVER_PACKAGES, message: DRIVER_MESSAGE }] },
      ],
      'no-restricted-syntax': [
        'error',
        ...[
          'ImportExpression > Literal.source',
          'TSImportType Literal',
          'CallExpression[callee.name="require"] > Literal',
        ].map((node) => ({
          selector: `${node}[value=/${DRIVER_PACKAGES.replaceAll('/', '\\/')}/]`,
          message: DRIVER_MESSAGE,
        })),
      ],
    },
  },

  // Prettier integration — must be last to override other formatting rules
  prettierConfig,
  {
    plugins: {
      prettier: prettierPlugin,
    },
    rules: {
      'prettier/prettier': 'warn',
    },
  },
);
