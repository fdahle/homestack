import js from '@eslint/js'
import vue from 'eslint-plugin-vue'
import globals from 'globals'

export default [
  // web/src/kit, server/kit and scripts/kit are copies of the homestack design kit (kit/sync.mjs), kept there
  { ignores: ['**/node_modules/**', '**/dist/**', '.fix*.mjs', 'data/**', 'web/src/kit/**', 'server/kit/**', 'scripts/kit/**'] },
  js.configs.recommended,
  ...vue.configs['flat/essential'],
  { files: ['**/*.js', '**/*.mjs', '**/*.vue'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...globals.browser } }, rules: {
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    'no-empty': ['error', { allowEmptyCatch: true }],
    'vue/multi-word-component-names': 'off',
  } },
]
