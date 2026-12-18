# Renders docs/wireframes/v110/html/*.html to PNG (light/dark x mobile/desktop) and builds the two contact sheets.
# Usage (from the repo root), after node docs/wireframes/v110/generate.mjs:
#   uv run --with playwright --with pillow python docs/wireframes/v110/render.py
# First run on a new machine: uv run --with playwright python -m playwright install chromium
import json
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
HTML = HERE / "html"
PNG = HERE / "png"
SHEETS = HERE / "sheets"
SCREENS = json.loads((HERE / "screens.json").read_text())

VARIANTS = {
    "mobile": {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2},
    "desktop": {"viewport": {"width": 1280, "height": 800}, "device_scale_factor": 1},
}
# No focus rings, no hover, no transitions, no caret in the shots.
FREEZE = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}:focus,:focus-visible{outline:none!important}"


def optimise(path: Path) -> None:
    img = Image.open(path).convert("RGB")
    img.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)


def render() -> None:
    with sync_playwright() as p:
        # Chromium takes the native date field order from the browser process locale, not the context locale.
        browser = p.chromium.launch(env={**os.environ, "LANG": "en_GB.UTF-8"})
        for scheme in ("light", "dark"):
            for kind, opts in VARIANTS.items():
                out = PNG / f"{scheme}-{kind}"
                out.mkdir(parents=True, exist_ok=True)
                ctx = browser.new_context(color_scheme=scheme, locale="en-GB", timezone_id="Europe/London", **opts)
                page = ctx.new_page()
                for s in SCREENS:
                    page.set_viewport_size(opts["viewport"])
                    page.goto((HTML / f"{s['id']}.html").as_uri())
                    page.add_style_tag(content=FREEZE)
                    page.evaluate("document.fonts.ready")
                    page.mouse.move(0, 0)
                    target = out / f"{s['id']}.png"
                    if s["sheet"]:
                        # Sheets: viewport shot, tall enough that the whole sheet shows without inner scrolling.
                        need = page.evaluate("(() => { const d = document.querySelector('.dialog'); return d.scrollHeight; })()")
                        h = opts["viewport"]["height"]
                        while need > h * (0.92 if kind == "mobile" else 1) - 48:
                            h += 100
                        if h != opts["viewport"]["height"]:
                            page.set_viewport_size({"width": opts["viewport"]["width"], "height": h})
                        page.screenshot(path=str(target))
                    else:
                        # Grow the viewport to the page so the fixed bottom nav sits at the real bottom.
                        full = page.evaluate("document.documentElement.scrollHeight")
                        page.set_viewport_size({"width": opts["viewport"]["width"], "height": max(full, opts["viewport"]["height"])})
                        page.screenshot(path=str(target))
                    optimise(target)
                ctx.close()
        browser.close()


def font(size: int):
    for f in ("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"):
        if Path(f).exists():
            return ImageFont.truetype(f, size, index=2)  # SC face in the collection
    return ImageFont.load_default()


def sheet(scheme: str) -> None:
    cols, tile_w, gap, label_h = 7, 300, 28, 56
    bg, ink, muted = ((243, 238, 228), (23, 35, 43), (92, 107, 117)) if scheme == "light" else ((16, 24, 29), (236, 230, 217), (154, 167, 175))
    tiles = []
    for s in SCREENS:
        im = Image.open(PNG / f"{scheme}-mobile" / f"{s['id']}.png").convert("RGB")
        im = im.resize((tile_w, round(im.height * tile_w / im.width)), Image.LANCZOS)
        tiles.append((s, im))
    rows = [tiles[i : i + cols] for i in range(0, len(tiles), cols)]
    row_h = [max(t.height for _, t in r) + label_h for r in rows]
    W = gap + cols * (tile_w + gap)
    H = 120 + sum(h + gap for h in row_h)
    canvas = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(canvas)
    d.text((gap, 36), f"v1.10 线框（{'浅色' if scheme == 'light' else '深色'}，手机 390px）", fill=ink, font=font(36))
    y = 120
    for r, h in zip(rows, row_h):
        x = gap
        for s, im in r:
            d.text((x, y), s["id"], fill=ink, font=font(20))
            d.text((x, y + 26), s["label"], fill=muted, font=font(16))
            canvas.paste(im, (x, y + label_h))
            d.rectangle((x - 1, y + label_h - 1, x + im.width, y + label_h + im.height), outline=muted)
            x += tile_w + gap
        y += h + gap
    SHEETS.mkdir(exist_ok=True)
    target = SHEETS / f"v110-{scheme}.png"
    canvas.save(target)
    optimise(target)


if __name__ == "__main__":
    render()
    sheet("light")
    sheet("dark")
    total = sum(f.stat().st_size for f in HERE.rglob("*.png"))
    print(f"{len(list(HERE.rglob('*.png')))} PNGs, {total / 1e6:.1f} MB")
