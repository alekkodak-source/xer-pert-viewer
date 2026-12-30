/**
 * Zero-dependency Native .XLSX (OOXML) Exporter for Browser.
 * Supports:
 * - Multiple sheets (Visual PERT Grid + Activities + Relationships)
 * - Styled cells (WBS level bands, Critical/Completed/Milestone/Normal PERT cards, arrows)
 * - Native Excel row outline grouping (outlineLevel + summaryBelow="0")
 * - Auto-height wrapped card cells, frozen top row, auto-filter, full UTF-8/Cyrillic
 */
(function (global) {
  "use strict";

  // Style indices matching xl/styles.xml below
  const XLSX_STYLE = {
    NORMAL: 0,
    HEADER: 1,
    WBS_L1: 2,
    WBS_L2: 3,
    WBS_L3: 4,
    CARD_NORMAL: 5,
    CARD_CRIT: 6,
    CARD_DONE: 7,
    CARD_MILE: 8,
    ARROW: 9,
    LANE_LABEL: 10,
  };

  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildStoreZip(files) {
    const encoder = new TextEncoder();
    const entries = files.map((f) => {
      const nameBytes = encoder.encode(f.name);
      const dataBytes = typeof f.data === "string" ? encoder.encode(f.data) : f.data;
      return { nameBytes, dataBytes, crc: crc32(dataBytes), offset: 0 };
    });

    let totalSize = 22;
    for (const e of entries) {
      totalSize += 30 + e.nameBytes.length + e.dataBytes.length;
      totalSize += 46 + e.nameBytes.length;
    }

    const buf = new Uint8Array(totalSize);
    const dv = new DataView(buf.buffer);
    let pos = 0;

    for (const e of entries) {
      e.offset = pos;
      dv.setUint32(pos, 0x04034b50, true); pos += 4;
      dv.setUint16(pos, 20, true); pos += 2;
      dv.setUint16(pos, 0x0800, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint32(pos, e.crc, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint16(pos, e.nameBytes.length, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      buf.set(e.nameBytes, pos); pos += e.nameBytes.length;
      buf.set(e.dataBytes, pos); pos += e.dataBytes.length;
    }

    const cdStart = pos;
    for (const e of entries) {
      dv.setUint32(pos, 0x02014b50, true); pos += 4;
      dv.setUint16(pos, 20, true); pos += 2;
      dv.setUint16(pos, 20, true); pos += 2;
      dv.setUint16(pos, 0x0800, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint32(pos, e.crc, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint16(pos, e.nameBytes.length, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;
      dv.setUint32(pos, 0, true); pos += 4;
      dv.setUint32(pos, e.offset, true); pos += 4;
      buf.set(e.nameBytes, pos); pos += e.nameBytes.length;
    }
    const cdSize = pos - cdStart;

    dv.setUint32(pos, 0x06054b50, true); pos += 4;
    dv.setUint16(pos, 0, true); pos += 2;
    dv.setUint16(pos, 0, true); pos += 2;
    dv.setUint16(pos, entries.length, true); pos += 2;
    dv.setUint16(pos, entries.length, true); pos += 2;
    dv.setUint32(pos, cdSize, true); pos += 4;
    dv.setUint32(pos, cdStart, true); pos += 4;
    dv.setUint16(pos, 0, true); pos += 2;

    return new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  }

  function xmlEsc(v) {
    return String(v ?? "")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function colLetters(idx) {
    let s = "";
    let n = idx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildSheetXml(sheet) {
    const headers = sheet.headers || [];
    const rows = sheet.rows || [];
    const colWidths = sheet.widths || null;
    const numCols = headers.length;
    const lastCol = colLetters(Math.max(0, numCols - 1));
    const lastRow = rows.length + 1;

    const colsXml = colWidths
      ? "<cols>" + colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>"
      : "";

    const paneXml = sheet.freezeColA
      ? '<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>'
      : '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>';

    const parts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    ];

    if (sheet.outlineSummaryAbove) {
      parts.push('<sheetPr><outlinePr summaryBelow="0"/></sheetPr>');
    }

    parts.push(`<sheetViews><sheetView workbookViewId="0">${paneXml}</sheetView></sheetViews>`);
    if (colsXml) parts.push(colsXml);
    parts.push("<sheetData>");

    // Header row
    let hRow = '<row r="1" ht="22" customHeight="1">';
    for (let c = 0; c < numCols; c++) {
      hRow += `<c r="${colLetters(c)}1" t="inlineStr" s="1"><is><t>${xmlEsc(headers[c])}</t></is></c>`;
    }
    hRow += "</row>";
    parts.push(hRow);

    // Data rows (supports plain array OR { cells, ht, outlineLevel, hidden })
    for (let r = 0; r < rows.length; r++) {
      const entry = rows[r];
      const isObj = entry && !Array.isArray(entry);
      const cells = isObj ? entry.cells : entry;
      const rNum = r + 2;

      let attrs = `r="${rNum}"`;
      if (isObj && entry.ht) attrs += ` ht="${entry.ht}" customHeight="1"`;
      if (isObj && entry.outlineLevel && entry.outlineLevel > 0) {
        attrs += ` outlineLevel="${Math.min(7, entry.outlineLevel)}"`;
      }
      if (isObj && entry.hidden) attrs += ` hidden="1"`;

      let line = `<row ${attrs}>`;
      for (let c = 0; c < cells.length; c++) {
        const raw = cells[c];
        if (raw === null || raw === undefined || raw === "") continue;
        const isCellObj = typeof raw === "object" && raw !== null && ("v" in raw || "s" in raw);
        const val = isCellObj ? raw.v : raw;
        const styleAttr = isCellObj && raw.s ? ` s="${raw.s}"` : "";
        const ref = colLetters(c) + rNum;

        if (val === null || val === undefined || val === "") {
          if (styleAttr) line += `<c r="${ref}"${styleAttr}/>`;
          continue;
        }
        if (typeof val === "number" && Number.isFinite(val)) {
          line += `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
        } else {
          line += `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
        }
      }
      line += "</row>";
      parts.push(line);
    }

    parts.push("</sheetData>");
    if (sheet.autoFilter !== false && numCols > 0) {
      parts.push(`<autoFilter ref="A1:${lastCol}${lastRow}"/>`);
    }
    parts.push("</worksheet>");
    return parts.join("");
  }

  function exportXlsxWorkbook(filename, sheets) {
    const safeSheets = sheets.map((s, idx) => ({
      name: String(s.name || `Sheet${idx + 1}`).replace(/[:\\/?*\[\]]/g, " ").slice(0, 31),
      xml: buildSheetXml(s),
    }));

    const contentTypes = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
      ...safeSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
      "</Types>",
    ].join("");

    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      "</Relationships>";

    const wbXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      "<sheets>",
      ...safeSheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`),
      "</sheets></workbook>",
    ].join("");

    const wbRels = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      ...safeSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
      `<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
      "</Relationships>",
    ].join("");

    // Styles:
    // 0=normal, 1=header, 2=WBS L0/1 (blue), 3=WBS L2/3 (violet), 4=WBS L4+ (green),
    // 5=card normal, 6=card crit (red), 7=card done (green), 8=card mile (amber),
    // 9=arrow, 10=lane label
    const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="4">' +
        '<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
        '<font><sz val="9.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="12"/><color rgb="FF64748B"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="10">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFEDE9FE"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="7">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border><bottom style="thin"><color rgb="FF94A3B8"/></bottom></border>' +
        '<border><left style="thin"><color rgb="FF94A3B8"/></left><right style="thin"><color rgb="FF94A3B8"/></right><top style="thin"><color rgb="FF94A3B8"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom></border>' +
        '<border><left style="medium"><color rgb="FFDC2626"/></left><right style="thin"><color rgb="FFDC2626"/></right><top style="thin"><color rgb="FFDC2626"/></top><bottom style="thin"><color rgb="FFDC2626"/></bottom></border>' +
        '<border><left style="medium"><color rgb="FF10B981"/></left><right style="thin"><color rgb="FF10B981"/></right><top style="thin"><color rgb="FF10B981"/></top><bottom style="thin"><color rgb="FF10B981"/></bottom></border>' +
        '<border><left style="medium"><color rgb="FFD97706"/></left><right style="thin"><color rgb="FFD97706"/></right><top style="thin"><color rgb="FFD97706"/></top><bottom style="thin"><color rgb="FFD97706"/></bottom></border>' +
        '<border><right style="thin"><color rgb="FFCBD5E1"/></right><bottom style="thin"><color rgb="FFE2E8F0"/></bottom></border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="11">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="2" fillId="6" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="2" fillId="7" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="2" fillId="8" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="2" fillId="9" borderId="5" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="6" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
      '</cellXfs>' +
      "</styleSheet>";

    const zipFiles = [
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rels },
      { name: "xl/workbook.xml", data: wbXml },
      { name: "xl/_rels/workbook.xml.rels", data: wbRels },
      { name: "xl/styles.xml", data: stylesXml },
      ...safeSheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
    ];

    const blob = buildStoreZip(zipFiles);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename.endsWith(".xlsx") ? filename : filename + ".xlsx";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  global.exportXlsxWorkbook = exportXlsxWorkbook;
  global.XLSX_STYLE = XLSX_STYLE;
})(window);
