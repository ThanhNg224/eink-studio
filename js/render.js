// Drawing for the 400x300 black/white/red panel.
import { WIDTH, HEIGHT, batteryPercent } from './protocol.js';

export { WIDTH, HEIGHT };
export const INK = '#000000', RED = '#ff0000', PAPER = '#ffffff';
export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** The panel's display settings and readings that previews follow. Kept after a disconnect. */
export const panelLook = { battStyle: 0, timeFmt: 0, battery: null, temp: null };

/** Take over what a connected panel has reported. */
export function followPanel({ status, battStyle, timeFmt, battery, temp }) {
  if (status !== 'connected') return;
  Object.assign(panelLook, { battStyle, timeFmt });
  if (battery) panelLook.battery = battery;
  if (temp != null) panelLook.temp = temp;
}

/** The text beside the battery icon; sample values until a panel has reported one. */
export function batteryLabel() {
  const volts = panelLook.battery ?? 3;
  return panelLook.battStyle === 1 ? `${batteryPercent(volts * 1000)}%` : panelLook.battStyle === 2 ? `${volts.toFixed(1)}V` : '';
}

/** HH:MM in the panel's 12 or 24 hour format. */
export function clockText(date) {
  const hours = panelLook.timeFmt === 1 ? date.getHours() % 12 || 12 : date.getHours();
  return `${String(hours).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Changes whenever a preview would be drawn differently: settings, readings or the clock. */
export const lookKey = () => [...Object.values(panelLook), Math.floor(Date.now() / 60000)].join();

const BLACK_RGB = [0, 0, 0], WHITE_RGB = [255, 255, 255], RED_RGB = [255, 0, 0];

export function createCanvas(width = WIDTH, height = HEIGHT) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

function nearest(r, g, b) {
  if (r > 120 && r > 1.5 * g && r > 1.5 * b) return RED_RGB;
  return 0.299 * r + 0.587 * g + 0.114 * b < 128 ? BLACK_RGB : WHITE_RGB;
}

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
// [dx, dy, weight]
const KERNELS = {
  floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
  atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
};

/** Reduce ImageData to the three inks in place. method: 'floyd' | 'atkinson' | 'bayer' | 'none'. */
export function dither(image, { method = 'floyd', contrast = 1.2 } = {}) {
  const { data, width, height } = image;
  const px = Float32Array.from(data);
  for (let i = 0; i < px.length; i += 4) {
    for (let c = 0; c < 3; c++) px[i + c] = (px[i + c] - 128) * contrast + 128;
  }
  const kernel = KERNELS[method];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r = px[i], g = px[i + 1], b = px[i + 2];
      if (method === 'bayer') {
        const t = ((BAYER[(y & 7) * 8 + (x & 7)] + 0.5) / 64 - 0.5) * 128;
        r += t; g += t; b += t;
      }
      const ink = nearest(r, g, b);
      data[i] = ink[0]; data[i + 1] = ink[1]; data[i + 2] = ink[2]; data[i + 3] = 255;
      if (!kernel) continue;
      for (let c = 0; c < 3; c++) {
        const error = Math.max(-255, Math.min(255, px[i + c] - ink[c]));
        for (const [dx, dy, weight] of kernel) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && nx < width && ny < height) px[(ny * width + nx) * 4 + c] += error * weight;
        }
      }
    }
  }
  return image;
}

/** Hard 1-bit snap for drawn text and shapes: never dithered, so glyphs stay crisp. */
export function snap(ctx) {
  const { width, height } = ctx.canvas;
  ctx.putImageData(dither(ctx.getImageData(0, 0, width, height), { method: 'none', contrast: 1 }), 0, 0);
}

/** Greedy word wrap with the context's current font; the last line gets an ellipsis if text remains. */
export function wrapText(ctx, text, maxWidth, maxLines = Infinity) {
  const lines = [];
  let line = '';
  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (!line || ctx.measureText(next).width <= maxWidth) line = next;
    else { lines.push(line); line = words[i]; }
  }
  if (line) lines.push(line);
  const cut = lines.length > maxLines;
  const out = lines.slice(0, maxLines);
  return out.map((l, i) => fit(ctx, cut && i === out.length - 1 ? `${l}…` : l, maxWidth));
}

/** Shorten with an ellipsis until it fits. */
export function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text.replace(/…$/, '');
  while (s && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

/**
 * A 400×300 canvas with `image` placed in `area` in the three inks; white elsewhere.
 * A photo is cropped to fill the area and dithered. Pixel art (area.pixel) stays whole and hard-edged.
 */
export function photoBackground(image, { x, y, w, h, pixel }) {
  const { canvas, ctx } = createCanvas();
  if (pixel) {
    const fit = Math.min(w / image.width, h / image.height);
    const k = fit >= 1 ? Math.floor(fit) : fit; // whole multiples keep every art pixel the same size
    const width = Math.round(image.width * k), height = Math.round(image.height * k);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, x + Math.floor((w - width) / 2), y + Math.floor((h - height) / 2), width, height);
  } else {
    const k = Math.max(w / image.width, h / image.height);
    ctx.drawImage(image, (image.width - w / k) / 2, (image.height - h / k) / 2, w / k, h / k, x, y, w, h);
  }
  ctx.putImageData(dither(ctx.getImageData(x, y, w, h), pixel ? { method: 'none', contrast: 1 } : undefined), x, y);
  return canvas;
}

/** The whole picture, centred on a white screen and dithered. */
export function wholePicture(image) {
  const { canvas, ctx } = createCanvas();
  const k = Math.min(WIDTH / image.width, HEIGHT / image.height);
  ctx.drawImage(image, (WIDTH - image.width * k) / 2, (HEIGHT - image.height * k) / 2, image.width * k, image.height * k);
  ctx.putImageData(dither(ctx.getImageData(0, 0, WIDTH, HEIGHT)), 0, 0);
  return canvas;
}

export async function fileImage(file) {
  const url = URL.createObjectURL(file);
  try { return await loadImage(url); } finally { URL.revokeObjectURL(url); }
}

export async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** RGBA of an image at its own size, transparency kept. */
export function pixels(image) {
  const { ctx } = createCanvas(image.width, image.height);
  ctx.clearRect(0, 0, image.width, image.height);
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}
