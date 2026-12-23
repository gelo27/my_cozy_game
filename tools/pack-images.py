"""Packs the image originals in art/ into the WebP files the game loads.

    python tools/pack-images.py [part of a path ...]      (default: every image)

art/ mirrors the project: art/public/models/clothing/chef.png becomes public/models/clothing/chef.webp.
Edit the originals, never the WebP files. Needs Pillow.
"""
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
ART = ROOT / "art"
ICONS, ICON_COLUMNS, ICON_SIZE = "inventory-icons", 8, 64


def shrink_icons(sheet):
    """Scales every icon on its own, so neighbours don't bleed into each other."""
    cell = sheet.width // ICON_COLUMNS
    out = Image.new("RGBA", (ICON_COLUMNS * ICON_SIZE, sheet.height // cell * ICON_SIZE))
    for y in range(sheet.height // cell):
        for x in range(ICON_COLUMNS):
            icon = sheet.crop((x * cell, y * cell, (x + 1) * cell, (y + 1) * cell))
            out.paste(icon.resize((ICON_SIZE, ICON_SIZE), Image.Resampling.LANCZOS), (x * ICON_SIZE, y * ICON_SIZE))
    return out


def pack(source):
    image = Image.open(source).convert("RGB" if source.suffix == ".jpg" else "RGBA")
    if source.stem == ICONS:
        image = shrink_icons(image)
    target = (ROOT / source.relative_to(ART)).with_suffix(".webp")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Far sprites stay pixel-exact: their alpha is cut at a threshold and their mipmaps read the
    # colour under transparent texels.
    image.save(target, "WEBP", lossless=source.stem.endswith("-impostors"), quality=90, method=5, exact=True)
    return target, source.stat().st_size, target.stat().st_size


def main():
    parts = sys.argv[1:] or [""]
    sources = sorted(p for p in ART.rglob("*") if p.suffix in (".png", ".jpg")
                     and any(part in p.relative_to(ART).as_posix() for part in parts))
    before = after = 0
    with ThreadPoolExecutor(4) as pool:
        for target, old, new in pool.map(pack, sources):
            before += old
            after += new
            print(f"{target.relative_to(ROOT).as_posix()}: {old} -> {new}")
    print(f"total: {before} -> {after}")


if __name__ == "__main__":
    main()
