/**
 * Build plumbing that lets each game's existing client run inside the shell
 * without being rewritten.
 */
import tailwind4 from '@tailwindcss/postcss';
import autoprefixer from 'autoprefixer';
import { fileURLToPath } from 'node:url';
import postcss, { type AcceptedPlugin, type Plugin as PostcssPlugin } from 'postcss';
import tailwind3 from 'tailwindcss3';
import type { Plugin } from 'vite';
import { scopeCss } from './scope-css';

const abs = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/**
 * Each stylesheet is compiled with its own Tailwind version and config, then
 * confined to its own wrapper (see scope-css.ts). Keyed by directory.
 */
const STYLES: { dir: string; plugins: () => AcceptedPlugin[] }[] = [
  {
    dir: abs('web/src/styles/shell'),
    plugins: () => [tailwind4({ base: abs('web') }), scopeCss({ scope: 'ct-shell' })],
  },
  {
    dir: abs('games/fib-factory/client/'),
    plugins: () => [tailwind4({ base: abs('games/fib-factory/client') }), scopeCss({ scope: 'ct-fib' })],
  },
  {
    dir: abs('games/betting-game/web/'),
    plugins: () => [
      tailwind3({ config: abs('games/betting-game/web/tailwind.config.js') }),
      autoprefixer(),
      scopeCss({ scope: 'ct-betting', renameVars: ['--tw-', '--tw3-'] }),
    ],
  },
];

export function perScopeCss(): PostcssPlugin {
  const chains = new Map<string, AcceptedPlugin[]>();
  return {
    postcssPlugin: 'couch-tomato-per-scope',
    async Once(root, { result }) {
      const file = root.source?.input.file;
      const style = file && STYLES.find((s) => file.startsWith(s.dir));
      if (!file || !style) return; // fonts, global.css: left as written
      let chain = chains.get(style.dir);
      if (!chain) chains.set(style.dir, (chain = style.plugins()));
      const out = await postcss(chain).process(root, { from: file, to: file, map: false });
      result.root = out.root;
      result.messages.push(...out.messages); // file dependencies, for rebuilds on change
    },
  };
}

/**
 * Each game's screens read state and send actions through one store module.
 * Inside the shell that module is swapped for one backed by the party
 * connection, so the screens themselves run unmodified.
 */
const STORES: Record<string, string> = {
  [abs('games/fib-factory/client/src/store.ts')]: abs('web/src/games/fib-factory/store.ts'),
  [abs('games/betting-game/web/src/store/gameStore.ts')]: abs('web/src/games/betting-game/store.ts'),
};

export function gameStores(): Plugin {
  return {
    name: 'couch-tomato-game-stores',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !source.startsWith('.')) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const swap = resolved && STORES[resolved.id];
      return swap && importer !== swap ? swap : null;
    },
  };
}
