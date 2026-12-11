import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'artifacts/**/*', 'cache/**/*', 'deployments/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
