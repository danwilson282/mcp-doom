import type { Config } from 'jest';

const config: Config = {
  // ts-jest compiles .ts on the fly; the ESM preset keeps `import`/`export`
  // native instead of down-levelling to CommonJS.
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test', '<rootDir>/tools'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: 'tsconfig.json' }],
  },
};

export default config;
