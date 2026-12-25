# BLE protocol: 4.2" 400×300 black/white/red e-ink (DIY-4_2-xxxx, firmware v3.3)

Interoperability notes for writing our own client for our own device.

- **Source:** public web tool `https://elink-config.github.io/?debug=true&app=4_2`, scripts `?v=20261225a`, read on 2026-12-25.
- **Nothing here was verified against the physical device.** Facts come from what the web client sends and parses, and from its comments.
- **Markers:** *(inferred)* = deduced, not stated by the code. **UNKNOWN** = could not be determined.
- Numbers are decimal unless written `0x..` or shown as hex byte strings. Multi-byte integers: endianness is stated per field (it is not uniform).

## 1. GATT

| Item | Value |
|---|---|
| Advertised name | `DIY-4_2-xxxx` (filter on prefix `DIY-4_2-`; `DIY-4_2C-` is 4-colour, `DIY-4_2R-` is a book reader) |
| Service | `62750001-d828-918d-fb46-b6c11c675aec` |
| Command + notify characteristic | `62750002-d828-918d-fb46-b6c11c675aec` |
| Version characteristic (read) | `62750003-d828-918d-fb46-b6c11c675aec`, 1 byte (`APP_VERSION`; client assumes `0x15` if the read fails, treats `< 0x16` as very old) |

### Writes

- Every command is one write to `...0002`: `[opcode][payload...]`.
- All writes use **write with response**, except some image packets (below).
- Writes are strictly serialised. Never interleave another command into a multi-packet transfer (image, icon, layout, timetable, asset).
- Client-side write timeout: 8 s, then the write is treated as failed.

### MTU

Web Bluetooth does not expose the MTU. The device reports it with the notification `mtu=<n>` after `INIT` (`0x01`). The client uses `n` as the **maximum write length** (image packets are exactly `n` bytes). Default before the notification: 20. Maximum: ATT MTU 247, so `n` ≤ 244 *(from a client comment)*. Do not start a bulk transfer until `mtu=` has arrived.

### Chunk sizes

| Transfer | Data bytes per packet | Packet length | Write type |
|---|---|---|---|
| Image `0x30` | `mtu − 2` | `mtu` | mixed |
| Icon `0x25` | `max(16, mtu − 5)` | first `5 + chunk`, next `1 + chunk` | response |
| Layout `0x24` | `max(32, mtu − 10)` | `5 + chunk` | response |
| Timetable `0x2D` | `max(16, mtu − 6)` | `2 + chunk` | response |
| Asset `0x2C` | `max(16, mtu − 4)` | `2 + chunk` | response |

### Image write-without-response pacing and retry

Per plane (counters reset for each plane), with `N = 4` ("interleaved count"):

```
noReply = 0
for k, packet in packets:
    useResponse = k < 8 or noReply <= 0
    ok = write(packet, useResponse)
    if not ok: sleep 250 ms; ok = write(packet, response)
    if not ok: sleep 500 ms; ok = write(packet, response)
    if not ok: abort the whole image (do not commit, do not refresh)
    noReply = N if useResponse else noReply - 1
```

Result: 8 packets with response, then repeating 4 without + 1 with. Only image packets are retried.

## 2. Connect and notifications

### Sequence

1. `requestDevice` with `namePrefix` filter and the service in `optionalServices`.
2. GATT connect, up to 3 attempts (before attempt k>1: disconnect, wait `500·k` ms).
3. Get service, characteristic `...0002`; optionally read `...0003`.
4. **Add the notification listener first**, then `stopNotifications()` (ignore errors), then `startNotifications()`. Writing the CCCD triggers the status burst.
5. Write `01` (`INIT`).
6. Up to 3 times, until both `fw=` and the config block have arrived: wait 1.2 s; write `2e` (`INFO`, resend status, fw ≥ 2.4); wait 300 ms; if still missing, stop/start notifications again.

### Telling text from binary

A packet is **text** if length is 3..64, an `=` occurs within the first 8 bytes, everything before it is ASCII letters, and everything after is printable ASCII (`0x20..0x7E`). Otherwise, if length ≥ 12, it is the **config block**. Do not rely on order: the config block is dropped when the MTU is still 23, and `fw=` (sent last in the burst) is sometimes lost.

### Text notifications

