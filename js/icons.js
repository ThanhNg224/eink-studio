// Built-in icons for the designer: 24×24 SVG paths in the panel's two inks, drawn at 40×40.

export const ICON_SIZE = 40;
const K = 'black', R = 'red';

/** [id, name, parts]; a part is [ink, path, strokeWidth?]. Without a width the path is filled. */
export const ICONS = [
  ['sun', 'Mặt trời', [[R, 'M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z'], [K, 'M12 1v3M12 20v3M1 12h3M20 12h3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1', 2.2]]],
  ['coffee', 'Cà phê', [[K, 'M4 9h12v7a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z'], [K, 'M16 11h2a3 3 0 0 1 0 6h-2', 2], [R, 'M7 2c-2 2 2 3 0 5M11 2c-2 2 2 3 0 5M15 2c-2 2 2 3 0 5', 1.8]]],
  ['fire', 'Ngọn lửa', [[R, 'M13 1c1 4-1 5-2 7c-1-1-1-2-1-3c-4 3-6 6-6 10a8 8 0 0 0 16 0c0-4-2-6-3-8c0 2-1 3-2 3c1-3 0-7-2-9z'], [K, 'M12 13c-2 2-3 3-3 5a3 3 0 0 0 6 0c0-2-1-3-3-5z']]],
  ['rocket', 'Tên lửa', [[K, 'M12 1c4 3 5 8 4 14H8C7 9 8 4 12 1z'], [R, 'M8 11l-4 5v4l4-3zM16 11l4 5v4l-4-3zM9.5 16h5l-2.5 7z'], ['white', 'M12 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4z']]],
  ['briefcase', 'Cặp đi làm', [[K, 'M2 8h20v12H2z'], [K, 'M8 8V4h8v4', 2.2], [R, 'M10 12h4v4h-4z']]],
  ['heart', 'Trái tim', [[R, 'M12 21C5 16 2 12 2 8a5 5 0 0 1 10-1a5 5 0 0 1 10 1c0 4-3 8-10 13z']]],
  ['star', 'Ngôi sao', [[R, 'M12 1l3.2 7 7.8.8-5.8 5.2 1.6 7.6L12 17.8 5.2 21.6l1.6-7.6L1 8.8 8.8 8z']]],
  ['smile', 'Mặt cười', [[K, 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z', 2.2], [K, 'M8.5 8a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2zM15.5 8a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z'], [R, 'M7 14c2 4 8 4 10 0', 2.2]]],
  ['bolt', 'Tia sét', [[R, 'M14 1L4 14h7l-2 9 11-14h-7z']]],
  ['leaf', 'Chiếc lá', [[K, 'M21 3C9 3 3 8 3 15c0 3 2 6 6 6c8 0 12-7 12-18z'], ['white', 'M5 20C8 14 12 10 17 7', 1.8]]],
  ['music', 'Nốt nhạc', [[K, 'M9 5l12-3v4L9 9z'], [K, 'M9 6v12M21 4v12', 2], [R, 'M6 15a3.5 3 0 1 0 0 6a3.5 3 0 1 0 0-6zM18 13a3.5 3 0 1 0 0 6a3.5 3 0 1 0 0-6z']]],
  ['cat', 'Mèo', [[K, 'M3 3l6 4h6l6-4v11a9 8 0 0 1-18 0z'], ['white', 'M8 11a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6zM16 11a1.8 1.8 0 1 0 0 3.6a1.8 1.8 0 1 0 0-3.6z'], [R, 'M10.5 16h3L12 18z']]],
].map(([id, name, parts]) => ({ id, name, parts }));

/** A new 40×40 canvas with a transparent background. */
export function drawIcon(id) {
  const { parts } = ICONS.find(i => i.id === id);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ICON_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(ICON_SIZE / 24, ICON_SIZE / 24);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const [ink, d, width] of parts) {
    const color = ink === R ? '#f00' : ink === K ? '#000' : '#fff';
    if (width) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(new Path2D(d)); }
    else { ctx.fillStyle = color; ctx.fill(new Path2D(d)); }
  }
  return canvas;
}
