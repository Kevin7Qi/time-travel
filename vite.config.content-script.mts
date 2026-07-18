import { defineConfig } from 'vite';

declare const process: { env: Record<string, string | undefined> };

// Each content script is built as a separate IIFE bundle so it contains no `import` statements
// (not supported in content scripts). util/build.sh runs this config once per entry.
const entry = process.env.CONTENT_SCRIPT_ENTRY || '/content-scripts/replace-date.ts';
const outputName = entry.split('/').pop()?.replace('.ts', '.js') || '';

export default defineConfig({
    plugins: [],
    root: 'src',
    build: {
        lib: {
            entry,
            formats: ['iife'],
            name: 'UNUSED',
        },
        outDir: '../dist/chrome',
        emptyOutDir: false,
        target: ['chrome109', 'firefox128'],
        minify: false,
        cssMinify: true,
        modulePreload: false /* we don't need to preload things */,
        rollupOptions: {
            output: {
                entryFileNames: `content-scripts/${outputName}`,
                minifyInternalExports: false, // since minification is off, this makes it worse
            },
        },
    },
});
