// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // .expo/ holds generated files
    ignores: ['dist/*', '.expo/*'],
  },
  {
    // Tests run in Node (node --test), not in the app, and some drive hooks
    // directly through a test renderer
    files: ['tests/**/*.mjs'],
    languageOptions: {
      globals: { Buffer: 'readonly' },
    },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
    },
  },
]);
