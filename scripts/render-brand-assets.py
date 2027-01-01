#!/usr/bin/env python3
"""Rasterize the Rapidual SVG mark into the Expo and web icon files.

The SVG is the source. These PNGs exist because Expo, iOS, and the website
need bitmaps. Re-run after editing apps/consumer/assets/brand/*.svg.
"""
from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BRAND = ROOT / "apps/consumer/assets/brand"
ASSETS = ROOT / "apps/consumer/assets"
WEB = ROOT / "apps/web/public"
NAVY = (13, 27, 43, 255)


def render(svg: Path, dest: Path, size: int) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg), "-o", str(dest)])


def rgb_no_alpha(path: Path) -> None:
    im = Image.open(path).convert("RGBA")
    bg = Image.new("RGB", im.size, NAVY[:3])
    bg.paste(im, mask=im.split()[-1])
    bg.save(path, "PNG")


def splash(mark: Image.Image, dest: Path, *, tile: bool) -> None:
    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    if tile:
        from PIL import ImageDraw

        plate = Image.new("RGBA", (720, 720), (0, 0, 0, 0))
        draw = ImageDraw.Draw(plate)
        draw.rounded_rectangle((0, 0, 719, 719), radius=160, fill=NAVY)
        inner = mark.resize((520, 520), Image.Resampling.LANCZOS)
        plate.alpha_composite(inner, (100, 100))
        canvas.alpha_composite(plate, (152, 152))
    else:
        # Dark splash is already navy-black, so the mark sits on it with no tile.
        inner = mark.resize((560, 560), Image.Resampling.LANCZOS)
        canvas.alpha_composite(inner, (232, 232))
    canvas.save(dest, "PNG")


def tinted(mark: Image.Image, dest: Path, opaque: bool) -> None:
    gray = Image.new("RGBA", mark.size, (0, 0, 0, 0))
    px = mark.load()
    out = gray.load()
    for y in range(mark.size[1]):
        for x in range(mark.size[0]):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            lum = int(0.2126 * r + 0.7152 * g + 0.0722 * b)
            out[x, y] = (lum, lum, lum, a)
    if opaque:
        bg = Image.new("RGBA", mark.size, NAVY)
        bg.alpha_composite(gray)
        bg.convert("RGB").save(dest, "PNG")
    else:
        gray.save(dest, "PNG")


def adaptive(mark: Image.Image, dest: Path) -> None:
    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    inner = mark.resize((620, 620), Image.Resampling.LANCZOS)
    canvas.alpha_composite(inner, (202, 202))
    canvas.save(dest, "PNG")


def main() -> None:
    icon_svg = BRAND / "rapidual-icon.svg"
    mark_svg = BRAND / "rapidual-mark.svg"
    render(icon_svg, ASSETS / "icon.png", 1024)
    rgb_no_alpha(ASSETS / "icon.png")
    render(icon_svg, ASSETS / "icon-dark.png", 1024)
    rgb_no_alpha(ASSETS / "icon-dark.png")

    mark_png = Path("/tmp/rapidual-mark-1024.png")
    render(mark_svg, mark_png, 1024)
    mark = Image.open(mark_png).convert("RGBA")
    tinted(mark, ASSETS / "icon-tinted.png", opaque=False)
    tinted(mark, ASSETS / "icon-tinted-opaque.png", opaque=True)
    adaptive(mark, ASSETS / "adaptive-icon.png")
    splash(mark, ASSETS / "splash-light.png", tile=True)
    splash(mark, ASSETS / "splash-dark.png", tile=False)

    render(icon_svg, ASSETS / "favicon.png", 192)
    render(icon_svg, WEB / "favicon.png", 192)
    render(icon_svg, WEB / "icon.png", 1024)
    rgb_no_alpha(WEB / "icon.png")
    render(icon_svg, WEB / "apple-touch-icon.png", 180)
    rgb_no_alpha(WEB / "apple-touch-icon.png")
    print("wrote brand bitmaps")


if __name__ == "__main__":
    main()
