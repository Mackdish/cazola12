/** Pure rules for default anchor ads; see default-anchors.server.ts. */

export const DEFAULT_ANCHORS = {
  mobile_sticky: { label: "Mobile anchor", format: "320x50", width: 320, height: 50 },
  desktop_anchor: { label: "Desktop anchor", format: "728x90", width: 728, height: 90 },
} as const;

export type DefaultAnchorKey = keyof typeof DEFAULT_ANCHORS;

/**
 * Anchor placements a website doesn't have a row for yet. Any existing row,
 * enabled or not, counts: a publisher's "off" choice is never overridden.
 */
export function missingDefaultAnchors(existingKeys: readonly string[]): DefaultAnchorKey[] {
  const have = new Set(existingKeys);
  return (Object.keys(DEFAULT_ANCHORS) as DefaultAnchorKey[]).filter((key) => !have.has(key));
}
