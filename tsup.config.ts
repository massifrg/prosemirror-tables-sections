import { defineConfig } from 'tsup';

export default defineConfig({
  target: 'es2018',
  entry: {
    index: 'src/index.ts',
    pandoc: 'src/pandoc/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  splitting: false,
  sourcemap: false,
  clean: true,
});
