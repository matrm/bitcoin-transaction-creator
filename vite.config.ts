/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const licensePath = fileURLToPath(new URL('./LICENSE.txt', import.meta.url));
const licensePlaceholder = '<!-- LICENSE -->';

// Injects LICENSE.txt into src/index.html so the license text is only maintained in one place.
function injectLicense(): Plugin {
	return {
		name: 'inject-license',
		transformIndexHtml(html) {
			if (!html.includes(licensePlaceholder)) {
				throw new Error(`Missing "${licensePlaceholder}" placeholder in index.html.`);
			}
			const license = readFileSync(licensePath, 'utf8').trim();
			if (license.includes('-->')) {
				throw new Error('LICENSE.txt contains "-->" and cannot be embedded in an HTML comment.');
			}
			return html.replace(licensePlaceholder, `<!--\n${license}\n-->`);
		}
	};
}

export default defineConfig({
	base: './',
	root: 'src',
	plugins: [
		injectLicense(),
		viteSingleFile()
	],
	build: {
		target: 'esnext',
		cssCodeSplit: false,
		outDir: '../dist',
		emptyOutDir: true,
		minify: false
	},
	test: {
		include: ['**/*.test.ts'],
		environment: 'node',
		restoreMocks: true,
		// Vite's root is src/, so Vitest would otherwise create a stray
		// src/node_modules/.vite cache. The suite is fast, so disable caching.
		cache: false
	}
});
