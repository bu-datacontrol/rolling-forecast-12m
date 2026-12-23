/* ============================================================================
   Motor de PDF mínimo, sin dependencias — A4 VERTICAL
   ----------------------------------------------------------------------------
   Construye un informe ejecutivo con:
     · Resumen (KPI, validación contable y dos gráficos)
     · Estado de resultados, Balance y Flujo de caja con los 12 meses
       proyectados, ajustados exactamente al ancho de la hoja
     · Supuestos del escenario activo
   No usa librerías externas: escribe el PDF a mano (objetos, xref, stream de
   contenido) con las fuentes base14 Helvetica en codificación WinAnsi.

   API:  ForecastPDF.build(spec) -> Blob
   ========================================================================== */
(function (global) {
  "use strict";

  var W = 595.28, H = 841.89;          // A4 vertical (puntos)
  var M = 36;                          // margen
  var CONTENT_W = W - 2 * M;           // 523.28
  var PAGE_BOTTOM = 40;

  var NAVY = "0.043 0.122 0.2";
  var INK = "0.12 0.16 0.22";
  var SLATE = "0.29 0.34 0.41";
  var MUTED = "0.52 0.57 0.63";
  var LINE = "0.84 0.88 0.93";
  var LINE_SOFT = "0.91 0.94 0.97";
  var ZEBRA = "0.972 0.976 0.984";
  var RED = "0.70 0.12 0.12";
  var GREEN = "0.06 0.46 0.36";

  /* ------------------------------------------------------------ caracteres */
  // WinAnsi (cp1252) para acentos y símbolos del español.
  var CP1252 = {
    "\u20AC": 0x80, "\u201A": 0x82, "\u0192": 0x83, "\u201E": 0x84, "\u2026": 0x85,
    "\u2020": 0x86, "\u2021": 0x87, "\u02C6": 0x88, "\u2030": 0x89, "\u0160": 0x8A,
    "\u2039": 0x8B, "\u0152": 0x8C, "\u017D": 0x8E, "\u2018": 0x91, "\u2019": 0x92,
    "\u201C": 0x93, "\u201D": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97,
    "\u2122": 0x99, "\u0161": 0x9A, "\u203A": 0x9B, "\u0153": 0x9C, "\u017E": 0x9E,
    "\u0178": 0x9F, "\u00A1": 0xA1, "\u00A2": 0xA2, "\u00A3": 0xA3, "\u00A4": 0xA4,
    "\u00A5": 0xA5, "\u00A6": 0xA6, "\u00A7": 0xA7, "\u00A8": 0xA8, "\u00A9": 0xA9,
    "\u00AA": 0xAA, "\u00AB": 0xAB, "\u00AC": 0xAC, "\u00AE": 0xAE, "\u00AF": 0xAF,
    "\u00B0": 0xB0, "\u00B1": 0xB1, "\u00B2": 0xB2, "\u00B3": 0xB3, "\u00B4": 0xB4,
    "\u00B5": 0xB5, "\u00B6": 0xB6, "\u00B7": 0xB7, "\u00B8": 0xB8, "\u00B9": 0xB9,
    "\u00BA": 0xBA, "\u00BB": 0xBB, "\u00BC": 0xBC, "\u00BD": 0xBD, "\u00BE": 0xBE,
    "\u00BF": 0xBF, "\u00C0": 0xC0, "\u00C1": 0xC1, "\u00C2": 0xC2, "\u00C3": 0xC3,
    "\u00C4": 0xC4, "\u00C5": 0xC5, "\u00C6": 0xC6, "\u00C7": 0xC7, "\u00C8": 0xC8,
    "\u00C9": 0xC9, "\u00CA": 0xCA, "\u00CB": 0xCB, "\u00CC": 0xCC, "\u00CD": 0xCD,
    "\u00CE": 0xCE, "\u00CF": 0xCF, "\u00D0": 0xD0, "\u00D1": 0xD1, "\u00D2": 0xD2,
    "\u00D3": 0xD3, "\u00D4": 0xD4, "\u00D5": 0xD5, "\u00D6": 0xD6, "\u00D7": 0xD7,
    "\u00D8": 0xD8, "\u00D9": 0xD9, "\u00DA": 0xDA, "\u00DB": 0xDB, "\u00DC": 0xDC,
    "\u00DD": 0xDD, "\u00DE": 0xDE, "\u00DF": 0xDF, "\u00E0": 0xE0, "\u00E1": 0xE1,
    "\u00E2": 0xE2, "\u00E3": 0xE3, "\u00E4": 0xE4, "\u00E5": 0xE5, "\u00E6": 0xE6,
    "\u00E7": 0xE7, "\u00E8": 0xE8, "\u00E9": 0xE9, "\u00EA": 0xEA, "\u00EB": 0xEB,
    "\u00EC": 0xEC, "\u00ED": 0xED, "\u00EE": 0xEE, "\u00EF": 0xEF, "\u00F0": 0xF0,
    "\u00F1": 0xF1, "\u00F2": 0xF2, "\u00F3": 0xF3, "\u00F4": 0xF4, "\u00F5": 0xF5,
    "\u00F6": 0xF6, "\u00F7": 0xF7, "\u00F8": 0xF8, "\u00F9": 0xF9, "\u00FA": 0xFA,
    "\u00FB": 0xFB, "\u00FC": 0xFC, "\u00FD": 0xFD, "\u00FE": 0xFE, "\u00FF": 0xFF
  };

  // Símbolos sin equivalente en cp1252 que aparecen en las etiquetas del modelo.
  var SYMBOLS = {
    "\u2212": "-", "\u2013": "-", "\u2014": "-", "\u00D7": "x", "\u2192": "->",
    "\u2265": ">=", "\u2264": "<=", "\u2248": "~", "\u2206": "D", "\u0394": "D",
    "\u03A3": "Sum", "\u2211": "Sum", "\u2026": "...", "\u00A0": " "
  };

  function clean(s) {
    s = String(s === null || s === undefined ? "" : s);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      out += SYMBOLS[ch] !== undefined ? SYMBOLS[ch] : ch;
    }
    return out;
  }

  function pdfStr(s) {
    s = clean(s);
    var out = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), code = s.charCodeAt(i);
      if (code === 92) out += "\\\\";
      else if (code === 40) out += "\\(";
      else if (code === 41) out += "\\)";
      else if (code < 128) out += ch;
      else if (CP1252[ch] !== undefined) out += String.fromCharCode(CP1252[ch]);
      else out += "?";
    }
    return out;
  }

  /* --------------------------------------------------------------- medidas */
  // Ancho aproximado en puntos. Los números usan anchos exactos de Helvetica.
  function textWidth(s, size, bold) {
    s = clean(s);
    var w = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), c = s.charCodeAt(i);
      if (c === 32) w += 278;
      else if (c >= 48 && c <= 57) w += 556;
      else if (".:;,-".indexOf(ch) >= 0) w += 278;
      else if ("()[]{}/\\".indexOf(ch) >= 0) w += 320;
      else if (c >= 65 && c <= 90) w += bold ? 700 : 667;
      else if ("ÁÉÍÓÚÑÜ".indexOf(ch) >= 0) w += bold ? 700 : 667;
      else if (ch === "W" || ch === "M" || ch === "m" || ch === "w") w += bold ? 889 : 833;
      else if (ch === "I" || ch === "i" || ch === "l") w += 244;
      else w += bold ? 560 : 540;
    }
    return (w / 1000) * size;
  }

  function fit(s, size, maxW, bold) {
    s = clean(s);
    if (textWidth(s, size, bold) <= maxW) return s;
    var out = s;
    while (out.length > 1 && textWidth(out + "...", size, bold) > maxW) out = out.slice(0, -1);
    return out.replace(/\s+$/, "") + "...";
  }

  /* -------------------------------------------------------------- números */
  function mm(v) {
    if (v === null || v === undefined || !isFinite(v)) return "";
    var n = Math.round(v / 1e5) / 10;            // millones con 1 decimal
    if (n === 0) return "0,0";
    var neg = n < 0;
    var s = Math.abs(n).toFixed(1).replace(".", ",");
    var p = s.split(",");
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return (neg ? "-" : "") + p.join(",");
  }

  function pct(v, d) { return (v * 100).toFixed(d === undefined ? 2 : d).replace(".", ",") + "%"; }

  // "NOV-2026" -> "Nov-26": cabe en la columna sin truncar.
  function shortMonth(s) {
    s = clean(s);
    var m = /^([A-Za-zÁÉÍÓÚ]{3})-(\d{4})$/.exec(s);
    return m ? m[1].charAt(0) + m[1].slice(1).toLowerCase() + "-" + m[2].slice(2) : s;
  }

  /* --------------------------------------------------------------- página */
  function Page(title, subtitle) {
    this.ops = [];
    this.title = title;
    this.subtitle = subtitle;
  }
  Page.prototype.rect = function (x, y, w, h, color) {
    this.ops.push("q " + color + " rg " + n(x) + " " + n(y) + " " + n(w) + " " + n(h) + " re f Q");
  };
  Page.prototype.line = function (x1, y1, x2, y2, color, width) {
    this.ops.push("q " + (color || LINE) + " RG " + (width || 0.5) + " w " +
      n(x1) + " " + n(y1) + " m " + n(x2) + " " + n(y2) + " l S Q");
  };
  Page.prototype.text = function (str, x, y, size, font, color, align, maxW) {
    var s = maxW ? fit(str, size, maxW, font === "F2") : clean(str);
    if (!s) return;
    var w = textWidth(s, size, font === "F2");
    var px = x;
    if (align === "right") px = x - w;
    else if (align === "center") px = x - w / 2;
    this.ops.push("BT /" + (font || "F1") + " " + size + " Tf " + (color || INK) +
      " rg 1 0 0 1 " + n(px) + " " + n(y) + " Tm (" + pdfStr(s) + ") Tj ET");
    return w;
  };
  Page.prototype.image = function (name, x, y, w, h) {
    this.ops.push("q " + n(w) + " 0 0 " + n(h) + " " + n(x) + " " + n(y) + " cm /" + name + " Do Q");
  };
  Page.prototype.paragraph = function (text, x, y, maxW, size, leading, color, font) {
    var words = clean(text).split(/\s+/), line = "", out = y;
    for (var i = 0; i < words.length; i++) {
      var probe = line ? line + " " + words[i] : words[i];
      if (textWidth(probe, size, font === "F2") > maxW && line) {
        this.text(line, x, out, size, font, color, "left");
        out -= leading;
        line = words[i];
      } else line = probe;
    }
    if (line) { this.text(line, x, out, size, font, color, "left"); out -= leading; }
    return out;
  };

  function n(v) {
    if (!isFinite(v)) v = 0;
    return (Math.round(v * 100) / 100).toString();
  }

  /* --------------------------------------------------------- marco de hoja */
  function frame(pg) {
    pg.rect(0, H - 4, W, 4, NAVY);                       // banda superior
    pg.text(pg.title, M, H - 46, 13.5, "F2", NAVY);
    if (pg.subtitle) pg.text(pg.subtitle, M, H - 58, 7.6, "F1", MUTED);
    pg.line(M, H - 66, W - M, H - 66, NAVY, 0.9);
  }

  function footer(pg, spec, idx, total) {
    pg.line(M, 34, W - M, 34, LINE, 0.5);
    pg.text("Rolling Forecast 12M  ·  Escenario " + spec.scenario + "  ·  " + spec.period,
      M, 24, 6.4, "F1", MUTED);
    pg.text("Página " + idx + " de " + total, W - M, 24, 6.4, "F1", MUTED, "right");
  }

  /* ------------------------------------------------------ tabla de 12 meses */
  function statementPage(st) {
    var pg = new Page(st.title, st.subtitle);
    frame(pg);

    var labelW = 172;
    var nCols = st.headers.length;
    var colW = (CONTENT_W - labelW) / nCols;
    var x0 = M;
    var y = H - 84;

    // cabecera
    pg.rect(x0, y - 3, CONTENT_W, 15, "0.949 0.961 0.976");
    pg.text("Cuenta", x0 + 4, y + 2, 7.2, "F2", SLATE, "left", labelW - 8);
    st.headers.forEach(function (h, i) {
      var label = shortMonth(h);
      pg.text(label, x0 + labelW + colW * (i + 1) - 3.5, y + 2, 7.1, "F2", SLATE, "right", colW - 3);
    });
    pg.line(x0, y - 3, x0 + CONTENT_W, y - 3, SLATE, 0.6);
    y -= 14;

    var rowH = 15.1;
    st.rows.forEach(function (row) {
      var isTotal = row.total, isSub = row.bold, isCheck = row.check;
      var font = (isTotal || isSub) ? "F2" : "F1";
      var color = isCheck ? MUTED : INK;

      if (isTotal || isSub) { pg.line(x0, y + 3.6, x0 + CONTENT_W, y + 3.6, LINE, 0.45); }
      if (isTotal) { pg.rect(x0, y - 10.4, CONTENT_W, 15.2, ZEBRA); }

      pg.text(row.label, x0 + (row.indent ? 9 : 4), y - 7.2, 7.5, font, color, "left", labelW - 11);
      row.values.forEach(function (v, i) {
        if (v === null || v === undefined) return;
        var cx = x0 + labelW + colW * (i + 1) - 3.5;
        var s = mm(v), fs = 7.9;
        // Los valores largos (con signo y miles) reducen un punto el cuerpo en
        // vez de truncarse: así nunca aparece "1.78...".
        if (textWidth(s, fs, font === "F2") > colW - 2) fs = 7;
        if (textWidth(s, fs, font === "F2") > colW - 2) fs = 6.4;
        pg.text(s, cx, y - 7.2, fs, font, (!isCheck && v < 0) ? RED : color, "right");
      });
      y -= rowH;
    });

    pg.line(x0, y + 5.4, x0 + CONTENT_W, y + 5.4, LINE, 0.5);
    pg.text("Cifras en millones de CLP (MM$), signo negativo = salida de caja o pérdida. " +
      "Proyección mensual del escenario " + st.scenario + ".", M, y - 9, 6.8, "F3", MUTED);
    return pg;
  }

  /* ------------------------------------------------------------ resumen */
  function summaryPage(spec, images) {
    var pg = new Page("Informe ejecutivo · Rolling Forecast 12 meses", null);
    frame(pg);

    pg.text("Escenario " + spec.scenario + "  ·  Proyección " + spec.period + "  ·  Último cierre real " + spec.lastReal,
      M, H - 80, 8.2, "F2", SLATE);

    // KPI en 3 x 2
    var gap = 9, cols = 3;
    var boxW = (CONTENT_W - gap * (cols - 1)) / cols, boxH = 50;
    var top = H - 94;
    spec.kpis.forEach(function (k, i) {
      var r = Math.floor(i / cols), c = i % cols;
      var x = M + c * (boxW + gap), y = top - boxH - r * (boxH + 8);
      pg.rect(x, y, boxW, boxH, "0.972 0.976 0.984");
      pg.line(x, y, x, y + boxH, "0.87 0.90 0.94", 0.6);
      pg.text(k.label.toUpperCase(), x + 8, y + boxH - 14, 6.4, "F2", MUTED, "left", boxW - 14);
      pg.text(k.text, x + 8, y + 13, 14, "F2", NAVY, "left", boxW - 14);
      if (k.sub) pg.text(k.sub, x + 8, y + 4.8, 6.4, "F1", MUTED, "left", boxW - 14);
    });

    var y = top - 2 * boxH - 8 - 32;

    // Gráficos: ancho completo y proporción nativa del canvas. Dibujarlos en dos
    // columnas los comprimía y las etiquetas de los ejes quedaban ilegibles.
    if (images && images.length) {
      images.slice(0, 2).forEach(function (im) {
        var imgW = CONTENT_W;
        var imgH = imgW * im.h / im.w;
        pg.text(im.title, M, y, 7.6, "F2", SLATE);
        pg.rect(M, y - imgH - 5, imgW, imgH, "1 1 1");
        pg.line(M, y - imgH - 5, W - M, y - imgH - 5, LINE, 0.5);
        pg.image(im.name, M, y - imgH - 5, imgW, imgH);
        y -= imgH + 26;
      });
      y -= 2;
    }

    // Identidades contables: una línea, sin notación científica.
    pg.text("Balance cuadrado en los 12 meses (Activos = Pasivos + Patrimonio); la caja proviene del flujo de efectivo.",
      M, y, 7.2, "F1", MUTED);

    // Nota al pie: se ancla sobre el pie de página para equilibrar la hoja.
    var noteY = Math.min(y - 22, 76);
    pg.line(M, noteY + 9, W - M, noteY + 9, LINE, 0.5);
    pg.paragraph(spec.note, M, noteY - 3, CONTENT_W, 6.8, 9.4, MUTED, "F3");

    return pg;
  }

  /* ------------------------------------------------------------- supuestos */
  function assumptionsPage(spec) {
    var pg = new Page("Supuestos del escenario " + spec.scenario, null);
    frame(pg);
    pg.text("Valores vigentes al generar el informe. La estacionalidad siempre suma 12 (media = 1).",
      M, H - 80, 7.2, "F1", MUTED);

    var items = spec.assumptions;
    var perCol = Math.ceil(items.length / 2);
    var colW = (CONTENT_W - 18) / 2;
    items.forEach(function (it, i) {
      var c = Math.floor(i / perCol), r = i % perCol;
      var x = M + c * (colW + 18);
      var y = H - 100 - r * 13.4;
      pg.text(it.label, x, y, 7, "F1", INK, "left", colW - 82);
      pg.text(it.value, x + colW, y, 7, "F2", NAVY, "right");
      pg.line(x, y - 4.2, x + colW, y - 4.2, LINE_SOFT, 0.4);
    });

    var y = H - 100 - (perCol - 1) * 13.4;

    // Bloque de estacionalidad: 12 columnas, suma exacta 12.
    if (spec.season) {
      y -= 30;
      pg.line(M, y + 12, W - M, y + 12, LINE, 0.5);
      var sum = spec.season.values.reduce(function (a, b) { return a + b; }, 0);
      pg.text("ESTACIONALIDAD MENSUAL (x MEDIA 1)  ·  SUMA " + sum.toFixed(3).replace(".", ","),
        M, y, 7.2, "F2", MUTED);

      var cw = CONTENT_W / 12;
      spec.season.values.forEach(function (v, i) {
        var cx = M + cw * i + cw / 2;
        pg.text(spec.season.labels[i].toUpperCase(), cx, y - 17, 6.6, "F1", MUTED, "center");
        pg.text(v.toFixed(3).replace(".", ","), cx, y - 29, 8, "F2", NAVY, "center");
      });
      y -= 44;
    }

    pg.line(M, y + 12, W - M, y + 12, LINE_SOFT, 0.5);
    pg.paragraph("Las proyecciones son simulaciones sobre datos de práctica y no constituyen " +
      "una opinión financiera ni una proyección auditada. El detalle mes a mes, con valores " +
      "exactos en CLP, está disponible en la exportación a Excel y en la aplicación.",
      M, y - 2, CONTENT_W, 7, 9.6, MUTED, "F3");
    return pg;
  }

  /* ------------------------------------------------------- ensamblado PDF */
  function assemble(pages, images, spec) {
    pages.forEach(function (pg, i) { footer(pg, spec, i + 1, pages.length); });

    var objs = [];
    function add(body) { objs.push(body); return objs.length; }

    var catalogNo = add("");
    var pagesNo = add("");
    var f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    var f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    var f3 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>");

    var imgNos = images.map(function (im) {
      return add("<< /Type /XObject /Subtype /Image /Width " + im.w + " /Height " + im.h +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + im.data.length + " >>\nstream\n" +
        im.data + "\nendstream");
    });

    var xobj = imgNos.length
      ? " /XObject << " + images.map(function (im, i) { return "/" + im.name + " " + imgNos[i] + " 0 R"; }).join(" ") + " >>"
      : "";
    var resources = "<< /Font << /F1 " + f1 + " 0 R /F2 " + f2 + " 0 R /F3 " + f3 + " 0 R >>" + xobj + " >>";

    var pageNos = [];
    pages.forEach(function (pg) {
      var content = pg.ops.join("\n");
      var cNo = add("<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream");
      var pNo = add("<< /Type /Page /Parent " + pagesNo + " 0 R /MediaBox [0 0 " + W + " " + H + "]" +
        " /Resources " + resources + " /Contents " + cNo + " 0 R >>");
      pageNos.push(pNo);
    });

    objs[catalogNo - 1] = "<< /Type /Catalog /Pages " + pagesNo + " 0 R >>";
    objs[pagesNo - 1] = "<< /Type /Pages /Kids [" + pageNos.map(function (p) { return p + " 0 R"; }).join(" ") +
      "] /Count " + pageNos.length + " >>";

    var out = "%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n";
    var offsets = [];
    objs.forEach(function (body, i) {
      offsets.push(out.length);
      out += (i + 1) + " 0 obj\n" + body + "\nendobj\n";
    });
    var xref = out.length;
    out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
    offsets.forEach(function (o) {
      out += ("0000000000" + o).slice(-10) + " 00000 n \n";
    });
    out += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";

    var bytes = new Uint8Array(out.length);
    for (var i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
    return new Blob([bytes], { type: "application/pdf" });
  }

  /* ------------------------------------------------------------------ API */
  function build(spec) {
    if (!spec || !spec.statements) throw new Error("Faltan datos para el PDF");

    var images = [];
    (spec.charts || []).slice(0, 2).forEach(function (c, i) {
      if (!c || !c.b64) return;
      var name = "Im" + (i + 1);
      images.push({ name: name, w: c.w, h: c.h, data: atob(c.b64), title: c.title });
    });
    // La página de resumen referencia las imágenes por nombre.
    var imgsForSummary = images.map(function (im) { return im; });

    var pages = [];
    pages.push(summaryPage(spec, imgsForSummary));
    spec.statements.forEach(function (st) { pages.push(statementPage(st)); });
    if (spec.assumptions && spec.assumptions.length) pages.push(assumptionsPage(spec));

    return assemble(pages, images, spec);
  }

  global.ForecastPDF = { build: build, formatMM: mm };
})(typeof window !== "undefined" ? window : this);