| Message | Meaning |
|---|---|
| `fw=v3.3` | Firmware version. Gates features. |
| `mac=<12 hex>` | Device MAC, used for activation. |
| `act=on` / `act=off` | Activated / locked. |
| `act=ok` / `act=err` | Reply to the activation command. |
| `env=<tempC>,<mV>` | Panel temperature (last redraw) and battery millivolts. Sent once in the connect burst (v3.3). |
| `t=<seconds>` | Device clock: **local-time** epoch (UTC epoch + zone offset). `< 1738281600` means never synced. To show as UTC epoch: subtract the zone offset. |
| `mtu=<n>` | Max write length (see §1). |
| `img=rdy` / `img=err` | Reply to slot open. |
| `tkb=rdy` / `tkb=done` / `tkb=err` | Timetable transfer (§6). |
| `layout=<widget count>` | Layout accepted (§7). |
| `icon=done` | Icon accepted (§7). |
| `note=<byte count>` | Note accepted. |
| `asset=none` / `asset=rdy` / `asset=err` / `asset=<...>` | Flash data blob state (§8). |
| `slots=`, `bgslots=` | **UNKNOWN.** The web tool does not parse them; it reads the slot mask from the config block. |
| `rst=` | **UNKNOWN** (only mentioned in a comment about another model). |

Relative order of `mac=`, `act=`, `env=`, `t=` within the burst: **UNKNOWN**.

Battery percent used by the client (piecewise linear): mV `2400,2500,2600,2700,2800,2900,3000,3100` → % `0,10,22,38,56,72,87,100`, clamped.

### Binary config block (about 220–224 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | pin MOSI (high nibble = port, low nibble = pin) |
| 1 | 1 | pin SCLK |
| 2 | 1 | pin CS |
| 3 | 1 | pin DC |
| 4 | 1 | pin RST |
| 5 | 1 | pin BUSY |
| 6 | 1 | pin BS (`0xFF` = none) |
| 7 | 1 | panel driver: `0x02` = 3-colour SSD1619, `0x04` = black/white SSD1619 |
| 8–9 | 2 | **UNKNOWN** |
| 10 | 1 | pin EN |
| 11 | 1 | current display mode (wire number, §4; 0 = picture) |
| 12–204 | 193 | **UNKNOWN**. A 192-byte note field lives here; probably 12–203 *(inferred)* |
| 205 | 1 | hourly full refresh: 0 = off, anything else (incl. `0xFF`) = on. Very old firmware: offset 109 |
| 206–207 | 2 | **UNKNOWN** |
| 208–211 | 4 | u32 activation field (not read by the client; position from a comment) |
| 212 | 1 | picture auto-cycle: 1 = on |
| 213 | 1 | auto-cycle interval code (§5) |
| 214 | 1 | filled-slot mask: bits 0–4 = picture slots 1–5, bits 5–6 = backgrounds of design 1/2. Treat `> 0x7F` as 0 |
| 215 | 1 | picture slot currently shown (valid if < 5) |
| 216 | 1 | dark boost: 1 = on |
| 217 | 1 | battery style: 0 icon, 1 percent, 2 voltage (valid if ≤ 2) |
| 218 | 1 | time format: 0 = 24 h, 1 = 12 h (valid if ≤ 1) |
| 219+ | | **UNKNOWN** |

Default pin string shown by the client: `06 00 21 05 07 20 ff 23` = bytes 0–6 then byte 10: MOSI P0_6, SCLK P0_0, CS P2_1, DC P0_5, RST P0_7, BUSY P2_0, BS none, EN P2_3. Setting pins/driver is `00 <those 8 bytes>` then `01 <driver>`. There is no need to send it for normal use; wrong values can stop the display working.

## 3. Activation (`act=off`)

A locked device refuses every command except `0x26`.

- Key: a 128-byte RSA signature of the device's MAC, issued by the seller. The algorithm details and public key are **UNKNOWN**; a client only forwards the key.
- User input accepted: 256 hex characters, or 258 starting with `26`; any non-hex characters (spaces, newlines, colons) are stripped.
- Send one write with response: `26 <128 key bytes>` (129 bytes).
- Reply within 4 s: notification `act=ok` (stored permanently) or `act=err`. No reply counts as failure.
- The client treats "no `act=` seen within 2.5 s of connecting" as not locked.

## 4. Commands

### Command list

