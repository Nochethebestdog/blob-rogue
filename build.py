"""Bundle index.html, style.css, game.js and Three.js into one offline file: blob-rogue.html.

Usage: python3 build.py [path/to/three.module.min.js]
Without a path, Three.js is downloaded from the CDN.
"""
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).parent
THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js"

if len(sys.argv) > 1:
    three = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
else:
    three = urllib.request.urlopen(THREE_URL).read().decode("utf-8")

if "</script" in three.lower():
    sys.exit("Three.js source contains </script>; cannot inline safely.")

html = (ROOT / "index.html").read_text(encoding="utf-8")
css = (ROOT / "style.css").read_text(encoding="utf-8")
game = (ROOT / "game.js").read_text(encoding="utf-8")

html = html.replace('<link rel="stylesheet" href="style.css" />', f"<style>\n{css}</style>")
html = html.replace(
    '<script src="game.js"></script>',
    f'<script type="text/plain" id="three-src">{three}</script>\n  <script>\n{game}</script>',
)

out = ROOT / "blob-rogue.html"
out.write_text(html, encoding="utf-8")
print(f"Wrote {out} ({out.stat().st_size // 1024} KB)")
