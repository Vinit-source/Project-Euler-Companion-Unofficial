const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");
const { version } = require("./package.json");

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
	name: 'esbuild-problem-matcher',

	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				console.error(`    ${location.file}:${location.line}:${location.column}:`);
			});
			console.log('[watch] build finished');
		});
	},
};

/**
 * Copies KaTeX's stylesheet and its woff2 fonts into media/katex/, so the problem
 * webview can load them locally with scripts disabled. The CSS lists woff2 first,
 * which every VS Code webview supports, so the other font formats are left out.
 */
function copyKatexAssets() {
	const src = path.join(__dirname, 'node_modules', 'katex', 'dist');
	const dest = path.join(__dirname, 'media', 'katex');
	fs.rmSync(dest, { recursive: true, force: true });
	fs.mkdirSync(path.join(dest, 'fonts'), { recursive: true });
	fs.copyFileSync(path.join(src, 'katex.min.css'), path.join(dest, 'katex.min.css'));
	for (const name of fs.readdirSync(path.join(src, 'fonts'))) {
		if (name.endsWith('.woff2')) {
			fs.copyFileSync(path.join(src, 'fonts', name), path.join(dest, 'fonts', name));
		}
	}
}

async function main() {
	copyKatexAssets();
	const ctx = await esbuild.context({
		entryPoints: [
			'src/extension.ts'
		],
		bundle: true,
		format: 'cjs',
		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		platform: 'node',
		outfile: 'dist/extension.js',
		external: ['vscode'],
		define: { __EXTENSION_VERSION__: JSON.stringify(version) },
		logLevel: 'silent',
		plugins: [
			/* add to the end of plugins array */
			esbuildProblemMatcherPlugin,
		],
	});
	if (watch) {
		await ctx.watch();
	} else {
		await ctx.rebuild();
		await ctx.dispose();
	}
}

main().catch(e => {
	console.error(e);
	process.exit(1);
});