| Bytes | Meaning |
|---|---|
| `00 <pins>` | set pins |
| `01 [driver]` | init panel; device answers `mtu=` |
| `02` | clear screen |
| `05` | refresh the panel |
| `20 ...` | set time + mode |
| `22 <utf8>` | note text |
| `23 <v>` | hourly full refresh |
| `24 ...` | custom layout (§7) |
| `25 ...` | custom icon (§7) |
| `26 <key>` | activate (§3) |
| `27 ...` | picture slots (§5) |
| `28 <0/1>` | dark boost |
| `29 <0/1/2>` | battery style |
| `2a <0/1>` | time format |
| `2b <0..3>` | legacy layout background; **not used on v3.3** (§7) |
| `2c ...` | flash data blob (§8) |
| `2d ...` | timetable (§6) |
| `2e` | resend status (`fw/mac/act/config`) |
| `2f 52 53 54 5a` | factory reset: erases config, layouts, icons, timetable, pictures; keeps activation; device reboots and disconnects |
| `30 ...` | image data (§5) |

Also defined by the client but not needed (do not send): `03`/`04` raw panel command/data, `06` panel sleep, `90` set config, `91` system reset, `92` system sleep, `99` erase config, `a0`–`a4` firmware update (out of scope).

### Time sync / mode switch `0x20`

```
20 | ts (u32 BIG-endian) | tz (i8, whole hours) | mode (u8)
```

- `ts` = **UTC** Unix seconds + 10 (lead for transfer and first render).
- `tz` = −(JS `getTimezoneOffset()`)/60, truncated toward zero. UTC+7 → `07`, UTC−5 → `fb`, UTC+5:30 and +5:45 → `05`, UTC−3:30 → `fd`.
- The device keeps local time = `ts + tz·3600` *(inferred from how `t=` is read)*. **The web tool therefore loses the 30/45-minute part** in such zones. Our client can compensate *(inferred, untested)*: `tz = trunc(off/3600)`, `ts = utc + (off − tz·3600) + 10`, where `off` is the zone offset in seconds.
- There is **no separate mode command**: switching layout sends this same packet with the new mode. It always redraws; in picture mode (0) the shown picture is replaced.
- Accepted `tz` range: **UNKNOWN**.

### Modes on firmware v3.3

Since BWR v2.4 the wire number equals the gallery number. (Older firmware uses a different numbering; not needed here.) Refresh column is the client's label: "minute" = updates every minute, "daily" = at 00:00.

| Mode | Vietnamese name | Refresh | v3.3 |
|---|---|---|---|
| 0 | Ảnh (picture slots) | auto-cycle only | yes |
| 1 | Lịch tháng | daily | yes |
| 2 | Đồng hồ + Lịch | minute | yes |
| 3 | Lịch để bàn (đỏ) | minute | yes |
| 4 | Lịch VN (Can Chi) | daily | yes |
| 5 | Đồng hồ số | minute | yes |
| 6 | Đồng hồ kim | minute | yes |
| 7 | Lịch bloc | daily | yes |
| 8 | Lịch tuần | minute | yes |
| 9 | Giờ + lịch tháng | minute | yes |
| 10 | Kim + thẻ ngày | minute | yes |
| 11 | Tối giản | daily | yes |
| 12 | Lịch vạn niên | daily | yes |
| 13 | Lịch dương + âm | minute | yes |
| 14 | Hai tháng | daily | yes |
| 15 | Lịch cả năm | daily | yes |
| 16 | Nhiệt kế | minute | yes |
| 17 | Ghi chú | minute | yes |
| 18 | Núi tuyết 8-bit | daily | **removed** (≥ 3.1) |
| 19 | Hoàng hôn 8-bit | minute | yes |
| 20 | Khủng long 8-bit | daily | **removed** (≥ 3.1) |
| 21 | Thành phố 8-bit | minute | yes |
| 22 | Tự thiết kế 1 | minute | yes |
| 23 | Tự thiết kế 2 | minute | yes |
| 24 | Thời khóa biểu | daily (header clock updates each minute) | yes |

What the device does if sent 18 or 20: **UNKNOWN**.

### Settings

