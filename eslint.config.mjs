import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import ts from 'typescript-eslint';

/** @type {import('eslint').Linter.Config[]} */
export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  prettier,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  // foliate-js is a third-party submodule, and the root PostCSS config is CommonJS.
  {
    ignores: [
      '**/*.js',
      '**/dist/',
      '**/target/',
      '**/output/',
      'packages/foliate-js/**',
      'postcss.config.cjs',
      '参考文件夹/**',
    ],
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
];
