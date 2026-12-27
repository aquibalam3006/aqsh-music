/**
 * Mouse state shared by the hero's motion hooks: written by useArtworkHover
 * from pointer events, read every frame by useFloatingArtwork. A plain mutable
 * object in a ref, so pointer movement never causes a React render.
 */
export type PointerState = {
  /** Target pointer position, -1 (left / top) to 1 (right / bottom); 0 when the mouse is away. */
  x: number;
  y: number;
  /** Index of the artwork under the mouse, or -1. */
  hover: number;
};

export const createPointerState = (): PointerState => ({ x: 0, y: 0, hover: -1 });