| Command | Values | Notes |
|---|---|---|
| Note `22 <utf8>` | 0..190 bytes; `22` alone clears | Reply `note=<n>`. Device switches to mode 17 and draws after ~25 s. (The web tool highlights 19 here, a stale old number.) |
| Clear screen `02` | | Do not send other commands until the redraw ends. |
| Hourly full `23 v` | 1 = full refresh every hour in clock modes, 0 = only at 00:00 | |
| Dark boost `28 v` | 0/1 | Redraws at once; full refresh slower (forces 0 °C waveform). |
| Battery style `29 v` | 0 icon only, 1 percent, 2 voltage | Redraws at once. |
| Time format `2a v` | 0 = 24 h, 1 = 12 h | Redraws at once. |
| Info `2e` | | |

## 5. Picture transfer (3-colour)

### Pixel format

- Canvas **400 × 300**, landscape, row-major from top-left, no rotation or mirroring in packing.
- Two 1-bit planes, each `ceil(400/8) × 300 = 15000` bytes. **Black/white plane first, then red plane.**
- **MSB = leftmost pixel.**
- Black/white plane: `1` = white, `0` = black. `bit = round(0.299R + 0.587G + 0.114B) >= 140`.
- Red plane: `0` = **red**, `1` = not red. `red = R > 160 and R > G and R > B`.
- So: white = (1,1), black = (0,1), red = (0,0) for pure `#FF0000`. A red-plane 0 wins over the black/white bit.
- Unused padding bits (widths not divisible by 8) come out as 0; irrelevant at 400 px.

Palette used when dithering: black `0,0,0`, white `255,255,255`, red `255,0,0`. Nearest colour in 3-colour mode (no Lab distance): red if `R > 120 and R > 1.5G and R > 1.5B`, else black if luminance `< 128`, else white. Offered dithers: Floyd–Steinberg (default, strength 1.0), Atkinson, Stucki, Jarvis, 8×8 Bayer, none; default contrast 1.2.

### Image packet `0x30`

```
30 | flag | plane bytes (mtu − 2)
```

| Plane | First packet flag | Later packets flag |
|---|---|---|
| black/white | `0x0F` | `0xFF` |
| red | `0x00` | `0xF0` |

### Slot commands `0x27`

| Bytes | Meaning |
|---|---|
| `27 01 <slot>` | open: erases 32 KB of flash (0.5–1.5 s); wait `img=rdy` |
| `27 02` | commit the open slot (no slot byte) |
| `27 03 <auto> <interval>` | auto-cycle off/on + interval |
| `27 04 <slot>` | delete a slot (client uses it to remove a layout background) |
| `27 05 <slot>` | show a stored picture; device switches to picture mode (fw ≥ 3.0) |

Slot index: 0–4 = pictures 1–5; 5 and 6 = backgrounds of custom design 1 and 2.

Interval byte: `1`, `12`, `24` = hours; `15`, `30`, `45` = minutes (`40` = a v2.8 value). Auto-cycle needs ≥ 2 filled picture slots, visits only filled ones, and switches on multiples of the period in device local time (aligned to 00:00); changing it restarts the count. Cycling only happens in picture mode.

### Send sequence

1. `01` → wait `mtu=` (≤ 1.5 s).
2. `27 01 <slot>` → wait `img=rdy` (≤ 8 s). **Send nothing until it arrives**; streaming during the erase exhausts the device's BLE heap and resets it. `img=err` or timeout: abort.
3. Black/white plane packets.
4. Red plane packets.
5. `27 02` (only if all packets succeeded).
6. `05` (refresh). The panel takes about 30 s; no completion notification is known. Do not send commands or cut power meanwhile.

With `mtu = 244`: 62 packets per plane (61 × 244 bytes + 1 × 240), 128 writes in total.

## 6. Timetable `0x2D`

### Model and limits

- 2 sessions (morning `SÁNG`, afternoon `CHIỀU`) × 5 periods × 7 days (Mon..Sun = `T2..T7, CN`).
- Flags: bit 0 = six-day layout (hide Sunday), bit 1 = show title bar.
- Max characters per cell: **7** (7 days) or **8** (6 days). The device font is 8 px per character. The client counts UTF-16 units, so send NFC text *(inferred that NFD would not render correctly)*.
- Rows used per session = index of the last non-empty visible row + 1 (0..5). At least one row in total.

### Data: always 1960 bytes

70 fixed cells of 28 bytes, UTF-8, NUL-padded (≤ 27 bytes of text). Offset = `((session·5 + period)·7 + day)·28`, zero-based. In six-day layout the Sunday cells are sent empty.

