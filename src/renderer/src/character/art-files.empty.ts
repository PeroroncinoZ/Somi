/**
 * Used instead of art-files.ts when building with SOMI_EXCLUDE_ART=1 (every
 * packaged build): no character art is bundled (D-034). The installed app
 * loads art at runtime from <data dir>/character/ (`npm run install-art`),
 * served by main on somi-art://. Missing art → the vector portrait.
 */
const files: Record<string, string> = {};
for (const stem of window.somi?.artStems ?? []) files[`../assets/character/${stem}.png`] = `somi-art://character/${stem}.png`;
export default files;
