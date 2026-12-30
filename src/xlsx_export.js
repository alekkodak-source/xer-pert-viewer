/**
 * Zero-dependency Native .XLSX (OOXML) Exporter for Browser.
 * Uses uncompressed ZIP (STORE + CRC32) so no external zip library is required.
 * Opens cleanly in Microsoft Excel, LibreOffice, and Google Sheets with zero warnings,
 * full UTF-8 / Cyrillic support, bold styled headers, frozen top row, and auto-filter.
 */
(function (global) {
  "use strict";

  // Precompute CRC32 table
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

    let totalSize = 22; // End of central directory
    for (const e of entries) {
      totalSize += 30 + e.nameBytes.length + e.dataBytes.length; // Local header + data
      totalSize += 46 + e.nameBytes.length; // Central directory entry
    }

    const buf = new Uint8Array(totalSize);
    const dv = new DataView(buf.buffer);
    let pos = 0;

    // Local file headers + data
    for (const e of entries) {
      e.offset = pos;
      dv.setUint32(pos, 0x04034b50, true); pos += 4; // Signature
      dv.setUint16(pos, 20, true); pos += 2;         // Version needed
      dv.setUint16(pos, 0x0800, true); pos += 2;     // UTF-8 flag
      dv.setUint16(pos, 0, true); pos += 2;          // Method: STORE
      dv.setUint16(pos, 0, true); pos += 2;          // Mod time
      dv.setUint16(pos, 0, true); pos += 2;          // Mod date
      dv.setUint32(pos, e.crc, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint32(pos, e.dataBytes.length, true); pos += 4;
      dv.setUint16(pos, e.nameBytes.length, true); pos += 2;
      dv.setUint16(pos, 0, true); pos += 2;          // Extra length
      buf.set(e.nameBytes, pos); pos += e.nameBytes.length;
      buf.set(e.dataBytes, pos); pos += e.dataBytes.length;
    }

    const cdStart = pos;
    // Central directory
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

    // End of central directory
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

  function buildSheetXml(headers, rows, colWidths) {
    const numCols = headers.length;
    const lastCol = colLetters(Math.max(0, numCols - 1));
    const lastRow = rows.length + 1;

    const colsXml = colWidths
      ? "<cols>" + colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>"
      : "";

    const parts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
      colsXml,
      "<sheetData>",
    ];

    // Header row (style s="1" = bold + light blue fill)
    let hRow = '<row r="1" ht="22" customHeight="1">';
    for (let c = 0; c < numCols; c++) {
      hRow += `<c r="${colLetters(c)}1" t="inlineStr" s="1"><is><t>${xmlEsc(headers[c])}</t></is></c>`;
    }
    hRow += "</row>";
    parts.push(hRow);

    // Data rows
    for (let r = 0; r < rows.length; r++) {
      const rowData = rows[r];
      const rNum = r + 2;
      let line = `<row r="${rNum}">`;
      for (let c = 0; c < numCols; c++) {
        const val = rowData[c];
        if (val === null || val === undefined || val === "") continue;
        const ref = colLetters(c) + rNum;
        if (typeof val === "number" && Number.isFinite(val)) {
          line += `<c r="${ref}"><v>${val}</v></c>`;
        } else {
          line += `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(val)}</t></is></c>`;
        }
      }
      line += "</row>";
      parts.push(line);
    }

    parts.push("</sheetData>");
    if (numCols > 0) {
      parts.push(`<autoFilter ref="A1:${lastCol}${lastRow}"/>`);
    }
    parts.push("</worksheet>");
    return parts.join("");
  }

  function exportXlsxWorkbook(filename, sheets) {
    const safeSheets = sheets.map((s, idx) => ({
      name: String(s.name || `Sheet${idx + 1}`).replace(/[:\\/?*\[\]]/g, " ").slice(0, 31),
      xml: buildSheetXml(s.headers, s.rows, s.widths),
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

    const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2">' +
        '<font><sz val="10"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="3">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="2">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border><bottom style="thin"><color rgb="FF94A3B8"/></bottom></border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>' +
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
})(window);
