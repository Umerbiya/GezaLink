/**
 * Minimal node-target config for pure-logic unit tests (services/lib/types).
 * Deliberately does NOT use jest-expo (which targets jest 29 and conflicts with the
 * jest 30 that RN 0.86 pulls) — these tests don't render RN components.
 * @type {import('jest').Config}
 */
module.exports = {
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: ['<rootDir>/src/**/*.test.ts'],
  transform: {
    '^.+\\.[jt]sx?$': [
      'babel-jest',
      {
        configFile: false,
        babelrc: false,
        presets: [
          ['@babel/preset-env', { targets: { node: 'current' } }],
          '@babel/preset-typescript',
        ],
      },
    ],
  },
};