### Transfer

1. `2d 00 <flags> <rows_am> <rows_pm>` (no data) → wait `tkb=rdy` (≤ 6 s; device erases a flash sector; sending data early can reset it).
2. `2d 01 <data>` repeated, `max(16, mtu − 6)` data bytes each.
3. Wait `tkb=done` (≤ 8 s). The device stores it, switches to **mode 24** and redraws after ~25 s.

`tkb=err` = failure (causes **UNKNOWN**).

For preview: title bar 24 px (only if flag bit 1), weekday row 22 px, one 16 px band per non-empty session, row height `floor((298 − gridTop − bands·16) / (rows_am + rows_pm))`; today's column is framed in red.

## 7. Custom designer (modes 22 and 23)

Two independent designs, index `d` = 0 or 1, each with its own layout, icon and background.

### Upload order

1. Background (optional): send a normal picture (§5) to slot `5 + d`, or remove it with `27 04 (5+d)`. (`2b` is for firmware older than 2.4.)
2. Icon (only if the layout contains widget type 10).
3. Layout. The device then switches to mode `22 + d` and redraws after ~30 s.

### Layout buffer (firmware ≥ 3.1 format): 450 bytes

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | widget count (≤ 20) |
| 1 | 1 | frame: 0 none, 1 single border, 2 double border |
| 2 | 160 | 20 records × 8 bytes; unused records are zero |
| 162 | 288 | 6 text fields × 48 bytes, UTF-8, NUL-padded, ≤ 47 bytes each (Chữ 1..6) |

Record: `type u8 | size u8 | flags u8 | param u8 | x i16 LE | y i16 LE`.

Flags: bits 0–1 colour (0 black, 1 red, 2 white, for text on a filled block); bits 2–3 alignment (0 left, 1 centre, 2 right); `0x10` filled (boxes); `0x20` bold.

Coordinates: `y` = top edge; `x` = left edge, centre or right edge according to alignment. Types 23 and 24 are centred on `x` regardless of alignment *(stated for 23; inferred from the preview and built-in seeds for 24)*. The client keeps the box inside 0..400 × 0..300 and draws in record order.

Minute-updating widgets (types 1, 2, 4, 32) are forced to black even if red is selected (partial refresh cannot change red).

Older formats (not needed for v3.3): 158 bytes (10 × 6-byte records + 2 texts, single write) and 350 bytes (10 × 6 + 6 texts). The device distinguishes them by length.

### Layout transfer

```
24 F0 <d> <offset u16 LE> <data ...>     repeat, data = max(32, mtu − 10) bytes
24 F1 <d> <total length u16 LE>          commit (450 = c2 01)
```

Reply `layout=<count>`.

### Icon

1-bit, MSB first, row stride `ceil(w/8)`. Black plane: **1 = black** (opposite of the picture plane). Optional red plane: **1 = red**, appended after the black plane.

```
25 03 <d> <w> <h> <planes 1|2> <data ...>   first packet
25 01 <data ...>                            following packets
```

