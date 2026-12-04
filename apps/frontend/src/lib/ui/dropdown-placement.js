// Geometry for page-rendered listboxes. Keeping this separate from the React component makes the small-screen,
// edge-of-viewport, and modal-boundary behaviour easy to verify without a browser layout engine.
const GUTTER = 8;
const GAP = 4;
const PREFERRED_MAX_HEIGHT = 256;
const MIN_USABLE_HEIGHT = 160;

/**
 * Return fixed-position listbox coordinates that stay inside the viewport and, when supplied, its modal panel.
 * `rect` and `boundary` are DOMRect-shaped values. The menu shares the field's width by default, can request a
 * wider minimum for an ordinary page filter, but never leaks past a modal or the screen.
 */
export function dropdownPlacement({ rect, viewportWidth, viewportHeight, boundary, listMinWidth = 0 }) {
  const hasBoundary = Number.isFinite(Number(boundary?.left)) && Number.isFinite(Number(boundary?.right));
  const boundaryLeft = hasBoundary ? Math.max(GUTTER, Number(boundary.left) + GUTTER) : GUTTER;
  const boundaryRight = hasBoundary ? Math.min(viewportWidth - GUTTER, Number(boundary.right) - GUTTER) : viewportWidth - GUTTER;
  const availableWidth = Math.max(0, boundaryRight - boundaryLeft);
  const width = Math.min(Math.max(Number(rect.width) || 0, listMinWidth), availableWidth);
  const left = Math.max(boundaryLeft, Math.min(Number(rect.left) || 0, boundaryRight - width));
  const below = Math.max(0, viewportHeight - Number(rect.bottom) - GUTTER - GAP);
  const above = Math.max(0, Number(rect.top) - GUTTER - GAP);
  const up = below < MIN_USABLE_HEIGHT && above > below;
  const maxHeight = Math.min(PREFERRED_MAX_HEIGHT, up ? above : below);

  return {
    left,
    width,
    maxHeight,
    ...(up ? { bottom: viewportHeight - Number(rect.top) + GAP } : { top: Number(rect.bottom) + GAP }),
  };
}
