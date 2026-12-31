export type ViewportRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/**
 * Computes exact pixel overlap area between two viewport-relative rectangles.
 * Returns 0 when the rectangles do not intersect.
 */
export function computeRectOverlapArea(a: ViewportRect, b: ViewportRect): number {
  const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return overlapX * overlapY;
}

/**
 * Returns true if `target` overlaps `floating` (expanded by `marginPx` on all
 * sides) and `target` is actually visible inside the viewport.
 */
export function rectsOverlapWithMargin(
  floating: ViewportRect,
  target: ViewportRect,
  viewport: { width: number; height: number },
  marginPx = 8,
): boolean {
  if (target.right <= target.left || target.bottom <= target.top) return false;
  // Ignore elements completely outside the viewport
  if (target.bottom <= 0 || target.top >= viewport.height) return false;
  if (target.right <= 0 || target.left >= viewport.width) return false;

  const expanded: ViewportRect = {
    left: floating.left - marginPx,
    top: floating.top - marginPx,
    right: floating.right + marginPx,
    bottom: floating.bottom + marginPx,
  };
  return computeRectOverlapArea(expanded, target) > 0;
}

/**
 * Computes the reserved viewport bounding box where the bottom-right floating
 * trigger pill sits, so collision detection remains stable even while the
 * trigger is hidden to avoid an overlapping purchase button.
 */
export function computeFloatingTriggerZone(
  viewport: { width: number; height: number },
  triggerSize: { width: number; height: number },
  inset: { right: number; bottom: number },
): ViewportRect {
  const right = Math.max(0, viewport.width - inset.right);
  const bottom = Math.max(0, viewport.height - inset.bottom);
  return {
    left: Math.max(0, right - triggerSize.width),
    top: Math.max(0, bottom - triggerSize.height),
    right,
    bottom,
  };
}