Limits: `8 + planes·ceil(w/8)·h ≤ 4096` (one flash sector); `w, h ≤ 176` (the client's file picker limits to 128 and thresholds `luminance < 140` and alpha > 127 = black). Reply `icon=done`. Cancel/timeout behaviour: **UNKNOWN**.

### Size byte

`0..2` = three legacy steps. `≥ 3` = free size in sixteenths of step 0 (16 = 1.0×). Bitmap items only scale by whole factors: `k = clamp(round(size/16), 1, 3)` (legacy 0 → 1×, 1/2 → 2×; icon legacy 0/1/2 → 1×/2×/3×). Two-dimensional items: `size` = width/4, `param` = height/4. Formulas below are from the web preview, which states it mirrors the firmware.

### Widgets

| Type | Name | What it draws | Box (px) | Size values |
|---|---|---|---|---|
| 1 | Đồng hồ số | 7-segment HH:MM | `(46c+8) × (20c+4)`; `c = clamp(round((size+4)/8),1,8)`, legacy c = 2/3/4 | 8..64 step 8 |
| 2 | Đồng hồ kim | analog clock | `2r × 2r`; `r = clamp(round(40·size/16),12,150)`, legacy 40/60/85 | 5..60 |
| 3 | Pin | battery icon + value | 88 × 14 | fixed (seeds use 16) |
| 4 | Nhiệt độ | `28°C` | `50k × 16k` | 16/32/48 |
| 5 | Ngày tháng | weekday, dd/mm/yyyy | `min(396,195k) × 16k` | 16/32/48 |
| 6 | Âm lịch | `Âm Lịch d/m - <Can Chi>` | `min(396,195k) × 16k` | 16/32/48 |
| 7 | Lịch tháng | month grid, Monday first | `gw × (6·rh+14)`; `gw = clamp(round(180·size/16),112,400)`, `rh = clamp(round(26·size/16),12,60)`; legacy 180/240/300 and 26/32/38 | 10..36 |
| 8, 9 | Chữ 1, Chữ 2 | text field 1, 2 (always bold) | text width × 16k | 16/32/48 |
| 10 | Icon | the uploaded icon | `w·k × h·k` (placeholder 48k) | 16/32/48 |
| 11–14 | Chữ 3..6 | text field 3..6 (always bold) | text width × 16k | 16/32/48 |
| 15 | Thứ | weekday name | `100k × 16k` | 16/32/48 |
| 16 | Ngày dương | dd/mm/yyyy | `110k × 16k` | 16/32/48 |
| 17 | Kẻ ngang | horizontal line, length `4·size`, thickness `param` | `4size × param` | size 1..255 (UI 1..100), param 1..4 |
| 18 | Kẻ dọc | vertical line | `param × 4size` | same as 17 |
| 19 | Khung / khối | outline box, or solid if `0x10` | `4size × 4param` | UI size 5..100, param 1..100 |
| 20 | Số ngày khổng lồ | day of month, huge | 72 × 92 | 0 |
| 21 | dd.mm khổng lồ | huge `dd.mm` | 210 × 92 | 0 |
| 22 | Tháng - Năm | `Tháng M - YYYY` | `125k × 16k` | 16/32/48 |
| 23 | Đếm ngược lễ | "holiday in N days" line (red/black set by device) | 225 × 16 | 0 |
| 24 | Âm lịch đầy đủ | lunar date (red) + day and year Can Chi | 340 × 16 | 0 |
| 25 | Ngày Can Chi | day Can Chi | `135k × 16k` | 16/32/48 |
| 26 | Năm Can Chi | year Can Chi | `125k × 16k` | 16/32/48 |
| 27 | Lịch tháng đầy đủ | weekday band + month grid with lunar days | `4size × 4param` | UI size 5..100, param 1..100 |
| 28 | Dải 7 ngày | this week's 7 day cards, today red | `4size × 4param` | same as 27 |
| 29 | Lưới 12 tháng | year overview | 388 × 265 | 0 |
| 30 | Giờ hoàng đạo | auspicious / inauspicious hours lists | 200 × 200 | 0 |
| 31 | — | not used | | |
| 32 | Nhiệt độ cao / thấp | `Cao x°C - Thấp y°C` | `205k × 16k` | 16/32/48 |
| 33 | Âm lịch ngắn | `Âm Lịch d/m` | `115k × 16k` | 16/32/48 |
| 34 | Lịch tháng SAU | next month grid | as type 7 | web editor snaps to 16/32/48 |

The web editor allows each of types 8 and 9 once. Exact device font metrics, and how the device clips or wraps overlong text, are **UNKNOWN**. Text widths in the web preview use a desktop font and are only approximate (device font: 8 px per character, 16 px high at 1×, per the timetable code).

## 8. Flash data blob `0x2C`

Vietnamese font + lunar tables. Needed only when the device reports `asset=none` (typical after a firmware update over BLE); without it the device cannot draw text. **Our device reports `asset=7975:30AEE077`, so nothing needs uploading** (probably `<length>:<CRC32>` *(inferred)*).

Handshake: `2c 00 <len u16 LE>` → `asset=rdy` (≤ 8 s) → `2c 01 <data>`… → `2c 02 <CRC32 u32 LE>` → `asset=<...>` (≤ 5 s; `asset=none`/`asset=err` = failed). CRC32 is standard IEEE (poly `0xEDB88320`, init and final XOR `0xFFFFFFFF`). The data is the vendor's `asset.bin` minus its 16-byte header (starts `45 50`); it was not downloaded or inspected.

## 9. Test vectors

Produced by calling the page's own functions with a fake characteristic (no device).

### Time sync

Input: UTC instant 1798164000 (2026-12-25 02:00:00 Z), `sendTimeSync(mode)` with a mocked zone offset.

| Zone | Mode | Bytes |
|---|---|---|
| UTC+7 | 1 | `20 6b 2d ce 2a 07 01` |
| UTC+7 | 22 | `20 6b 2d ce 2a 07 16` |
| UTC−5 | 5 | `20 6b 2d ce 2a fb 05` |
| UTC+5:30 | 1 | `20 6b 2d ce 2a 05 01` |
| UTC+5:45 | 1 | `20 6b 2d ce 2a 05 01` |
| UTC−3:30 | 1 | `20 6b 2d ce 2a fd 01` |

### Plane packing

Input 16×2 (`K` black, `W` white, `R` red):

```
row 0: K R W W W W W W  K K K K R R R R
row 1: R R R R R R R R  W W W W W W W K
```

`processImageData(…, 'threeColor')`:

```
black/white: 3f 00 00 fe
red:         bf f0 00 ff
```

Packets with an artificial `mtu = 4` (2 data bytes each), showing the flags:

```
30 0f 3f 00
30 ff 00 fe
30 00 bf f0
30 f0 00 ff
```

Pacing for 20 packets of one plane (R = with response, n = without): `RRRRRRRRnnnnRnnnnRnn`.

Full send to slot index 1, `mtu = 244`:

```
#0    01
#1    27 01 01
#2    30 0f <242 bytes>
#3..  30 ff <242>      (last black/white packet, #63, is 240 bytes long)
#64   30 00 <242>
#65.. 30 f0 <242>      (last red packet, #125, is 240 bytes long)
#126  27 02
#127  05
```

### Other commands

```
note "Xin chào"              22 58 69 6e 20 63 68 c3 a0 6f
clear                        02
apply default pins, driver   00 06 00 21 05 07 20 ff 23   then  01 02
auto-cycle on, 15 minutes    27 03 01 0f
show picture slot 2          27 05 01
info                         2e
```

### Timetable

Input: seven days, title bar on; morning period 1 Monday = `Toán`, morning period 2 Wednesday = `Văn`, afternoon period 1 Friday = `Anh`; `mtu = 244`.

```
open:  2d 00 02 02 01
data:  8 × (2d 01 + 238 bytes), then 2d 01 + 56 bytes
```

1960-byte buffer: all zero except

```
@0    54 6f c3 a1 6e    (Toán)
@252  56 c4 83 6e       (Văn)
@1092 41 6e 68          (Anh)
```

### Designer

Input: design 0, `frame = 1`, text 1 = `Xin chào`, icon 8×2 with rows `0xF0`, `0x0F`, and widgets:

| type | size | flags | param | x | y |
|---|---|---|---|---|---|
| 1 | 16 | 0x00 | 0 | 20 | 20 |
| 8 | 16 | 0x05 (red, centre) | 0 | 200 | 120 |
| 19 | 50 | 0x11 (red, filled) | 10 | 100 | 200 |
| 10 | 0 | 0x00 | 0 | 300 | 10 |

Writes with `mtu = 244`:

```
25 03 00 08 02 01 f0 0f
24 f0 00 00 00 <234 bytes>
24 f0 00 ea 00 <216 bytes>
24 f1 00 c2 01
```

450-byte buffer: all zero except

```
@0    04 01
@2    01 10 00 00 14 00 14 00
@10   08 10 05 00 c8 00 78 00
@18   13 32 11 0a 64 00 c8 00
@26   0a 00 00 00 2c 01 0a 00
@162  58 69 6e 20 63 68 c3 a0 6f
```

## 10. Open unknowns

- Config block offsets 8–9, 12–204 (exact layout), 206–207, 219 onwards, and its exact total length.
- `slots=` and `bgslots=` formats; `rst=`; order of notifications in the connect burst.
- Activation signature scheme (not needed to forward a key).
- Device reaction to removed modes (18, 20), out-of-range values, and unknown opcodes on v3.3.
- Any completion notification after a refresh.
- Valid `tz` range and whether the quarter-hour compensation works on the device.
- Device font metrics and text overflow behaviour in custom layouts.
- Causes of `img=err` and `tkb=err`; recovery after an aborted transfer (the client just retries from the open command).
