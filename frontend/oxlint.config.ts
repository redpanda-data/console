import { defineConfig } from 'oxlint';

export default defineConfig({
  plugins: ['oxc', 'typescript', 'unicorn'],
  options: {
    typeAware: true,
    typeCheck: false,
    respectEslintDisableDirectives: false,
    reportUnusedDisableDirectives: 'error',
  },
  categories: {
    correctness: 'off',
  },
  jsPlugins: ['./lint-rules/index.ts'],
  rules: {
    // Shared with ADP UI (cloudv2 apps/adp-ui/oxlint.config.ts).
    'oxc/bad-array-method-on-arguments': 'error',
    'oxc/bad-char-at-comparison': 'error',
    'oxc/bad-comparison-sequence': 'error',
    'oxc/bad-match-all-arg': 'error',
    'oxc/bad-min-max-func': 'error',
    'oxc/bad-object-literal-comparison': 'error',
    'oxc/bad-replace-all-arg': 'error',
    'oxc/const-comparisons': 'error',
    'oxc/double-comparisons': 'error',
    'oxc/erasing-op': 'error',
    'oxc/misrefactored-assign-op': 'error',
    'oxc/missing-throw': 'error',
    'oxc/no-this-in-exported-function': 'error',
    'oxc/number-arg-out-of-range': 'error',
    'oxc/only-used-in-recursion': 'error',
    'oxc/uninvoked-array-callback': 'error',
    'unicorn/no-invalid-fetch-options': 'error',
    'unicorn/no-new-array': 'error',
    'unicorn/prefer-string-starts-ends-with': 'error',
    'unicorn/no-useless-fallback-in-spread': 'error',
    'unicorn/no-abusive-eslint-disable': 'error',
    'typescript/return-await': ['error', 'error-handling-correctness-only'],
    'typescript/no-duplicate-type-constituents': 'error',
    'typescript/no-redundant-type-constituents': 'error',
    'typescript/require-array-sort-compare': ['error', { ignoreStringArrays: false }],
    'typescript/no-array-delete': 'error',
    'typescript/no-for-in-array': 'error',
    'typescript/no-implied-eval': 'error',
    'typescript/no-unsafe-unary-minus': 'error',
    'typescript/require-await': 'error',
    'typescript/no-unnecessary-type-assertion': 'error',
    'typescript/use-unknown-in-catch-callback-variable': 'error',
    'typescript/no-unsafe-enum-assignment': 'error',
    'typescript/switch-exhaustiveness-check': [
      'error',
      { allowDefaultCaseForExhaustiveSwitch: true, considerDefaultExhaustiveForUnions: false },
    ],

    // Console policy (lint-rules/README.md).
    'console/no-hookless-use-function': 'error',
    'console/no-real-time-wait-in-tests': 'error',
    'console/no-polling-loop-in-tests': 'error',
    'console/no-wall-clock-in-tests': 'error',
    'console/no-test-timeout-or-unreasoned-skip': 'error',
    'console/require-suppression-reason': 'error',
    // Oxlint ignores eslint-* directives (respectEslintDisableDirectives), so they would only mislead.
    'eslint/no-warning-comments': [
      'error',
      { terms: ['eslint-disable', 'eslint-enable'], location: 'start', decoration: ['*'] },
    ],
    'console/no-native-title-tooltip': 'error',

    // Console additions beyond ADP UI.
    'eslint/no-unmodified-loop-condition': 'error',
    'eslint/no-unreachable-loop': 'error',
    'typescript/no-misused-promises': ['error', { checksVoidReturn: false }],
    'typescript/no-generated-empty-object-type': 'error',
    'typescript/no-misused-spread': 'error',
    'typescript/no-unsafe-class-instance-assignment': 'error',
    'typescript/related-getter-setter-pairs': 'error',
    'unicorn/no-await-in-promise-methods': 'error',
  },
  ignorePatterns: [
    '**/node_modules/**',
    '**/routeTree.gen.ts',
    '**/protogen/**',
    '**/dist/**',
    '**/build/**',
    '**/out/**',
    '**/coverage*/**',
    '**/.nyc_output/**',
    '**/.rstest/**',
    '**/.cache/**',
    'src/components/redpanda-ui/**',
    'src/components/ui/**',
    'tests/console/**',
    'tests/console-enterprise/**',
  ],
  overrides: [
    {
      files: ['tests/shared/assertions.ts'],
      rules: {
        'console/no-real-time-wait-in-tests': 'off',
        'console/no-polling-loop-in-tests': 'off',
        'console/no-wall-clock-in-tests': 'off',
      },
    },
    {
      files: ['tests/shared/global-setup.mjs'],
      rules: {
        'console/no-real-time-wait-in-tests': 'off',
      },
    },
    {
      files: ['**/*.{ts,tsx,mts,cts}'],
      rules: {
        'typescript/restrict-plus-operands': [
          'error',
          { allowAny: false, allowBoolean: false, allowNullish: false, allowRegExp: false },
        ],
        // Shared with ADP UI. TypeScript files only: values in the .mjs scripts are mostly untyped.
        'typescript/restrict-template-expressions': [
          'error',
          { allowAny: false, allowNever: true, allowNullish: false, allowRegExp: false },
        ],
        'typescript/no-unsafe-argument': 'error',
        'typescript/no-unsafe-call': 'error',
        'typescript/no-unsafe-return': 'error',
      },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: {
        'typescript/await-thenable': 'error',
      },
    },
    {
      // These fixtures build controlplane shadow links, whose types use the cloud package's own copy
      // of the core admin v2 and ACL enums. Console can't import that copy, and both copies come from
      // the same proto, so Console's enums have the same values.
      files: [
        'src/components/pages/shadowlinks/edit/build-update-request.test.ts',
        'src/components/pages/shadowlinks/mappers/controlplane.test.ts',
      ],
      rules: {
        'typescript/no-unsafe-enum-assignment': 'off',
      },
    },
    {
      files: ['src/**/*.test.{ts,tsx}'],
      rules: {
        'typescript/await-thenable': 'off',
      },
    },
  ],
});
