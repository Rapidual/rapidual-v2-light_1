Rapidual loop mark. Source is `brand/rapidual-mark.svg` and `brand/rapidual-icon.svg`.
Re-render the bitmaps with `python3 scripts/render-brand-assets.py` (needs `rsvg-convert`).

- `icon.png` — iOS light, 1024 RGB, no alpha, navy `#0D1B2B`
- `icon-dark.png` — iOS dark, same navy tile so the mark stays readable
- `icon-tinted.png` — tinted grayscale, transparent background
- `icon-tinted-opaque.png` — fallback if prebuild fills the tinted icon with white
- `splash-light.png` — 1024 RGBA navy tile on `#F5F7FA`
- `splash-dark.png` — 1024 RGBA mark on transparent, shown on `#0B1220`
- `adaptive-icon.png` / `favicon.png` — Android foreground and web favicon
