# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One owner of a DIY 4.2" black/white/red e-ink desk display (400x300, DA14585), using a Mac and an Android phone with Chrome. Vietnamese UI (inferred from the owner's language).

## Product Purpose

A personal replacement for the seller's web tool: connect over Web Bluetooth, keep the clock right, choose what the display shows, and push custom content to it. Success: any task takes a few taps, and what is on the screen is clear before sending.

## Capabilities and Constraints

- Confirmed scope: connect, activation key entry, time sync, built-in layout picker, device settings (battery style, 12/24h, hourly refresh, darker text), image upload (crop, dither, image slots, auto-rotate), note, timetable, custom layout designer, weather screen, todo screen.
- Excluded: firmware flashing, factory reset, other screen sizes, pin and driver editing, shop and support links.
- Public hosting on GitHub Pages; static files, no backend.
- Device firmware v3.3 is closed; built-in layouts are drawn by the device. Custom content is sent as a bitmap (black and red planes).
- Web Bluetooth has no background operation: weather and todo update only while the page is open and connected.
- A full e-ink refresh takes about 30 seconds (from the existing tool's messaging).

## Accessibility & Inclusion

Keyboard and touch operable, respects reduced motion, legible contrast.
