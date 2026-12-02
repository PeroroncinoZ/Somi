/**
 * Local character art (gitignored; created by `npm run art:copy`). When the
 * folder is missing this is an empty map and the vector portrait is used.
 * Builds with SOMI_EXCLUDE_ART=1 swap in art-files.empty.ts so nothing is
 * bundled (any packaged or shared build must use it — DECISIONS D-034).
 */
const files = import.meta.glob<string>('../assets/character/*.png', { eager: true, query: '?url', import: 'default' });
export default files;
