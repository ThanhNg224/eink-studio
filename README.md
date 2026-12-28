# E-ink Studio

Web app for a 4.2" 400×300 black/white/red e-ink panel (BLE name `DIY-4_2-…`, firmware v3.3). Vietnamese UI.

**Open:** https://thanhng224.github.io/eink-studio/

![E-ink Studio](icons/og.png)

1. Turn on Bluetooth, open the page in Chrome (macOS or Android), press «Kết nối màn» and pick the panel.
2. Tap a template or a built-in layout to send it. The panel takes about 30 seconds to redraw.
3. Tap one of your two designs (or «Đổi chữ, ảnh» while it is showing) to change its lines or picture and keep the layout. The panel redraws only when something is new. Only designs saved in this browser at this address can be changed.

GitHub Pages serves the `main` branch as is, so a push deploys.

On Android, Chrome's menu › «Add to Home screen» installs it as an app.

Static files, no build step, no dependencies. Needs Web Bluetooth: Chrome on macOS or Android (not Safari).

```bash
npm start      # http://127.0.0.1:8173
npm test
```

- Pixel art for «Pixel art và giờ»: PNG in `#000000`, `#FFFFFF`, `#FF0000`, drawn at 44×75 or 88×150 (scaled 4× or 2× without smoothing). Sample: `samples/meo-pixel-44x75.png`.
- `?mock` runs against a fake panel; add `&locked` for an unactivated one.
- Protocol notes: `docs/protocol.md`, reverse-engineered from the vendor's web tool. Not an official spec.
- Weather comes from [Open-Meteo](https://open-meteo.com); it is the only outside service called.
- Everything else (notes, to-dos, timetable, designs) stays in the browser; export/import under «Thiết bị».

Layout: `js/protocol.js` (bytes), `js/device.js` (session), `js/ble.js` (transport), `js/widgets.js` (designer widgets and templates), `js/screens/` (one file per screen).
