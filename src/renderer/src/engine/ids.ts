/** Unique-enough id generators for editor document nodes (clips and tracks). */
export const newClipId = (): string => `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
export const newTrackId = (): string => `track-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
