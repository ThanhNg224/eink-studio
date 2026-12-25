// Pure helpers for the picture screen: crop geometry and tone adjustment.

export const MAX_ZOOM = 6;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Where the (rotated) picture lands on a width x height frame.
 * view: { turns: 0-3, fit: boolean, zoom, x, y } with x/y = offset of the picture centre from the frame centre.
 * Returns the clamped zoom/x/y, the draw scale and the covered rectangle.
 */
export function place(sourceWidth, sourceHeight, view, width = 400, height = 300) {
  const [rw, rh] = view.turns % 2 ? [sourceHeight, sourceWidth] : [sourceWidth, sourceHeight];
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const scale = (view.fit ? Math.min : Math.max)(width / rw, height / rh) * zoom;
  const w = rw * scale, h = rh * scale;
  // Larger than the frame: no gap may open. Smaller: it stays inside the frame.
  const maxX = Math.abs(w - width) / 2, maxY = Math.abs(h - height) / 2;
  const x = clamp(view.x, -maxX, maxX) + 0, y = clamp(view.y, -maxY, maxY) + 0;
  return { zoom, x, y, scale, rect: { left: (width - w) / 2 + x, top: (height - h) / 2 + y, width: w, height: h } };
}

/** Zoom while keeping the point (px, py), relative to the frame centre, over the same spot of the picture. */
export function zoomAt(view, zoom, px = 0, py = 0) {
  const next = clamp(zoom, 1, MAX_ZOOM);
  const k = next / view.zoom;
  return { ...view, zoom: next, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
}

/** Brightness shift in place; gray drops colour so dithering cannot produce red. */
export function adjust(data, { brightness = 0, gray = false } = {}) {
  if (!brightness && !gray) return data;
  for (let i = 0; i < data.length; i += 4) {
    if (gray) data[i] = data[i + 1] = data[i + 2] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    data[i] += brightness;
    data[i + 1] += brightness;
    data[i + 2] += brightness;
  }
  return data;
}
