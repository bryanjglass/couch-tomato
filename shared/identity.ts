/**
 * Party-wide player identity. A player picks one avatar slot (0–15) when they
 * join and keeps it across every game. Each game draws the slot in its own
 * style; these are the neutral emoji and colours for the party shell and for
 * games that use emoji avatars.
 */
export const AVATAR_EMOJI = [
  '🦊', '🐙', '🦄', '🐸', '🐧', '🦖', '🐝', '🐼',
  '🦉', '🐢', '🦀', '🐳', '🦔', '🐨', '🦜', '🐌',
] as const;

export const AVATAR_COLORS = [
  '#ff4fa3', '#ffc23d', '#36e09b', '#4cc9f0', '#b78cff', '#ff7a3d',
  '#f2f25a', '#21d4c4', '#ff5d6c', '#9be15d', '#ff9de2', '#7aa7ff',
  '#ffd6a5', '#c0f2ff', '#e0b0ff', '#b9fbc0',
] as const;

// Control characters, zero-width and bidi-override characters.
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]', 'g');

/** Strip control characters, collapse whitespace, trim, and normalise look-alike forms. */
export function cleanName(input: string): string {
  return input.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().normalize('NFKC');
}

/** Two names clash when their keys match ("Sam" vs "sam "). */
export function nameKey(name: string): string {
  return cleanName(name).toLocaleLowerCase('en-US');
}

/** Length in code points, so an emoji counts once. */
export function nameLength(name: string): number {
  return [...name].length;
}
