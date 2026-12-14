import type { ComponentType } from 'react';

/** What a game provides to run inside the shell: its three screens and the CSS scope they live in. */
export interface GameClient {
  /** Wrapper class its stylesheet is confined to (see web/build/scope-css.ts). */
  scope: string;
  Host: ComponentType<{ code: string }>;
  Tv: ComponentType<{ code: string }>;
  Player: ComponentType<{ code: string }>;
}
