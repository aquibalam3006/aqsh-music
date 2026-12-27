/**
 * Collage state shared between the hero's motion hooks: written by
 * useCollageSphere every frame the sphere turns, read by useFloatingArtwork.
 * A mutable object in a ref, so rotation never causes a React render.
 */
export type SceneState = {
  /** Per artwork: 0 at the back of the sphere, 1 at the front. */
  depth: number[];
  /** The dominant artwork (the selection). */
  current: number;
};

export const createSceneState = (count: number, current: number): SceneState => ({
  depth: Array.from({ length: count }, () => 0.5),
  current,
});
