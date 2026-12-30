"""
Bundles src/ into a single 100% self-contained HTML file: XER_PERT_Viewer.html.
No external dependencies, no server, runs directly in any modern browser.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / "XER_PERT_Viewer.html"

JS_ORDER = [
    "i18n.js",
    "xer_parser.js",
    "xlsx_export.js",
    "canvas_pert.js",
    "canvas_wbs.js",
    "app.js",
]

def build() -> None:
    tpl = (SRC / "template.html").read_text(encoding="utf-8")
    css = (SRC / "styles.css").read_text(encoding="utf-8")
    js_parts = []
    for name in JS_ORDER:
        js_parts.append(f"/* ===== {name} ===== */\n" + (SRC / name).read_text(encoding="utf-8"))
    combined_js = "\n\n".join(js_parts)
    # Prevent accidental </script> termination inside inlined JS
    combined_js = combined_js.replace("</script>", "<\\/script>")

    html = tpl.replace("/*__INLINE_CSS__*/", css).replace("/*__INLINE_JS__*/", combined_js)
    OUT.write_text(html, encoding="utf-8")
    print(f"Built portable single-file HTML: {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")

if __name__ == "__main__":
    build()
