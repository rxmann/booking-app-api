import { defineConfig } from 'oxfmt';

export default defineConfig({
  singleQuote: true,
  trailingComma: 'all',
  printWidth: 100,
  overrides: [
    {
      files: ['*.test.js', '*.spec.ts'],
      options: {
        printWidth: 120,
      },
    },
  ],
});
