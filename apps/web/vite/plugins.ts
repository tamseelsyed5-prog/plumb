import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import type { Plugin, Rolldown } from 'vite';

type Chunk = Rolldown.OutputChunk;

/** A chunk with everything it cannot run without. */
function needs(bundle: Rolldown.OutputBundle, file: string, found = new Set<string>()): Set<string> {
  const chunk = bundle[file];
  if (chunk?.type !== 'chunk' || found.has(file)) return found;
  found.add(file);
  for (const f of chunk.imports) needs(bundle, f, found);
  return found;
}

/**
 * Tells the start page which files each page needs, so that they load together with the app instead of after it.
 * `boot.js` reads the list. Fails the build when the chart engine has become part of what every page loads.
 */
export function pageFiles(routes: string): Plugin {
  return {
    name: 'page-files',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle }) {
        if (!bundle) return html;
        const chunks = Object.values(bundle).filter((c): c is Chunk => c.type === 'chunk');
        const start = needs(bundle, chunks.find((c) => c.isEntry)!.fileName);
        const engine = [...start].find((f) => /engine-/.test(f));
        if (engine)
          throw new Error(`Every page would load the chart engine (${engine}). See docs/performance.md.`);

        const files: string[] = [];
        const number = (f: string) => (files.includes(f) ? files.indexOf(f) : files.push(f) - 1);
        const pages: Record<string, number[][]> = {};
        const source = await readFile(routes, 'utf8');
        for (const [, path, module] of source.matchAll(/'(\/[^']*)': \(\) =>\s*import\('\.\.\/([^']+)'\)/g)) {
          const chunk = chunks.find((c) => c.facadeModuleId?.endsWith(`/src/${module}`));
          if (!chunk) throw new Error(`No file was built for the page ${path} (${module}).`);
          const now = [...needs(bundle, chunk.fileName)].filter((f) => !start.has(f));
          // Parts the page shows a moment later, such as the chart engine.
          const later = now.flatMap((f) => (bundle[f] as Chunk).dynamicImports);
          const soon = [...new Set(later.flatMap((f) => [...needs(bundle, f)]))].filter(
            (f) => !start.has(f) && !now.includes(f),
          );
          pages[path!.replace(/\/:.*$/, '')] = [now, soon].map((group) => group.map(number));
        }
        if (!pages['/']) throw new Error(`No pages found in ${routes}.`);
        const list = JSON.stringify({ files: files.map((f) => f.replace('assets/', '')), pages });
        const boot = /<script src="[^"]*boot\.js">/;
        if (!boot.test(html))
          throw new Error('index.html no longer loads boot.js, which reads the list of pages.');
        return html.replace(boot, `<script type="application/json" id="page-files">${list}</script>\n    $&`);
      },
    },
  };
}

const RULE = '\n\n────────────────────────────────────────\n\n';

/**
 * Collects the license of every package whose code is in the build into `licenses.txt`, as those licenses ask.
 * `more` names packages that get there another way, and `files` holds texts that belong to no package.
 */
export function licenses({ more, files }: { more: string[]; files: Record<string, string> }): Plugin {
  const find = createRequire(import.meta.url);
  return {
    name: 'licenses',
    apply: 'build',
    async generateBundle(_, bundle) {
      const folders = new Set(more.map((name) => dirname(find.resolve(`${name}/package.json`))));
      for (const chunk of Object.values(bundle))
        for (const id of chunk.type === 'chunk' ? chunk.moduleIds : []) {
          const folder = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(id)?.[1];
          if (folder) folders.add(folder);
        }
      const texts = new Map<string, string>();
      for (const folder of folders) {
        const { name, version, license } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
        const own = (await readdir(folder)).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f)).sort();
        const parts = await Promise.all(own.map((f) => readFile(join(folder, f), 'utf8')));
        if (!parts.length && !license) this.error(`${name} does not say what its license is.`);
        texts.set(`${name} ${version}`, [`License: ${license}`, ...parts].join('\n\n').trim());
      }
      for (const [title, file] of Object.entries(files)) texts.set(title, await readFile(file, 'utf8'));
      const list = [...texts].sort(([a], [b]) => a.localeCompare(b, 'en'));
      this.emitFile({
        type: 'asset',
        fileName: 'licenses.txt',
        source: ['This app contains the work of others:', ...list.map(([t, text]) => `${t}\n\n${text}`)]
          .map((s) => s.trim())
          .join(RULE),
      });
    },
  };
}

/** Leaves a `.br` file next to every text file, so the server never compresses the same thing twice. */
export function precompress(outDir: string): Plugin {
  const compress = promisify(brotliCompress);
  return {
    name: 'precompress',
    apply: 'build',
    closeBundle: {
      // After the service worker has been written.
      order: 'post',
      sequential: true,
      async handler() {
        const files = await readdir(outDir, { recursive: true });
        await Promise.all(
          files
            .filter((f) => /\.(js|css|html|svg|json|txt|webmanifest)$/.test(f))
            .map(async (f) => {
              const source = await readFile(join(outDir, f));
              const small = await compress(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
              if (small.length < source.length) await writeFile(join(outDir, `${f}.br`), small);
            }),
        );
      },
    },
  };
}
