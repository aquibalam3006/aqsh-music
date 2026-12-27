/**
 * Floating collage geometry.
 *
 * Artworks sit on a sphere (golden-angle distribution) viewed by a perspective
 * camera. The selected artwork is rotated to the front of the sphere, where
 * depth-based scaling makes it the dominant image; the rest shrink with
 * distance. Everything is projected to 2D once, so the hero renders as plain
 * positioned elements: no WebGL and no animation loop.
 *
 * Output units are fractions of a single length `L`, which the stylesheet
 * defines as `max(100dvh, 100vw / ZOOM_ASPECT)`. This keeps the layout
 * independent of viewport size, and identical on server and client.
 */

export type Vec3 = { x: number; y: number; z: number };

const SPHERE_RADIUS = 5;
const CAMERA_Z = 11;
const FOV_DEG = 55;
/** Wider than this aspect ratio, the view zooms in instead of spreading out. */
export const ZOOM_ASPECT = 1.46;
/** Largest tile height as a fraction of L; tiles are drawn at this size and scaled down. */
export const TILE_BASE = 0.3;

const HALF_FOV_TAN = Math.tan(((FOV_DEG / 2) * Math.PI) / 180);
/** Unit vector toward the camera: a point rotated here is the dominant, centred artwork. */
export const FRONT: Vec3 = { x: 0, y: 0, z: 1 };

export type Placement = {
  /** Horizontal offset of the tile centre from the stage centre, in L. */
  x: number;
  /** Vertical offset of the tile centre from the stage centre, in L (down is positive). */
  y: number;
  /** Scale applied to a tile drawn at TILE_BASE height. */
  scale: number;
  /** Stacking order: nearer tiles are drawn on top. */
  z: number;
};

/** Point i of n on the sphere, with a small deterministic jitter so it reads organic, not gridded. */
function spherePoint(i: number, n: number, jitter = 0.35): Vec3 {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const y = n > 1 ? 1 - (i / (n - 1)) * 2 : 0;
  const theta = golden * i + Math.sin(i * 12.9898) * jitter * 0.5;
  const phi = Math.acos(y) + Math.cos(i * 7.233) * jitter * 0.25;
  return {
    x: SPHERE_RADIUS * Math.sin(phi) * Math.cos(theta),
    y: SPHERE_RADIUS * Math.cos(phi),
    z: SPHERE_RADIUS * Math.sin(phi) * Math.sin(theta),
  };
}

/** Per-artwork base size, varied so equal-depth tiles still differ. */
function baseScale(i: number): number {
  return 0.46 + (Math.sin(i * 8.17) + 1) * 0.09;
}

/** Back half of the sphere stays at base size; the front half grows toward the camera. */
function depthScale(base: number, z: number): number {
  const depth = (z + SPHERE_RADIUS) / (2 * SPHERE_RADIUS);
  const o = Math.max(0, (depth - 0.45) / 0.55) ** 0.85;
  return (base * (1 + o * 0.72) + o * 0.24) * (1 + o * 0.38);
}

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const normalize = (v: Vec3): Vec3 => {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
};

/** Shortest rotation taking unit vector `from` onto `to`, as a function (Rodrigues' formula). */
function rotationBetween(from: Vec3, to: Vec3): (v: Vec3) => Vec3 {
  const cos = Math.min(1, Math.max(-1, dot(from, to)));
  if (cos > 1 - 1e-9) return (v) => v;
  const axis =
    cos < -1 + 1e-9
      ? { x: 1, y: 0, z: 0 } // opposite vectors: any perpendicular axis works
      : normalize(cross(from, to));
  const sin = Math.sqrt(1 - cos * cos);
  return (v) => {
    const k = cross(axis, v);
    const d = dot(axis, v) * (1 - cos);
    return {
      x: v.x * cos + k.x * sin + axis.x * d,
      y: v.y * cos + k.y * sin + axis.y * d,
      z: v.z * cos + k.z * sin + axis.z * d,
    };
  };
}

/** Round so server and client produce identical style strings. */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** The `count` artwork positions on the sphere, before any rotation (radius SPHERE_RADIUS). */
export function spherePoints(count: number): Vec3[] {
  return Array.from({ length: count }, (_, i) => spherePoint(i, count));
}

/** Depth of a rotated point: 0 at the back of the sphere, 1 at the front. */
export const depthOf = (p: Vec3) => (p.z + SPHERE_RADIUS) / (2 * SPHERE_RADIUS);

/** Perspective projection of artwork `i`, already rotated to `p`, to a 2D placement. */
export function project(p: Vec3, i: number): Placement {
  const distance = CAMERA_Z - p.z;
  // Fraction of L per world unit at this distance (L = visible height at zoom 1).
  const perUnit = 1 / (2 * distance * HALF_FOV_TAN);
  const height = depthScale(baseScale(i), p.z) * perUnit;
  return {
    x: r4(p.x * perUnit),
    y: r4(-p.y * perUnit),
    scale: r4(height / TILE_BASE),
    z: Math.round((p.z + SPHERE_RADIUS) * 10),
  };
}

/**
 * 2D placement of `count` tiles with tile `selected` brought to the front.
 * Server render and first frame; afterwards useCollageSphere rotates the same
 * sphere continuously with the same projection.
 */
export function layoutCollage(count: number, selected: number): Placement[] {
  const points = spherePoints(count);
  if (count === 0) return [];
  const rotate = rotationBetween(normalize(points[selected] ?? points[0]), FRONT);
  return points.map((point, i) => project(rotate(point), i));
}
