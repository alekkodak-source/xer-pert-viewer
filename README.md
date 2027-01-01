# XER PERT & WBS Viewer (Portable)

**[English](#english) • [Русский](#русский) • [Live Demo (GitHub Pages)](https://alekkodak-source.github.io/xer-pert-viewer/) • [Download v0.2.2](https://github.com/alekkodak-source/xer-pert-viewer/releases/tag/v0.2.2)**

![XER PERT & WBS Viewer — English Interface](assets/screenshot-en.png)

---

## English

**Zero-install, single-file browser viewer for Primavera P6 `.xer` schedules in PERT and WBS formats.**  
Built for **10,000+ activities** at 60 FPS, 100% offline/client-side, with instant **English / Russian (`EN | RU`)** language switching.

> **100% Private & Offline**: Your `.xer` files are parsed directly in your browser (UTF-8 & Windows-1251 auto-detection) and never leave your computer.

### Features

- **Single Portable HTML File (`XER_PERT_Viewer.html`, ~195 KB)** — no Python, no Node.js, no server, no CDN. Double-click to run in Chrome, Edge, or Firefox on Windows, macOS, or Linux.
- **High-Speed HTML5 Canvas PERT Engine** — viewport culling + Level of Detail (LOD) for smooth panning and zooming on **10,000+ task** schedules.
- **Hierarchical Multi-Level WBS in PERT** — displays all parent WBS levels (`L0 → L1 → ... → LN`) above leaf groups with indentation, rollup counts/dates, click-to-collapse subtrees, resizable WBS columns, and 1-click expand-to-level / expand-to-code controls.
- **Technologist-Friendly Chain Isolation + Filtering** — double-click any activity (or click *"Isolate chain"*) to view only its predecessors and successors with `FS`/`SS` lag pills, and apply any WBS, Activity Code, criticality, float, or search filters right inside the chain to hide noise.
- **Native Visual PERT Excel Export (`.xlsx`)** — 1-click export of the current view into a 3-sheet `.xlsx` workbook: **PERT Grid** (color-coded editable activity cards laid out left-to-right by stages with `→` connectors and native Excel WBS outline grouping `+`/`−`), **Activities** (with your selected fields), and **Relationships** — generated 100% locally in the browser.
- **Smart Relationship Modes** — *Auto (smart)* shows all links on focused slices and switches to critical-only on huge schedules; plus *Trace on click*, *Critical only*, *Inter-group interfaces*, and *Transitive reduction* (hide redundant links).
- **WBS Hierarchy Diagram Mode** — switch between `PERT` and `WBS` views, expand/collapse by level, inspect tasks inside WBS boxes, and jump into any WBS branch in PERT with 1 click.
- **Custom PERT Card Fields** — pick any built-in P6 fields (Dates, Durations, Total/Free Float, `% Complete`, Status, Constraints, Float Path), **Activity Codes**, and **UDFs**, and reorder them freely.
- **Smart Filters** — WBS tree, Activity Codes (multi-select), Critical / Milestones / **No predecessors / No successors (open ends)** / Max Float, Status, and instant search; empty WBS branches hide automatically when filters are active.
- **Light & Dark Themes + Print / Save as PDF + PNG Export + Local View Presets**.
- **Bilingual UI (`RU | EN`)** — instant language switcher in the top-right corner.

### Quick Start

1. **Online**: Open [https://alekkodak-source.github.io/xer-pert-viewer/](https://alekkodak-source.github.io/xer-pert-viewer/) in your browser (files still stay 100% local on your PC).
2. **Offline (Single File)**: Download [`XER_PERT_Viewer.html`](https://github.com/alekkodak-source/xer-pert-viewer/releases/tag/v0.2.2) (or `XER_PERT_Viewer_Portable_v0.2.2.zip`) and double-click it to open in any browser.
3. Click **Open .XER** or drag & drop any `.xer` file onto the page.

### Keyboard & Mouse Shortcuts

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

### Project Structure & Building from Source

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

## Русский

**Портативный однофайловый браузерный просмотрщик графиков Primavera P6 (`.xer`) в форматах PERT и WBS — без установки.**  
Рассчитан на графики **10 000+ работ** (60 FPS), работает 100% автономно в браузере, с мгновенным переключением языка **Русский / English (`RU | EN`)**.

> **100% конфиденциально и офлайн**: ваши `.xer` файлы разбираются прямо в браузере (автоопределение `UTF-8` и `Windows-1251`) и никуда не отправляются.

### Возможности

- **Один автономный HTML-файл (`XER_PERT_Viewer.html`, ~195 КБ)** — без Python, без Node.js, без сервера и без CDN. Открывается двойным кликом в Chrome, Edge или Firefox на Windows, macOS или Linux.
- **Быстрый PERT-движок на HTML5 Canvas** — отсечение по экрану (viewport culling) и уровни детализации (LOD) для плавного зума и панорамирования на графиках **10 000+ работ**.
- **Иерархия всех уровней WBS в PERT** — при выборе любого уровня ИСР отображаются все родительские уровни над ним (`L0 → L1 → ... → LN`) с отступами, сводными датами и счётчиками, сворачиванием целых веток по клику, изменением ширины колонок ИСР и быстрым раскрытием до нужного уровня или кода.
- **Режим «Только цепочка» + фильтрация внутри цепочки** — двойной клик по любой работе (или кнопка *«Показать только цепочку этой работы»*) изолирует только её предшественников и последователей со стрелками и подписями (`FS`, `SS+5д`), при этом внутри цепочки работают все фильтры (WBS, Activity Codes, критичность, резерв, поиск), чтобы убрать лишнее.
- **Визуальный экспорт в Excel (`.xlsx`)** — выгрузка текущего представления в нативный `.xlsx` с 3 листами: **«PERT-схема»** (цветные редактируемые карточки-ячейки слева направо по этапам со стрелками `→` и встроенной группировкой уровней WBS `+`/`−` в самом Excel), **«Работы»** (с выбранными полями) и **«Связи»** — 100% локально в браузере.
- **Умные режимы связей** — *Авто (умный)* сразу показывает все связи на небольших срезах и автоматически переключается на критический путь на огромных графиках; также доступны *Только при клике*, *Только критические*, *Только межгрупповые* и *Убрать избыточные (транзитивные) связи*.
- **Режим WBS-диаграммы** — переключение `PERT ↔ WBS`, сворачивание/раскрытие до любого уровня, просмотр работ внутри блоков WBS и переход в PERT по выбранной ветке в 1 клик.
- **Конструктор полей карточки PERT** — выбирайте любые стандартные поля P6 (даты, длительности, общий/свободный резерв, `%`, статус, ограничения, Float Path), **Activity Codes** и **UDF**, и настраивайте их порядок.
- **Умные фильтры** — дерево WBS, любые Activity Codes (мультивыбор), критичность / вехи / **без предшественников / без последователей** / макс. резерв, статус и быстрый поиск; пустые ветки ИСР автоматически скрываются при активных фильтрах.
- **Светлая и тёмная темы + Печать / Сохранить в PDF + экспорт PNG + локальные пресеты видов**.
- **Двуязычный интерфейс (`RU | EN`)** — мгновенный переключатель языка в правом верхнем углу.

### Быстрый старт

1. **Онлайн**: откройте [https://alekkodak-source.github.io/xer-pert-viewer/](https://alekkodak-source.github.io/xer-pert-viewer/) в браузере (файлы всё равно обрабатываются 100% локально на вашем ПК).
2. **Офлайн (один файл)**: скачайте [`XER_PERT_Viewer.html`](https://github.com/alekkodak-source/xer-pert-viewer/releases/tag/v0.2.2) (или архив `XER_PERT_Viewer_Portable_v0.2.2.zip`) и откройте двойным кликом в любом браузере.
3. Нажмите **«Открыть .XER»** или просто перетащите `.xer` файл на страницу.

### Горячие клавиши и управление

| Действие | Управление |
|---|---|
| Приближение / отдаление | Колесо мыши |
| Перемещение по схеме | Перетаскивание левой кнопкой |
| Подсветка связей работы (трассировка) | Одинарный клик по карточке |
| **Изолировать цепочку работы** | **Двойной клик** по карточке |
| Свернуть / развернуть группу или ветку WBS | Клик по заголовку группы слева |
| Изменить ширину колонки с названиями ИСР | Потянуть вертикальную границу панели WBS или колонки групп в PERT |
| Поместить всё в экран | `F` |
| Снять выделение / выйти из режима цепочки | `Esc` |

### Сборка из исходников

После правок в папке `src/` пересоберите единый файл `XER_PERT_Viewer.html` командой (нужен только Python 3, без внешних пакетов):
```bash
python build_portable.py
```

---

## License / Лицензия

[MIT](LICENSE)
