Rapidual loop mark. Source is `brand/rapidual-mark.svg`, `brand/rapidual-icon.svg`,
`brand/rapidual-icon-dark.svg`, and `brand/rapidual-tile.svg`.
Re-render the bitmaps with `python3 scripts/render-brand-assets.py` (needs `rsvg-convert`).

- `icon.png` — iOS light, 1024 RGB, no alpha, full-bleed navy `#0B2545`
- `icon-dark.png` — iOS dark, transparent background, gold and white arrows
- `icon-tinted.png` — tinted grayscale, opaque, dark plate with light arrows
- `icon-tinted-opaque.png` — same opaque grayscale, kept as the prebuild fallback
- `splash-light.png` — 1024 RGBA navy tile, shown on `#F5F7FA`
- `splash-dark.png` — 1024 RGBA mark on transparent, shown on `#0B1220`
- `adaptive-icon.png` / `favicon.png` — Android foreground and web favicon
