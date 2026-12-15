// @ts-check

import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import react from '@astrojs/react';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, fontProviders } from 'astro/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// https://astro.build/config
export default defineConfig({
	site: 'https://example.com',
	// The brand guidelines began as the color palette page.
	redirects: { '/docs/color-palette': '/docs/brand-guidelines/' },
	integrations: [mdx(), sitemap(), react()],
	markdown: {
		// Astro 7's default Markdown processor is Sätteri; math needs the
		// remark/rehype pipeline for remark-math and rehype-katex.
		processor: unified({
			remarkPlugins: [remarkMath],
			rehypePlugins: [rehypeKatex],
		}),
	},
	vite: {
		plugins: [tailwindcss()],
		resolve: {
			alias: {
				'@app': path.resolve(__dirname, '../src'),
			},
			dedupe: ['react', 'react-dom'],
		},
		// Force Vite to bundle parent-project dependencies through its pipeline
		// during SSR, so resolve.dedupe applies and we avoid dual-React issues.
		ssr: {
			noExternal: [/^@radix-ui\//],
		},
		server: {
			fs: {
				allow: [path.resolve(__dirname, '..')],
			},
		},
	},
	fonts: [
		{
			provider: fontProviders.local(),
			name: 'Atkinson',
			cssVariable: '--font-atkinson',
			fallbacks: ['sans-serif'],
			options: {
				variants: [
					{
						src: ['./src/assets/fonts/atkinson-regular.woff'],
						weight: 400,
						style: 'normal',
						display: 'swap',
					},
					{
						src: ['./src/assets/fonts/atkinson-bold.woff'],
						weight: 700,
						style: 'normal',
						display: 'swap',
					},
				],
			},
		},
	],
});
