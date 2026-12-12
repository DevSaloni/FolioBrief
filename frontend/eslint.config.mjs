import nextPlugin from '@next/eslint-plugin-next';
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y';
import reactPlugin from 'eslint-plugin-react';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import nextParser from 'eslint-config-next/parser';
import globals from 'globals';

function fixupPluginRules(plugin) {
  const patchedRules = new WeakSet();
  for (const rule of Object.values(plugin.rules ?? {})) {
    if (typeof rule !== 'object' || rule === null || patchedRules.has(rule)) continue;
    patchedRules.add(rule);
    const origCreate = rule.create;
    rule.create = function patchedCreate(context) {
      if (typeof context.getFilename === 'function') {
        return origCreate.call(this, context);
      }
      const compatContext = Object.freeze(
        Object.create(context, {
          getCwd: { value: () => context.cwd },
          getFilename: { value: () => context.filename },
          getPhysicalFilename: { value: () => context.physicalFilename },
          getSourceCode: { value: () => context.sourceCode },
          parserOptions: { value: { ...(context.languageOptions?.parserOptions ?? {}) } },
          parserPath: { value: undefined },
        })
      );
      return origCreate.call(this, compatContext);
    };
  }
  return plugin;
}

const eslintConfig = [
  {
    ignores: ['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'node_modules/**'],
  },
  {
    files: ['**/*.{js,jsx,mjs,ts,tsx,mts,cts}'],
    plugins: {
      react: fixupPluginRules(reactPlugin),
      'react-hooks': reactHooksPlugin,
      'jsx-a11y': jsxA11yPlugin,
      '@next/next': nextPlugin,
    },
    languageOptions: {
      parser: nextParser,
      parserOptions: {
        requireConfigFile: false,
        sourceType: 'module',
        allowImportExportEverywhere: true,
        babelOptions: {
          presets: ['next/babel'],
          caller: {
            supportsTopLevelAwait: true,
          },
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    settings: {
      react: {
        version: 'detect',
      },
    },
    rules: {
      ...reactPlugin.configs.recommended.rules,
      ...reactHooksPlugin.configs.recommended.rules,
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      'react/no-unknown-property': 'off',
      'react/react-in-jsx-scope': 'off',
      'react/prop-types': 'off',
      'react/jsx-no-target-blank': 'off',
      'jsx-a11y/alt-text': [
        'warn',
        {
          elements: ['img'],
          img: ['Image'],
        },
      ],
      'jsx-a11y/aria-props': 'warn',
      'jsx-a11y/aria-proptypes': 'warn',
      'jsx-a11y/aria-unsupported-elements': 'warn',
      'jsx-a11y/role-has-required-aria-props': 'warn',
      'jsx-a11y/role-supports-aria-props': 'warn',
    },
  },
];

export default eslintConfig;
