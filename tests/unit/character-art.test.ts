import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AGENT_ART, BLUE_FILLED, CUTIN_ART, FACE_ART, GREETING, faceArt, greetingFrames, toArtMap } from '../../src/renderer/src/character/art-map';
import { FaceCard } from '../../src/renderer/src/character/FaceCard';
import { derivePose } from '../../src/renderer/src/character/pose';
import { CharacterState } from '../../src/shared/schemas';
import type { Expression } from '../../src/shared/expression';

// Tests never load the real art; they use made-up URLs or an empty map.
const fakeArt = toArtMap(Object.fromEntries([...Object.values(FACE_ART), ...GREETING].map((s) => [`../assets/character/${s}.png`, `/assets/${s}-hash.png`])));

const card = (art: Record<string, string>, expression: Expression) =>
  renderToStaticMarkup(createElement(FaceCard, { art, expression, characterState: 'working', constructs: ['sera'], size: 168 }));

describe('character art', () => {
  it('falls back to the vector portrait when the art folder is missing', () => {
    for (const e of Object.keys(FACE_ART) as Expression[]) expect(faceArt({}, e)).toBeNull();
    const html = card({}, 'many');
    expect(html).toContain('data-art="vector"');
    expect(html).toContain('<svg');
    expect(html).not.toContain('<img');
    expect(html).toContain('Sera'); // constructs still surface without art
  });

  it('uses the mapped face when the art is present', () => {
    const html = card(fakeArt, 'many');
    expect(html).toContain('data-art="image"');
    expect(html).toContain('src="/assets/face-laugh-hash.png"');
    expect(html).not.toContain('<svg');
  });

  it('Reduced Motion disables the frame-sequence greeting', () => {
    expect(greetingFrames(fakeArt, true)).toEqual([]);
    expect(greetingFrames(fakeArt, false)).toEqual(GREETING.map((s) => `/assets/${s}-hash.png`));
  });

  it('never plays a partial greeting when a frame is missing', () => {
    const { ['intro-wave2']: _gone, ...partial } = fakeArt;
    expect(greetingFrames(partial, false)).toEqual([]);
  });

  it('every framed picture has a pink background: close-ups whose face fills the frame are not used', () => {
    const agentHeads = Object.values(AGENT_ART).map((a) => a.fallback.stem);
    for (const stem of [...Object.values(FACE_ART), ...Object.values(CUTIN_ART), ...agentHeads]) expect(BLUE_FILLED as readonly string[]).not.toContain(stem);
  });

  it('every image the UI asks for is produced by `npm run art:copy`', () => {
    const script = readFileSync(join(__dirname, '../../scripts/copy-character-art.mjs'), 'utf8');
    const poseFrames = CharacterState.options.flatMap((s) => [...derivePose(s, 'calm', false).frames, ...derivePose(s, 'smug', false).frames]);
    for (const stem of new Set([...Object.values(FACE_ART), ...Object.values(CUTIN_ART), ...GREETING, ...poseFrames, ...Object.values(AGENT_ART).flatMap((a) => [a.stem, a.fallback.stem])])) {
      expect(script, stem).toMatch(new RegExp(`'${stem}(\\.png)?'`));
    }
  });
});
