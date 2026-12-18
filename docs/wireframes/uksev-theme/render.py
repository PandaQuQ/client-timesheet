# Renders docs/wireframes/uksev-theme/html/*.html to PNG (light/dark x mobile/desktop) and builds contact sheets.
# Usage (from the repo root), after node docs/wireframes/uksev-theme/generate.mjs:
#   uv run --with playwright --with pillow python docs/wireframes/uksev-theme/render.py
# First run on a new machine: uv run --with playwright python -m playwright install chromium
#
# Fonts: Syne and Sora are loaded from local files only, never from a font CDN. tokens.css points @font-face at
# /usr/share/fonts/truetype/sand-box/google/{Syne,Sora}/*-VariableFont_wght.ttf (the same variable fonts the site
# ships as woff2). Set UKSEV_FONT_DIR to another folder holding Syne-VariableFont_wght.ttf and
# Sora-VariableFont_wght.ttf if they live elsewhere, e.g. node_modules/@fontsource-variable/{syne,sora}/files.
# Chinese glyphs fall back to Noto Sans CJK SC, as they do on any Latin-only webfont.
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
# No focus rings, no hover, no transitions, no caret, no mid-animation frame in the shots.
FREEZE = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}:focus,:focus-visible{outline:none!important}.live i{opacity:1!important}"


def font_css() -> str:
    d = os.environ.get("UKSEV_FONT_DIR")
    if not d:
        return ""
    d = Path(d)
    rules = []
    for fam in ("Syne", "Sora"):
        for cand in (d / fam / f"{fam}-VariableFont_wght.ttf", d / f"{fam}-VariableFont_wght.ttf"):
            if cand.exists():
                rules.append(f'@font-face{{font-family:"{fam}";src:url("{cand.resolve().as_uri()}");font-weight:100 900;}}')
                break
        else:
            raise SystemExit(f"font not found for {fam} in {d}")
    return "\n".join(rules)


def optimise(path: Path) -> None:
    img = Image.open(path).convert("RGB")
    img.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)


def render() -> None:
    fonts = font_css()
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
                    if fonts:
                        page.add_style_tag(content=fonts)
                    page.add_style_tag(content=FREEZE)
                    page.evaluate("document.fonts.ready")
                    used = page.evaluate("[document.fonts.check('700 40px Syne'), document.fonts.check('400 15px Sora')]")
                    if not all(used):
                        raise SystemExit(f"Syne/Sora not loaded: {used}")
                    page.mouse.move(0, 0)
                    full = page.evaluate("document.documentElement.scrollHeight")
                    page.set_viewport_size({"width": opts["viewport"]["width"], "height": max(full, opts["viewport"]["height"])})
                    target = out / f"{s['id']}.png"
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
    # One row per screen: mobile and desktop side by side.
    mob_w, desk_w, gap, label_h = 300, 720, 28, 40
    bg, ink, muted, rule = ((244, 244, 242), (10, 12, 14), (92, 99, 102), (10, 12, 14)) if scheme == "light" else ((10, 12, 14), (237, 231, 220), (158, 165, 168), (237, 231, 220))
    rows = []
    for s in SCREENS:
        m = Image.open(PNG / f"{scheme}-mobile" / f"{s['id']}.png").convert("RGB")
        dsk = Image.open(PNG / f"{scheme}-desktop" / f"{s['id']}.png").convert("RGB")
        m = m.resize((mob_w, round(m.height * mob_w / m.width)), Image.LANCZOS)
        dsk = dsk.resize((desk_w, round(dsk.height * desk_w / dsk.width)), Image.LANCZOS)
        rows.append((s, m, dsk))
    W = gap * 3 + mob_w + desk_w
    H = 110 + sum(max(m.height, d.height) + label_h + gap for _, m, d in rows)
    canvas = Image.new("RGB", (W, H), bg)
    dr = ImageDraw.Draw(canvas)
    dr.text((gap, 32), f"UKSEV 主题（{'浅色' if scheme == 'light' else '深色'}）：左手机 390px，右桌面 1280px", fill=ink, font=font(32))
    y = 110
    for s, m, d in rows:
        dr.text((gap, y), f"{s['id']}  {s['label']}", fill=ink, font=font(20))
        yy = y + label_h
        canvas.paste(m, (gap, yy))
        canvas.paste(d, (gap * 2 + mob_w, yy))
        dr.rectangle((gap - 1, yy - 1, gap + m.width, yy + m.height), outline=muted)
        dr.rectangle((gap * 2 + mob_w - 1, yy - 1, gap * 2 + mob_w + d.width, yy + d.height), outline=muted)
        y = yy + max(m.height, d.height) + gap
    SHEETS.mkdir(exist_ok=True)
    target = SHEETS / f"uksev-theme-{scheme}.png"
    canvas.save(target)
    optimise(target)


if __name__ == "__main__":
    render()
    sheet("light")
    sheet("dark")
    total = sum(f.stat().st_size for f in HERE.rglob("*.png"))
    print(f"{len(list(HERE.rglob('*.png')))} PNGs, {total / 1e6:.1f} MB")
