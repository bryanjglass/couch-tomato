/**
 * PostCSS plugin that confines a whole stylesheet to one part of the page.
 *
 * Each game (and the shell) ships a complete stylesheet of its own: a CSS
 * reset, a theme, utility classes, keyframes. Loaded together they would
 * overwrite one another, so every stylesheet is rewritten to apply only
 * inside its own wrapper:
 *
 *   <div class="ct-fib">            ← stands in for <html>
 *     <div class="ct-fib-body">     ← stands in for <body>
 *
 *   .btn        →  .ct-fib .btn
 *   :root, html →  .ct-fib
 *   body, #root →  .ct-fib-body
 *   html.x .btn →  html.x .ct-fib .btn   (flags a game sets on <html> still work)
 *   html.x      →  html.x                (left alone: only <html> can set the rem size)
 *
 * Keyframes are global by nature, so they are renamed with a per-scope
 * prefix, along with every animation that refers to them.
 */
import type { AtRule, Plugin, Rule } from 'postcss';

export interface ScopeOptions {
  /** Class of the wrapper standing in for <html>, without the dot. */
  scope: string;
  /**
   * Rename custom properties with this prefix, e.g. ['--tw-', '--tw3-'].
   * Needed where two Tailwind major versions share a page: v4 registers
   * typed `--tw-*` properties document-wide, which v3's values don't fit.
   */
  renameVars?: [from: string, to: string];
}

const ROOT_LIKE = /^(html|:root|:host)(?![\w-])/;
const BODY_LIKE = /^(body|#root)(?![\w-])/;

/** Split on commas that are not inside parentheses or brackets. */
function splitSelectors(selector: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of selector) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      out.push(current);
      current = '';
    } else current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Index of the first top-level combinator (whitespace, >, +, ~), or -1. */
function compoundEnd(selector: string): number {
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (depth === 0 && /[\s>+~]/.test(ch)) return i;
  }
  return -1;
}

export function scopeSelector(selector: string, scope: string): string {
  const root = `.${scope}`;
  const body = `.${scope}-body`;
  const end = compoundEnd(selector);
  const first = end < 0 ? selector : selector.slice(0, end);
  const rest = end < 0 ? '' : selector.slice(end);

  const rootMatch = ROOT_LIKE.exec(first);
  if (rootMatch) {
    const qualifier = first.slice(rootMatch[0].length);
    if (!qualifier) return root + rest; // html, :root → the wrapper
    if (rootMatch[0] !== 'html') return root + qualifier + rest;
    // `html.flag` alone stays on <html>; with descendants, the scope slots in after it.
    return rest ? `${first} ${root}${rest}` : first;
  }
  const bodyMatch = BODY_LIKE.exec(first);
  if (bodyMatch) return body + first.slice(bodyMatch[0].length) + rest;
  return `${root} ${selector}`;
}

function insideRule(node: Rule): boolean {
  for (let p = node.parent; p; p = p.parent as typeof p) {
    if (p.type === 'rule') return true;
    if (p.type === 'atrule' && /keyframes$/.test((p as AtRule).name)) return true;
  }
  return false;
}

export function scopeCss(options: ScopeOptions): Plugin {
  const { scope, renameVars } = options;
  return {
    postcssPlugin: 'couch-tomato-scope',
    Once(root) {
      const keyframes = new Set<string>();
      root.walkAtRules(/keyframes$/, (at) => {
        keyframes.add(at.params);
        at.params = `${scope}-${at.params}`;
      });
      const nameRe = keyframes.size
        ? new RegExp(`(?<![\\w-])(${[...keyframes].map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`, 'g')
        : null;

      root.walkRules((rule) => {
        // Nested rules (`&:hover`) and keyframe steps follow their parent.
        if (insideRule(rule)) return;
        rule.selector = [...new Set(splitSelectors(rule.selector).map((s) => scopeSelector(s, scope)))].join(', ');
      });

      root.walkDecls((decl) => {
        if (nameRe && (/^(-webkit-)?animation(-name)?$/.test(decl.prop) || /^--(tw-)?animat/.test(decl.prop))) {
          decl.value = decl.value.replace(nameRe, `${scope}-$1`);
        }
        if (renameVars) {
          const [from, to] = renameVars;
          if (decl.prop.startsWith(from)) decl.prop = to + decl.prop.slice(from.length);
          if (decl.value.includes(from)) decl.value = decl.value.split(from).join(to);
        }
      });
    },
  };
}
