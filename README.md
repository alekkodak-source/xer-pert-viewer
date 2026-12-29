# XER PERT & WBS Viewer (Portable)

**Zero-install, single-file browser viewer for Primavera P6 `.xer` schedules in PERT and WBS formats.**  
Built for **10,000+ activities** at 60 FPS, 100% offline/client-side, with instant **English / Russian (`EN | RU`)** language switching.

![XER PERT & WBS Viewer — English Interface](assets/screenshot-en.png)

> **100% Private & Offline**: Your `.xer` files are parsed directly in your browser (UTF-8 & Windows-1251 auto-detection) and never leave your computer.

---

## Features / Возможности

- **Single Portable HTML File (`XER_PERT_Viewer.html`, ~195 KB)** — no Python, no Node.js, no server, no CDN. Double-click to run in Chrome, Edge, or Firefox on Windows, macOS, or Linux.
- **High-Speed HTML5 Canvas PERT Engine** — viewport culling + Level of Detail (LOD) for smooth panning and zooming on **10,000+ task** schedules.
- **Hierarchical Multi-Level WBS in PERT** — displays all parent WBS levels (`L0 → L1 → ... → LN`) above leaf groups with indentation, rollup counts/dates, click-to-collapse subtrees, resizable WBS columns, and 1-click expand-to-level / expand-to-code controls.
- **Technologist-Friendly Chain Isolation** — double-click any activity (or click *"Isolate chain"*) to view only its predecessors and successors with `FS`/`SS` lag pills, ready to review or print to **PDF**.
- **Smart Relationship Modes** — *Auto (smart)* shows all links on focused slices and switches to critical-only on huge schedules; plus *Trace on click*, *Critical only*, *Inter-group interfaces*, and *Transitive reduction* (hide redundant links).
- **WBS Hierarchy Diagram Mode** — switch between `PERT` and `WBS` views, expand/collapse by level, inspect tasks inside WBS boxes, and jump into any WBS branch in PERT with 1 click.
- **Custom PERT Card Fields** — pick any built-in P6 fields (Dates, Durations, Total/Free Float, `% Complete`, Status, Constraints, Float Path), **Activity Codes**, and **UDFs**, and reorder them freely.
- **Smart Filters** — WBS tree, Activity Codes (multi-select), Critical / Milestones / Max Float, Status, and instant search; empty WBS branches hide automatically when filters are active.
- **Light & Dark Themes + Print / Save as PDF + PNG Export + Local View Presets**.
- **Bilingual UI (`RU | EN`)** — instant language switcher in the top-right corner.

---

## Quick Start / Быстрый старт

### Option 1: Offline (Single File)
1. Download [`XER_PERT_Viewer.html`](XER_PERT_Viewer.html) (or unzip `XER_PERT_Viewer_Portable.zip` from Releases).
2. Double-click `XER_PERT_Viewer.html` to open it in your browser.
3. Click **Open .XER** (or drag & drop a `.xer` file onto the page).

### Option 2: Online via GitHub Pages
Enable **Settings → Pages → Deploy from branch (`main`, `/root`)** in your GitHub repository.  
`index.html` automatically opens `XER_PERT_Viewer.html` so colleagues can open it via URL while keeping all `.xer` data 100% local in their own browser.

---

## Keyboard & Mouse Shortcuts

| Action | Shortcut |
|---|---|
| Zoom in / out | Mouse wheel |
| Pan diagram | Click & drag canvas |
| Highlight activity links (Trace) | Single-click activity card |
| **Isolate activity chain** | **Double-click** activity card |
| Collapse / expand WBS group or subtree | Click group header on left column |
| Resize WBS name column | Drag vertical border of WBS sidebar or PERT group column |
| Fit diagram to screen | `F` |
| Clear selection / Exit chain mode | `Esc` |

---

## Project Structure & Building from Source

```text
├── XER_PERT_Viewer.html   # Ready-to-use single-file portable app
├── index.html             # GitHub Pages entry point
├── build_portable.py      # Bundles src/ into XER_PERT_Viewer.html (Python 3 stdlib only)
├── src/
│   ├── i18n.js            # EN / RU translations
│   ├── xer_parser.js      # Client-side Primavera P6 .XER parser
│   ├── canvas_pert.js     # HTML5 Canvas PERT engine (10k+ tasks)
│   ├── canvas_wbs.js      # HTML5 Canvas WBS hierarchy engine
│   ├── app.js             # UI controller, filters, PDF print, presets
│   ├── styles.css         # Light & Dark themes + @media print styles
│   └── template.html      # HTML layout template
├── LICENSE                # MIT License
└── README.md
```

To rebuild `XER_PERT_Viewer.html` after editing files in `src/`:
```bash
python build_portable.py
```

---

## License

[MIT](LICENSE)
