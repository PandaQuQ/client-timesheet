# Renders docs/wireframes/v111/html/*.html to PNG (light/dark x mobile/desktop).
# Usage (from the repo root), after npm ci and node docs/wireframes/v111/generate.mjs:
#   uv run --with playwright --with pillow python docs/wireframes/v111/render.py
# Fonts are local only: Syne and Sora from node_modules/@fontsource-variable (the client's own packages),
# Devanagari from the system Noto Sans Devanagari. No font CDN.
import json, os
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
HTML = HERE / "html"
SCREENS = json.loads((HERE / "screens.json").read_text())
VARIANTS = {"mobile": {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2},
            "desktop": {"viewport": {"width": 1280, "height": 800}, "device_scale_factor": 1}}
FREEZE = "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}:focus,:focus-visible{outline:none!important}"

def optimise(path):
    img = Image.open(path).convert("RGB")
    img.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)

with sync_playwright() as p:
    browser = p.chromium.launch(env={**os.environ, "LANG": "en_GB.UTF-8"})
    for scheme in ("light", "dark"):
        for kind, opts in VARIANTS.items():
            out = HERE / f"{scheme}-{kind}"
            out.mkdir(parents=True, exist_ok=True)
            ctx = browser.new_context(color_scheme=scheme, locale="en-GB", timezone_id="Europe/London", **opts)
            page = ctx.new_page()
            for s in SCREENS:
                page.set_viewport_size(opts["viewport"])
                page.goto((HTML / f"{s['id']}.html").as_uri())
                page.add_style_tag(content=FREEZE)
                page.evaluate("document.fonts.ready")
                page.mouse.move(0, 0)
                if s["sheet"]:
                    need = page.evaluate("document.querySelector('.dialog').scrollHeight")
                    h = opts["viewport"]["height"]
                    while need > h * (0.92 if kind == "mobile" else 1) - 48:
                        h += 100
                    page.set_viewport_size({"width": opts["viewport"]["width"], "height": h})
                else:
                    full = page.evaluate("document.documentElement.scrollHeight")
                    page.set_viewport_size({"width": opts["viewport"]["width"], "height": max(full, opts["viewport"]["height"])})
                t = out / f"{s['id']}.png"
                page.screenshot(path=str(t))
                optimise(t)
            ctx.close()
    browser.close()
print("rendered")
