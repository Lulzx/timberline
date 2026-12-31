/** World + forest constants shared by JS and WGSL. */
export const WORLD = 10240, HRES = 4096, CELL = WORLD / HRES;
export const TILE = 64, TILES = WORLD / TILE, SLOTS_SIDE = 20, SLOTS = SLOTS_SIDE * SLOTS_SIDE;
export const TREE_H = 14, VARIANTS = 4, SECTIONS = 16, LEVELS = 8, CLUSTER = 32, FULL = SECTIONS * LEVELS * CLUSTER, MID = SECTIONS * CLUSTER;
export const SUN = (() => { const az = [0.46, -0.89], e = 15 * Math.PI / 180, l = Math.hypot(...az); return [az[0] / l * Math.cos(e), Math.sin(e), az[1] / l * Math.cos(e)]; })();
/** Draw bins: capacity in list entries, entries merged per instance, tris per entry. */
export const BINS = [
  { name: 'cluster', cap: 160000, batch: 1, tris: 128 }, { name: 'mid512', cap: 24000, batch: 1, tris: 1024 }, { name: 'mid256', cap: 48000, batch: 1, tris: 512 },
  { name: 'mid128', cap: 96000, batch: 1, tris: 256 }, { name: 'mid64', cap: 160000, batch: 1, tris: 128 }, { name: 'tier', cap: 400000, batch: 32, tris: 5 }, { name: 'tri', cap: 3200000, batch: 64, tris: 1 }];
{ let o = 0; for (const b of BINS) { b.offset = o; o += b.cap; } BINS.total = o; }
/** Most bulbs drawn per tree: near trees, then mesh bins 1 to 4. Far trees light up in their own fragment shader. */
export const BULBS = [160, 88, 64, 44, 32];
export const NEAR_CAP = 24000, CHUNK_CAP = 65535;
export const wgslConfig = /* wgsl */`
const WORLD=${WORLD}.0; const HALF=${WORLD / 2}.0; const HRES=${HRES}; const CELL=${CELL}; const TILE=${TILE}.0; const TILES=${TILES}u;
const SIDE=${SLOTS_SIDE}u; const SLOTS=${SLOTS}u; const TREE_H=${TREE_H}.0; const VARIANTS=${VARIANTS}u; const SECTIONS=${SECTIONS}u; const LEVELS=${LEVELS}u; const CLUSTER=${CLUSTER}u;
const FULL=${FULL}u; const MID=${MID}u; const SUN=vec3f(${SUN.join(',')}); const NEAR_CAP=${NEAR_CAP}u; const CHUNK_CAP=${CHUNK_CAP}u;
const BULBS=array<u32,5>(${BULBS.map(n => n + 'u').join(',')});
const BIN_OFF=array<u32,7>(${BINS.map(b => b.offset + 'u').join(',')}); const BIN_CAP=array<u32,7>(${BINS.map(b => b.cap + 'u').join(',')}); const BIN_BATCH=array<u32,7>(${BINS.map(b => b.batch + 'u').join(',')});
`;
