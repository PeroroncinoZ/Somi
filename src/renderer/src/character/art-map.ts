import type { Expression } from '../../../shared/expression';
import type { CalloutKind } from '../../../shared/schemas';

/** Art stem → bundled URL. Empty when the local art folder is absent. */
export type ArtMap = Readonly<Record<string, string>>;

export function toArtMap(globbed: Record<string, string>): ArtMap {
  const out: Record<string, string> = {};
  for (const [path, url] of Object.entries(globbed)) {
    const stem = path.split('/').pop()?.replace(/\.png$/i, '');
    if (stem) out[stem] = url;
  }
  return out;
}

/**
 * Close-ups whose face fills the whole frame, so the frame reads blue instead
 * of pink. Not used: every framed picture keeps a pink background.
 */
export const BLUE_FILLED = ['face-many', 'cutin-many', 'cutin-eyes', 'cutin-grin'] as const;

/** Box style: framed close-ups with pink backgrounds (face-calm is upside down, so it isn't used). */
export const FACE_ART: Record<Expression, string> = {
  calm: 'capri-face',
  look: 'face-look',
  many: 'face-laugh',
  aside: 'face-aside',
  wide: 'cutin-look',
  error: 'face-wide',
  smug: 'face-smug',
  speaking: 'intro-mouth1',
  listening: 'face-look',
};

/**
 * Control-board heads: a close crop of each one's full-body cutout (the user's
 * designs in images/ for Sera and Seori), on a pink frame. `crop` sizes and
 * places the cutout inside the frame (% of the frame). Without those copies,
 * a palette-swapped face stands in: Seori pink, Sera violet.
 */
export const AGENT_ART = {
  core: { stem: 'capri-cutout', crop: { width: 200, left: -56, top: -34 }, fallback: { stem: 'capri-face', tint: null } },
  seori: { stem: 'seori-cutout', crop: { width: 430, left: -160, top: -22 }, fallback: { stem: 'face-laugh', tint: '#ff5cb4' } },
  sera: { stem: 'sera-cutout', crop: { width: 200, left: -54, top: -32 }, fallback: { stem: 'face-look', tint: '#9b6bff' } },
} as const;

export type CutinKind = CalloutKind | 'many';

/** Callout art, all with pink backgrounds. "failed" uses the shocked face. */
export const CUTIN_ART: Record<CutinKind, string> = {
  done: 'cutin-laugh',
  'needs-you': 'cutin-look',
  duo: 'face-aside',
  failed: 'face-wide',
  many: 'face-laugh',
};

export const GREETING = ['intro-grab', 'intro-smear', 'intro-wave1', 'intro-wave2', 'intro-wave3', 'intro-happy'] as const;

/** URL for the face, or null → the caller falls back to the vector portrait. */
export function faceArt(art: ArtMap, expression: Expression): string | null {
  return art[FACE_ART[expression]] ?? null;
}

export function cutinArt(art: ArtMap, kind: CutinKind): string | null {
  return art[CUTIN_ART[kind]] ?? null;
}

/**
 * Frames of the launch greeting. Reduced Motion → no frame sequence at all;
 * a missing frame → no greeting (never a half-played one).
 */
export function greetingFrames(art: ArtMap, reducedMotion: boolean): string[] {
  if (reducedMotion) return [];
  const urls = GREETING.map((stem) => art[stem]);
  return urls.every((u): u is string => typeof u === 'string') ? urls : [];
}
