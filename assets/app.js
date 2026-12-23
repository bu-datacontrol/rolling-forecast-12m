/* ============================================================================
 * app.js — Interfaz del simulador. Sin dependencias salvo Chart.js (vendor).
 * ==========================================================================*/
(function () {
  "use strict";

  var DATA = window.FORECAST_DATA;
  var Engine = window.FinEngine;
  if (!DATA || !Engine) {
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">' +
      '<h2>No se pudo iniciar la aplicación</h2>' +
      '<p>Verifique que existan <code>assets/data.js</code> y <code>assets/engine.js</code>.</p></div>';
    return;
  }

  /* ------------------------------------------------------------- constantes */
  var HIST = DATA.history.months;
  var N_HIST = HIST.length;
  var FC = DATA.meta.forecastMonths;               // 12
  var ALL = HIST.concat(FC);
  var SC_KEYS = ["base", "optimista", "pesimista"];
  var SC_LABEL = { base: "Base", optimista: "Optimista", pesimista: "Pesimista" };
  var SC_COLOR = { base: "#2563eb", optimista: "#0f766e", pesimista: "#b45309" };
  var SC_DASH = { base: [], optimista: [5, 3], pesimista: [2, 3] };
  var STORE_KEY = "rf4.config.v1";
  var RANGE_LABELS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dec"];
  var KPI_DEFS = [
    { group: "Liquidez", items: [
      { key: "current", label: "Razón corriente", kind: "x", dec: 2,
        note: "Activo corriente / pasivo corriente." },
      { key: "acid", label: "Razón ácida", kind: "x", dec: 2,
        note: "(Activo corriente − inventarios) / pasivo corriente." }
    ]},
    { group: "Rentabilidad", items: [
      { key: "gross", label: "Margen bruto", kind: "pct", dec: 1,
        note: "Margen de contribución / ingresos." },
      { key: "ebitda", label: "Margen EBITDA", kind: "pct", dec: 1,
        note: "EBITDA / ingresos." },
      { key: "ebit", label: "Margen EBIT", kind: "pct", dec: 1,
        note: "EBIT / ingresos." },
      { key: "net", label: "Margen neto", kind: "pct", dec: 1,
        note: "Utilidad neta / ingresos." },
      { key: "roa", label: "ROA", kind: "pct", dec: 2,
        note: "Utilidad neta / activos totales de cierre. Mensual, no anualizado." },
      { key: "roe", label: "ROE", kind: "pct", dec: 2,
        note: "Utilidad neta / patrimonio de cierre. Mensual, no anualizado." }
    ]},
    { group: "Capital de trabajo", items: [
      { key: "nof", label: "NOF / ventas", kind: "pct", dec: 1,
        note: "(Cuentas por cobrar + inventarios − cuentas por pagar) / ventas del mes." }
    ]}
  ];

  /* ------------------------------------------------------------ formatters */
  var nf0 = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 });
  var nf1 = new Intl.NumberFormat("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function fmt(n) {
    if (n === null || n === undefined || !isFinite(n)) return "—";
    var r = Math.round(n);
    return nf0.format(r === 0 ? 0 : r);   // evita mostrar "-0"
  }
  function fmtM(n) {
    if (n === null || n === undefined || !isFinite(n)) return "—";
    return nf1.format(n / 1e6) + " M";
  }
  function pct(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return "—";
    return (n * 100).toFixed(d === undefined ? 1 : d) + "%";
  }
  function pp(n, d) {
    if (!isFinite(n)) return "—";
    return (n >= 0 ? "+" : "") + n.toFixed(d === undefined ? 1 : d) + " pp";
  }
  function sgn(n, d) {
    if (!isFinite(n)) return "—";
    return (n >= 0 ? "+" : "") + (n * 100).toFixed(d === undefined ? 1 : d) + "%";
  }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // Migra configuraciones guardadas con el antiguo driver único
  // (fixedCostGrowth) a los dos drivers independientes actuales.
  function mergeSavedDrivers(baseD, savedD) {
    var out = Object.assign(clone(baseD), savedD || {});
    if (savedD) {
      var legacy = savedD.fixedCostGrowth;
      if (savedD.remGrowth == null && legacy != null) out.remGrowth = legacy;
      if (savedD.gaGrowth == null && legacy != null) out.gaGrowth = legacy;
    }
    delete out.fixedCostGrowth;
    return out;
  }

  /* ------------------------------------------------------------------ estado */
  var state = {
    active: "base",
    drivers: {
      base: clone(DATA.scenarios.base.drivers),
      optimista: clone(DATA.scenarios.optimista.drivers),
      pesimista: clone(DATA.scenarios.pesimista.drivers)
    },
    range: "fc",
    tab: "eerr"
  };
  var results = {};

  /* -------------------------------------------------------------- metadatos */
  var SPEC = [
    {
      group: "Ingresos", color: "#2563eb", icon: "↗", items: [
        { key: "growthAnnual", label: "Crecimiento anual de ventas", kind: "pct", min: -20, max: 25, step: 0.1, dec: 2,
          note: "Tasa compuesta sobre ventas desestacionalizadas (estimada por OLS-24m).", shock: 2, shockUnit: "pp" },
        { key: "levelAdj", label: "Ajuste de nivel · precio/volumen", kind: "pct", min: -30, max: 30, step: 0.5, dec: 1,
          note: "Escala toda la curva de ventas. El archivo no permite separar precio de volumen.", shock: 5, shockUnit: "pp" },
        { type: "season", label: "Estacionalidad mensual" }
      ]
    },
    {
      group: "Costos y gastos", color: "#0f766e", icon: "≡", items: [
        { key: "cogsPct", label: "Costo de ventas (% de ingresos)", kind: "pct", min: 30, max: 80, step: 0.1, dec: 2,
          note: "Determina el margen bruto: margen = 100% − costo%.", shock: 2, shockUnit: "pp" },
        { key: "remFixed", label: "Remuneraciones fijas", kind: "clp", min: 5e6, max: 60e6, step: 100e3, dec: 0,
          note: "Nivel mensual base: promedio de los últimos 12 meses. Crece solo con el supuesto de remuneraciones.", shock: 0.1, shockUnit: "%" },
        { key: "remGrowth", label: "Crecimiento anual de remuneraciones", kind: "pct", min: -10, max: 15, step: 0.1, dec: 2,
          note: "Variación del promedio de los últimos 12 meses contra los 12 anteriores. Solo afecta remuneraciones.", shock: 2, shockUnit: "pp" },
        { key: "gcVarPct", label: "Gastos comerciales (% de ingresos)", kind: "pct", min: 0, max: 15, step: 0.05, dec: 2,
          note: "Comisiones y variables de venta. Se calculan como % de ingresos; no usan crecimiento fijo.", shock: 1, shockUnit: "pp" },
        { key: "gaFixed", label: "Gastos de administración fijos", kind: "clp", min: 2e6, max: 40e6, step: 100e3, dec: 0,
          note: "Nivel mensual base: promedio de los últimos 12 meses. Crece solo con el supuesto de administración.", shock: 0.1, shockUnit: "%" },
        { key: "gaGrowth", label: "Crecimiento anual de administración", kind: "pct", min: -10, max: 15, step: 0.1, dec: 2,
          note: "Variación del promedio de los últimos 12 meses contra los 12 anteriores. Solo afecta administración.", shock: 2, shockUnit: "pp" },
        { key: "daMethod", label: "Método de depreciación", type: "select",
          options: [["vida_util", "Vida útil sobre PPE bruto"], ["constante", "Monto constante mensual"]] },
        { key: "usefulLifeMonths", label: "Vida útil del PPE", kind: "months", min: 24, max: 120, step: 1, dec: 0,
          note: "Meses. Calibrada para reproducir la D&A histórica de 17,0M/mes.", shock: -12, shockUnit: "meses", onlyIf: "vida_util" },
        { key: "daConstant", label: "D&A constante mensual", kind: "clp", min: 5e6, max: 40e6, step: 250e3, dec: 0,
          note: "Monto total de depreciación más amortización.", shock: 0.1, shockUnit: "%", onlyIf: "constante" }
      ]
    },
    {
      group: "Capital de trabajo", color: "#7c3aed", icon: "◷", items: [
        { key: "dso", label: "DSO · días de cobranza", kind: "days", min: 0, max: 90, step: 0.5, dec: 1,
          note: "Cuentas por cobrar = DSO/30 × ventas. Se asume que el 100% de las ventas es a crédito.", shock: 5, shockUnit: "días" },
        { key: "dio", label: "DIO · días de inventario", kind: "days", min: 0, max: 120, step: 0.5, dec: 1,
          note: "Inventarios = DIO/30 × costo de ventas.", shock: 5, shockUnit: "días" },
        { key: "dpo", label: "DPO · días de pago a proveedores", kind: "days", min: 0, max: 90, step: 0.5, dec: 1,
          note: "Cuentas por pagar = DPO/30 × costo de ventas (se aproxima compras ≈ costo).", shock: 5, shockUnit: "días" },
        { key: "payrollDays", label: "Remuneraciones por pagar", kind: "days", min: 0, max: 45, step: 0.5, dec: 1,
          note: "Días de remuneración acumulados como pasivo.", shock: 5, shockUnit: "días" },
        { key: "taxDays", label: "Impuestos por pagar", kind: "days", min: 0, max: 60, step: 0.5, dec: 1,
          note: "Días de impuesto devengado pendiente de pago.", shock: 5, shockUnit: "días" },
        { key: "ocaGrowth", label: "Variación de otros activos corrientes", kind: "clp", min: -2e6, max: 3e6, step: 50e3, dec: 0,
          note: "Variación mensual en CLP (histórico: +250.000/mes).", shock: 0.5, shockUnit: "%" }
      ]
    },
    {
      group: "Inversión y financiamiento", color: "#b45309", icon: "◧", items: [
        { key: "capexPct", label: "CAPEX (% de ingresos)", kind: "pct", min: 0, max: 15, step: 0.1, dec: 2,
          note: "Aumenta PPE bruto y, por vida útil, la depreciación futura.", shock: 1, shockUnit: "pp" },
        { key: "newDebt", label: "Nuevos préstamos", kind: "clp", min: 0, max: 30e6, step: 250e3, dec: 0,
          note: "Giro mensual de deuda nueva.", shock: 0.5, shockUnit: "%" },
        { key: "amortDebt", label: "Amortización de deuda", kind: "clp", min: 0, max: 10e6, step: 10e3, dec: 0,
          note: "Pago mensual de capital.", shock: 0.2, shockUnit: "%" },
        { key: "interestRate", label: "Tasa de interés de la deuda", kind: "pct", min: 0, max: 20, step: 0.05, dec: 2,
          note: "Tasa anual efectiva sobre saldo inicial.", shock: 1, shockUnit: "pp" },
        { key: "finIncomeRate", label: "Rentabilidad de la caja", kind: "pct", min: 0, max: 8, step: 0.05, dec: 2,
          note: "Ingreso financiero anual sobre caja inicial.", shock: 1, shockUnit: "pp" },
        { key: "otherResults", label: "Otros resultados no operacionales", kind: "clp", min: -8e6, max: 8e6, step: 1e3, dec: 0,
          note: "Partida mensual (histórico: promedio 12m).", shock: 0.5, shockUnit: "%" }
      ]
    },
    {
      group: "Impuestos, dividendos y caja", color: "#0e7490", icon: "◉", items: [
        { key: "taxRate", label: "Tasa de impuesto a la renta", kind: "pct", min: 0, max: 40, step: 0.5, dec: 1,
          note: "Se aplica sobre utilidad antes de impuestos (sin beneficio en pérdidas).", shock: 5, shockUnit: "pp" },
        { key: "dividendPayout", label: "Dividendos (% utilidad neta)", kind: "pct", min: 0, max: 100, step: 1, dec: 0,
          note: "Pago de dividendos del mismo mes.", shock: 20, shockUnit: "pp" },
        { key: "minCash", label: "Caja mínima de política", kind: "clp", min: 0, max: 2000e6, step: 25e6, dec: 0,
          note: "Si la caja proyectada cae por debajo, se activa la regla de financiamiento. Súbalo para estresar la liquidez.", shock: 0.5, shockUnit: "%" },
        { key: "autoFinancing", label: "Financiamiento automático del déficit", type: "toggle",
          note: "Gira revolver para mantener la caja mínima; si se desactiva, se muestra el déficit." },
        { key: "revolverRate", label: "Tasa del revolver", kind: "pct", min: 0, max: 25, step: 0.25, dec: 2,
          note: "Costo anual de la línea de crédito de contingencia.", shock: 2, shockUnit: "pp" }
      ]
    }
  ];

  /* --------------------------------------------------------------- helpers */
  var RANGE_START = { fc: N_HIST, last: N_HIST - 1, all: 0 };
  function activeDrivers() { return state.drivers[state.active]; }
  function hist(key, src) { return DATA.history[src || "eerr"][key]; }

  function compute() {
    SC_KEYS.forEach(function (k) { results[k] = Engine.run(DATA, state.drivers[k]); });
  }

  function cols(rangeKey) {
    var key = RANGE_START[rangeKey] !== undefined ? rangeKey : state.range;
    var start = RANGE_START[key] === undefined ? N_HIST : RANGE_START[key];
    return {
      key: key,
      start: start,
      nHist: N_HIST - start,
      labels: HIST.slice(start).concat(FC)
    };
  }

  function series(hArr, fArr, nHist) {
    var h = hArr ? hArr.slice(N_HIST - nHist) : new Array(nHist).fill(null);
    return h.concat(fArr);
  }

  /* --------------------------------------------------------------- render */
  var rafPending = false;
  function scheduleRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      compute();
      renderKPIs();
      renderAlerts();
      renderCharts();
      renderTable();
      persist();
    });
  }

  /* ------------------------------------------------------------------ KPIs */
  function renderKPIs() {
    var r = results[state.active], b = results.base, k = r.kpis;
    var lastFcLbl = FC[FC.length - 1];
    var lastRealLbl = HIST[HIST.length - 1];
    var revDelta = k.revenueGrowth;
    var niMargin = k.netMargin;
    var fcfMargin = k.fcf12 / k.revenue12;
    var cashDelta = k.cashEnd - DATA.anchors.cash;
    var debtDelta = k.debtEnd - DATA.anchors.termDebt;

    var cards = [
      { label: "Ingresos 12m", value: fmt(k.revenue12), sub: '<span class="delta ' + (revDelta >= 0 ? "up" : "down") + '">' + sgn(revDelta) + '</span> vs 12m real', cls: "" },
      { label: "EBITDA 12m", value: fmt(k.ebitda12), sub: "margen " + pct(k.ebitdaMargin), cls: k.ebitdaMargin < 0.15 ? "bad" : (k.ebitdaMargin < 0.18 ? "warn" : "good") },
      { label: "Utilidad neta 12m", value: fmt(k.netIncome12), sub: "margen " + pct(niMargin), cls: k.netIncome12 <= 0 ? "bad" : "good" },
      { label: "Flujo de caja libre", value: fmt(k.fcf12), sub: pct(fcfMargin) + " de ingresos", cls: k.fcf12 < 0 ? "bad" : "" },
      { label: "Caja final (" + lastFcLbl + ")", value: fmt(k.cashEnd), sub: '<span class="delta ' + (cashDelta >= 0 ? "up" : "down") + '">' + (cashDelta >= 0 ? "+" : "") + fmt(cashDelta) + '</span> vs ' + lastRealLbl, cls: k.minCashMonth < activeDrivers().minCash ? "bad" : "good" },
      { label: "Deuda final", value: fmt(k.debtEnd), sub: k.revolverEnd > 0.5 ? '<span class="delta down">revolver ' + fmt(k.revolverEnd) + '</span>' : "sin déficit de caja", cls: k.revolverEnd > 0.5 ? "warn" : "" }
    ];

    document.getElementById("kpis").innerHTML = cards.map(function (c) {
      return '<article class="kpi ' + c.cls + '">' +
        '<div class="kpi-label">' + esc(c.label) + '</div>' +
        '<div class="kpi-value">' + c.value + '</div>' +
        '<div class="kpi-sub">' + c.sub + '</div></article>';
    }).join("");

    if (state.active !== "base") {
      var dNi = results[state.active].kpis.netIncome12 - b.kpis.netIncome12;
      var dEb = results[state.active].kpis.ebitda12 - b.kpis.ebitda12;
      document.getElementById("ebitdaNote").innerHTML =
        esc(SC_LABEL[state.active]) + " · ΔEBITDA " + (dEb >= 0 ? "+" : "") + fmt(dEb) +
        " · ΔUN " + (dNi >= 0 ? "+" : "") + fmt(dNi) + " vs Base";
    } else {
      document.getElementById("ebitdaNote").textContent = "Base";
    }
  }

  /* ---------------------------------------------------------------- alerts */
  function renderAlerts() {
    var r = results[state.active], d = activeDrivers(), k = r.kpis;
    var out = [];
    if (r.checks.ok) {
      out.push({ cls: "ok", txt: "Balance cuadrado en los 12 meses (Activos = Pasivos + Patrimonio); la caja del balance proviene del flujo de efectivo." });
    } else {
      out.push({ cls: "bad", txt: "Descuadre contable: Activos − (Pasivos + Patrimonio) = " + r.checks.balanceMax.toExponential(1) });
    }
    if (k.minCashMonth < d.minCash - 1) {
      out.push({ cls: d.autoFinancing ? "warn" : "bad", txt: "Caja por debajo del mínimo de " + fmt(d.minCash) + (d.autoFinancing ? " (cubierta con revolver)" : " y sin financiamiento automático: déficit de liquidez.") });
    }
    if (k.ebitdaMargin < 0.15) out.push({ cls: "bad", txt: "Margen EBITDA " + pct(k.ebitdaMargin) + " bajo el piso de 15%." });
    else if (k.ebitdaMargin > 0.30) out.push({ cls: "warn", txt: "Margen EBITDA " + pct(k.ebitdaMargin) + " sobre el techo de 30% del modelo." });
    if (k.netIncome12 <= 0) out.push({ cls: "bad", txt: "La utilidad neta acumulada de los 12 meses es negativa." });
    if (k.revolverEnd > 0.5) out.push({ cls: "warn", txt: "Necesidad de financiamiento: revolver de " + fmt(k.revolverEnd) + " al cierre." });

    document.getElementById("alerts").innerHTML = out.slice(0, 4).map(function (a) {
      return '<div class="alert ' + a.cls + '"><span class="ico">' + (a.cls === "ok" ? "✓" : "!") + '</span><span>' + a.txt + '</span></div>';
    }).join("");
  }

  /* ---------------------------------------------------------------- charts */
  var shadePlugin = {
    id: "shade",
    beforeDatasetsDraw: function (chart) {
      var from = chart.options.plugins && chart.options.plugins.shade && chart.options.plugins.shade.from;
      if (from === undefined || from === null) return;
      var x = chart.scales.x.getPixelForValue(from - 0.5);
      var area = chart.chartArea;
      var ctx = chart.ctx;
      ctx.save();
      ctx.fillStyle = "rgba(37,99,235,0.055)";
      ctx.fillRect(x, area.top, area.right - x, area.bottom - area.top);
      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(37,99,235,0.45)";
      ctx.lineWidth = 1;
      ctx.moveTo(x, area.top);
      ctx.lineTo(x, area.bottom);
      ctx.stroke();
      ctx.restore();
    }
  };

  var CHART_DEFAULTS = {
    font: { family: "-apple-system,Segoe UI,Roboto,sans-serif", size: 10 },
    color: "#64748b"
  };
  var charts = {};

  function chartOpts(extra) {
    var base = {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: true, labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: "circle", font: { size: 10 }, padding: 10 } },
        tooltip: {
          backgroundColor: "rgba(11,31,51,.94)", padding: 8, cornerRadius: 6, titleFont: { size: 11 }, bodyFont: { size: 11 },
          callbacks: {
            label: function (c) {
              var v = c.parsed.y;
              if (v === null || v === undefined) return null;
              var suffix = (c.dataset.yAxisID === "y2" || (c.dataset.unit === "%")) ? "%" : "";
              return c.dataset.label + ": " + (suffix ? v.toFixed(2) + suffix : fmt(v));
            }
          }
        },
        shade: { from: null }
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 14, font: { size: 9 } } },
        y: { grid: { color: "#eef2f7" }, border: { display: false }, ticks: { font: { size: 9 }, callback: function (v) { return Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(0) + "M" : v; } } }
      }
    };
    if (extra) {
      Object.keys(extra).forEach(function (k) {
        if (k === "scales") {
          Object.keys(extra.scales).forEach(function (s) { base.scales[s] = extra.scales[s]; });
        } else if (k === "plugins") {
          Object.keys(extra.plugins).forEach(function (p) { base.plugins[p] = extra.plugins[p]; });
        } else base[k] = extra[k];
      });
    }
    return base;
  }

  function draw(id, cfg) {
    var el = document.getElementById(id);
    if (!el || !window.Chart) return;
    if (charts[id]) {
      charts[id].data = cfg.data;
      charts[id].options = cfg.options;
      charts[id].update("none");
      return;
    }
    charts[id] = new Chart(el.getContext("2d"), cfg);
  }

  function renderCharts() {
    if (!window.Chart) return;
    Chart.defaults.font.family = CHART_DEFAULTS.font.family;
    Chart.defaults.font.size = 10;
    Chart.defaults.color = CHART_DEFAULTS.color;
    if (!Chart.registry.plugins.get("shade")) Chart.register(shadePlugin);

    // Los gráficos mantienen siempre la historia completa (50m) para dar contexto;
    // el selector de rango solo afecta a las tablas.
    var c = cols("all");
    var r = results[state.active];
    var start = c.start, nH = c.nHist;

    /* --- 1. Ingresos */
    var revHist = hist("revenue").slice(start);
    var dsRev = [
      { label: "Real", data: revHist.concat(new Array(12).fill(null)),
        borderColor: "#94a3b8", backgroundColor: "rgba(148,163,184,.12)", borderWidth: 2, pointRadius: 0, tension: .25, fill: true }
    ];
    SC_KEYS.forEach(function (k) {
      var f = results[k].revenue;
      var arr = new Array(nH).fill(null);
      arr[nH - 1] = revHist[nH - 1];
      dsRev.push({
        label: SC_LABEL[k], data: arr.concat(f),
        borderColor: SC_COLOR[k], borderWidth: k === state.active ? 2.4 : 1.2,
        borderDash: SC_DASH[k], pointRadius: 0, tension: .25,
        hidden: false
      });
    });
    draw("chRevenue", {
      type: "line",
      data: { labels: c.labels, datasets: dsRev },
      options: chartOpts({ plugins: { shade: { from: nH } } })
    });

    /* --- 2. EBITDA + margen */
    var ebHist = hist("ebitda").slice(start);
    var ebFc = r.ebitda;
    var ebAll = ebHist.concat(ebFc);
    var mHist = ebHist.map(function (v, i) { return v / hist("revenue")[N_HIST - nH + i] * 100; });
    var mFc = ebFc.map(function (v, i) { return v / r.revenue[i] * 100; });
    draw("chEbitda", {
      type: "bar",
      data: {
        labels: c.labels,
        datasets: [
          { label: "EBITDA", data: ebAll, backgroundColor: ebAll.map(function (_, i) { return i < nH ? "#cbd5e1" : SC_COLOR[state.active]; }), borderRadius: 2, order: 3 },
          { label: "Margen EBITDA (%)", data: mHist.concat(mFc), type: "line", yAxisID: "y2",
            borderColor: "#0f172a", borderWidth: 1.6, pointRadius: 0, tension: .3, unit: "%", order: 1 }
        ]
      },
      options: chartOpts({
        plugins: { shade: { from: nH } },
        scales: {
          y2: { position: "right", grid: { display: false }, border: { display: false },
                ticks: { font: { size: 9 }, callback: function (v) { return v.toFixed(0) + "%"; } }, min: 0, max: 40 }
        }
      })
    });

    /* --- 3. Utilidad neta (3 escenarios) */
    var niHist = hist("netIncome").slice(start);
    var dsNI = [{ label: "Real", data: niHist.concat(new Array(12).fill(null)), borderColor: "#94a3b8", borderWidth: 2, pointRadius: 0, tension: .25 }];
    SC_KEYS.forEach(function (k) {
      var arr = new Array(nH).fill(null);
      arr[nH - 1] = niHist[nH - 1];
      dsNI.push({ label: SC_LABEL[k], data: arr.concat(results[k].netIncome), borderColor: SC_COLOR[k],
        borderWidth: k === state.active ? 2.4 : 1.2, borderDash: SC_DASH[k], pointRadius: 0, tension: .25 });
    });
    draw("chNetIncome", {
      type: "line", data: { labels: c.labels, datasets: dsNI },
      options: chartOpts({ plugins: { shade: { from: nH } } })
    });

    /* --- 4. Caja y deuda */
    var cashH = hist("cash", "balance").slice(start);
    var debtH = hist("debtCurrent", "balance").slice(start).map(function (v, i) { return v + hist("debtNonCurrent", "balance")[N_HIST - nH + i]; });
    draw("chCash", {
      type: "line",
      data: {
        labels: c.labels,
        datasets: [
          { label: "Caja", data: cashH.concat(r.cash), borderColor: "#2563eb", backgroundColor: "rgba(37,99,235,.10)", fill: true, borderWidth: 2, pointRadius: 0, tension: .25 },
          { label: "Deuda financiera", data: debtH.concat(r.totalDebt), borderColor: "#b45309", borderWidth: 2, pointRadius: 0, tension: .25, yAxisID: "y2" }
        ]
      },
      options: chartOpts({
        plugins: { shade: { from: nH } },
        scales: { y2: { position: "right", grid: { display: false }, border: { display: false },
          ticks: { font: { size: 9 }, callback: function (v) { return (v / 1e6).toFixed(0) + "M"; } } } }
      })
    });

    /* --- 5. Capital de trabajo */
    var arH = hist("ar", "balance").slice(start), invH = hist("inventory", "balance").slice(start), apH = hist("ap", "balance").slice(start);
    draw("chWC", {
      type: "line",
      data: {
        labels: c.labels,
        datasets: [
          { label: "Cuentas por cobrar", data: arH.concat(r.ar), borderColor: "#2563eb", borderWidth: 2, pointRadius: 0, tension: .25 },
          { label: "Inventarios", data: invH.concat(r.inventory), borderColor: "#0f766e", borderWidth: 2, pointRadius: 0, tension: .25 },
          { label: "Cuentas por pagar", data: apH.concat(r.ap), borderColor: "#b45309", borderWidth: 2, pointRadius: 0, tension: .25, borderDash: [4, 3] }
        ]
      },
      options: chartOpts({ plugins: { shade: { from: nH } } })
    });

    /* --- 6. Comparación escenarios */
    var metrics = [
      { label: "Ingresos", key: "revenue12" },
      { label: "EBITDA", key: "ebitda12" },
      { label: "Utilidad neta", key: "netIncome12" },
      { label: "FCF", key: "fcf12" }
    ];
    draw("chScenarios", {
      type: "bar",
      data: {
        labels: metrics.map(function (m) { return m.label; }),
        datasets: SC_KEYS.map(function (k) {
          return {
            label: SC_LABEL[k],
            data: metrics.map(function (m) { return results[k].kpis[m.key] / 1e6; }),
            backgroundColor: SC_COLOR[k], borderRadius: 3, borderWidth: 0
          };
        })
      },
      options: chartOpts({
        plugins: { tooltip: { callbacks: { label: function (ctx) { return ctx.dataset.label + ": " + nf1.format(ctx.parsed.y) + " M"; } } } },
        scales: { y: { grid: { color: "#eef2f7" }, border: { display: false }, ticks: { font: { size: 9 }, callback: function (v) { return v.toFixed(0) + "M"; } } } }
      })
    });
  }

  /* --------------------------------------------------------------- tablas */
  function rowDefs(kind) {
    var E = DATA.history.eerr, B = DATA.history.balance, F = DATA.history.cashflow;
    var fcfH = F.cfo.map(function (v, i) { return v + F.cfi[i]; });

    if (kind === "eerr") return [
      { label: "Ingresos por ventas", h: "revenue", f: "revenue", lvl: 1 },
      { label: "Costo de ventas", h: "cogs", f: "cogs", lvl: 1 },
      { label: "Margen de contribución", h: "grossMargin", f: "grossMargin", lvl: 1, cls: "sub" },
      { label: "Remuneraciones", h: "rem", f: "rem", lvl: 2 },
      { label: "Gastos comerciales", h: "gc", f: "gc", lvl: 2 },
      { label: "Gastos de administración", h: "ga", f: "ga", lvl: 2 },
      { label: "EBITDA", h: "ebitda", f: "ebitda", lvl: 1, cls: "sub" },
      { label: "Depreciación y amortización", h: "da", f: "da", lvl: 2 },
      { label: "EBIT", h: "ebit", f: "ebit", lvl: 1, cls: "sub" },
      { label: "Ingresos financieros", h: "finIncome", f: "finIncome", lvl: 2 },
      { label: "Gastos financieros", h: "finExpense", f: "finExpense", lvl: 2 },
      { label: "Otros resultados no operacionales", h: "other", f: "other", lvl: 2 },
      { label: "Resultado antes de impuestos", h: "pretax", f: "pretax", lvl: 1, cls: "sub" },
      { label: "Impuesto a la renta", h: "tax", f: "tax", lvl: 2 },
      { label: "Utilidad neta", h: "netIncome", f: "netIncome", lvl: 1, cls: "total" }
    ];

    if (kind === "balance") return [
      { label: "Caja y equivalentes", h: "cash", f: "cash", lvl: 1 },
      { label: "Cuentas por cobrar", h: "ar", f: "ar", lvl: 2 },
      { label: "Inventarios", h: "inventory", f: "inventory", lvl: 2 },
      { label: "Otros activos corrientes", h: "otherCA", f: "otherCA", lvl: 2 },
      { label: "Total activos corrientes", h: "totalCA", f: "totalCA", lvl: 1, cls: "sub" },
      { label: "PPE bruto", h: "ppeGross", f: "ppeGross", lvl: 2 },
      { label: "Depreciación acumulada", h: "ppeAcc", f: "ppeAcc", lvl: 2 },
      { label: "PPE neto", h: "ppeNet", f: "ppeNet", lvl: 2 },
      { label: "Intangibles netos", h: "intangNet", f: "intangNet", lvl: 2 },
      { label: "Total activos no corrientes", h: "totalNCA", f: "totalNCA", lvl: 1, cls: "sub" },
      { label: "TOTAL ACTIVOS", h: "totalAssets", f: "totalAssets", lvl: 1, cls: "total" },
      { label: "", cls: "blank" },
      { label: "Cuentas por pagar", h: "ap", f: "ap", lvl: 2 },
      { label: "Remuneraciones por pagar", h: "payrollPayable", f: "payrollPayable", lvl: 2 },
      { label: "Impuestos por pagar", h: "taxPayable", f: "taxPayable", lvl: 2 },
      { label: "Deuda financiera corriente", h: "debtCurrent", f: "debtCurrent", lvl: 2 },
      { label: "Total pasivos corrientes", h: "totalCL", f: "totalCL", lvl: 1, cls: "sub" },
      { label: "Deuda financiera no corriente", h: "debtNonCurrent", f: "debtNonCurrent", lvl: 2 },
      { label: "Total pasivos", h: "totalLiab", f: "totalLiab", lvl: 1, cls: "sub" },
      { label: "Capital aportado", h: "capital", f: "capital", lvl: 2 },
      { label: "Resultados acumulados", h: "retained", f: "retained", lvl: 2 },
      { label: "Total patrimonio", h: "equity", f: "equity", lvl: 1, cls: "sub" },
      { label: "TOTAL PASIVOS + PATRIMONIO", h: "totalLE", f: "totalLE", lvl: 1, cls: "total" },
      { label: "Control: Activos − (Pasivos + Patrimonio)", h: "_baldiff", f: "balanceDiff", lvl: 1, check: true }
    ];

    if (kind === "flujo") return [
      { label: "NOPAT = EBIT × (1 − t)", h: "nopat", f: "nopat", lvl: 1, cls: "sub" },
      { label: "(+) Depreciación y amortización", h: "daAddBack", f: "daAddBack", lvl: 2 },
      { label: "Variación cuentas por cobrar", h: "dAR", f: "dAR", sign: -1, lvl: 2 },
      { label: "Variación inventarios", h: "dInv", f: "dInv", sign: -1, lvl: 2 },
      { label: "Variación otros activos corrientes", h: null, f: "dOCA", sign: -1, lvl: 2 },
      { label: "Variación cuentas por pagar", h: "dAP", f: "dAP", lvl: 2 },
      { label: "Variación remuneraciones por pagar", h: null, f: "dPayroll", lvl: 2 },
      { label: "Variación impuestos por pagar", h: null, f: "dTaxPay", lvl: 2 },
      { label: "Flujo operativo (base NOPAT)", h: "cfoNopat", f: "cfoNopat", lvl: 1, cls: "sub" },
      { label: "Puente NOPAT → utilidad neta", h: "bridge", f: "bridge", lvl: 2 },
      { label: "FLUJO OPERATIVO (CFO)", h: "cfo", f: "cfo", lvl: 1, cls: "sub" },
      { label: "CAPEX", h: "capex", f: "capex", lvl: 2 },
      { label: "FLUJO DE INVERSIÓN", h: "cfi", f: "cfi", lvl: 1, cls: "sub" },
      { label: "FLUJO DE CAJA LIBRE (FCF)", h: "_fcf", f: "fcf", lvl: 1, cls: "total" },
      { label: "", cls: "blank" },
      { label: "Nuevos préstamos", h: "newDebt", f: "newDebt", lvl: 2 },
      { label: "Amortización de deuda", h: "debtAmort", f: "debtAmort", lvl: 2 },
      { label: "Movimientos de revolver", h: null, f: "_revolver", lvl: 2 },
      { label: "Dividendos", h: "dividends", f: "dividends", lvl: 2 },
      { label: "FLUJO DE FINANCIAMIENTO", h: "cff", f: "cff", lvl: 1, cls: "sub" },
      { label: "VARIACIÓN NETA DE CAJA", h: "netCashChange", f: "netCashChange", lvl: 1, cls: "total" },
      { label: "Caja inicial", h: "cashStart", f: "cashStart", lvl: 2 },
      { label: "CAJA FINAL", h: "cashEnd", f: "cashEnd", lvl: 1, cls: "total" },
      { label: "Control: caja CF − caja balance", h: "_cashgap", f: "cashDiff", lvl: 1, check: true }
    ];
    return [];
  }

  function valueFor(def, i, nH, kind, start) {
    var r = results[state.active];
    var isHist = i < nH;
    var hIdx = (start || 0) + i;
    if (def.h === null && isHist) return null;
    if (def.f === "_revolver") return isHist ? 0 : r.revolverDraw[i - nH] + r.revolverRepay[i - nH];
    if (def.h === "_fcf") return isHist ? DATA.history.cashflow.cfo[hIdx] + DATA.history.cashflow.cfi[hIdx] : r.fcf[i - nH];
    if (def.h === "_baldiff") return isHist ? DATA.history.balance.totalAssets[hIdx] - DATA.history.balance.totalLE[hIdx] : r.balanceDiff[i - nH];
    if (def.h === "_cashgap") return isHist ? DATA.history.balance.cash[hIdx] - DATA.history.cashflow.cashEnd[hIdx] : r.cashDiff[i - nH];
    var src = isHist ? DATA.history[kind === "flujo" ? "cashflow" : kind === "balance" ? "balance" : "eerr"][def.h]
                     : r[def.f];
    if (!src) return null;
    var v = isHist ? src[hIdx] : src[i - nH];
    if (def.sign && !isHist) v *= def.sign;   // el histórico ya viene con signo de caja
    return v;
  }

  function buildTable(kind, rangeKey) {
    var c = cols(rangeKey), nH = c.nHist;
    var defs = rowDefs(kind);
    var head = '<thead><tr><th class="sticky">' + (kind === "flujo" ? "Flujo de caja" : kind === "balance" ? "Balance" : "Estado de resultados") + '</th>';
    c.labels.forEach(function (m, i) {
      head += '<th class="' + (i >= nH ? "fc" : "") + '">' + m + '</th>';
    });
    head += "</tr></thead>";

    var body = "<tbody>";
    defs.forEach(function (def) {
      if (def.cls === "blank") { body += '<tr class="blank"><td class="sticky"></td>' + new Array(c.labels.length + 1).join("<td></td>") + "</tr>"; return; }
      body += '<tr class="' + (def.cls || "") + '">';
      body += '<td class="sticky"><span class="' + (def.lvl === 2 ? "cuenta-lvl2" : "cuenta-lvl1") + '">' + esc(def.label) + "</span></td>";
      for (var i = 0; i < c.labels.length; i++) {
        var v = valueFor(def, i, nH, kind, c.start);
        var cls = (i >= nH ? "fc " : "") + (v !== null && v < 0 ? "neg" : "");
        if (def.check) cls += " muted";
        body += '<td class="' + cls + '">' + fmt(v) + "</td>";
      }
      body += "</tr>";
    });
    body += "</tbody>";

    var legend;
    if (nH === 0) {
      legend = '<span><i style="background:#fff;border:1px solid #cfdefb"></i>Proyectado (fondo azul)</span>' +
        "<span>12 meses proyectados del escenario <b>" + esc(SC_LABEL[state.active]) + "</b></span>" +
        '<span>Los EEFF históricos se consultan con «' + N_HIST + 'm + 12m»</span>';
    } else {
      legend = '<span><i style="background:#fff;border:1px solid #cfdefb"></i>Proyectado (fondo azul)</span>' +
        '<span><i style="background:#fff;border:1px solid #e2e8f0"></i>Real</span>' +
        "<span>" + (nH === 1 ? "Último cierre real" : nH + " meses reales") + " + 12 proyectados</span>";
    }

    return {
      html: '<div class="table-scroll"><table class="fin">' + head + body + "</table></div>" +
        '<div class="legend-table">' + legend + "</div>",
      head: head, body: body, defs: defs, nH: nH, labels: c.labels, start: c.start
    };
  }

  function renderTable() {
    var host = document.getElementById("tabBody");
    if (state.tab === "eerr" || state.tab === "balance" || state.tab === "flujo") {
      host.innerHTML = buildTable(state.tab).html;
    } else if (state.tab === "escenarios") {
      host.innerHTML = buildScenarios();
      drawScenarioChart();
    } else if (state.tab === "sensibilidad") {
      host.innerHTML = buildSensitivity();
      drawSensChart();
    } else if (state.tab === "kpi") {
      host.innerHTML = buildKpi();
    }
  }

  /* --------------------------------------------------------------- KPI */
  function kpiRatio(a, b) {
    return (isFinite(a) && isFinite(b) && b !== 0) ? a / b : null;
  }

  function kpiSeries(rangeKey) {
    var c = cols(rangeKey), r = results[state.active], H = DATA.history;
    var rows = [];
    for (var i = 0; i < c.labels.length; i++) {
      var isHist = i < c.nHist;
      var hi = c.start + i;
      var fi = i - c.nHist;
      var rev = isHist ? H.eerr.revenue[hi] : r.revenue[fi];
      var gross = isHist ? H.eerr.grossMargin[hi] : r.grossMargin[fi];
      var ebitda = isHist ? H.eerr.ebitda[hi] : r.ebitda[fi];
      var ebit = isHist ? H.eerr.ebit[hi] : r.ebit[fi];
      var net = isHist ? H.eerr.netIncome[hi] : r.netIncome[fi];
      var ca = isHist ? H.balance.totalCA[hi] : r.totalCA[fi];
      var cl = isHist ? H.balance.totalCL[hi] : r.totalCL[fi];
      var inv = isHist ? H.balance.inventory[hi] : r.inventory[fi];
      var assets = isHist ? H.balance.totalAssets[hi] : r.totalAssets[fi];
      var equity = isHist ? H.balance.equity[hi] : r.equity[fi];
      var ar = isHist ? H.balance.ar[hi] : r.ar[fi];
      var ap = isHist ? H.balance.ap[hi] : r.ap[fi];
      rows.push({
        current: kpiRatio(ca, cl),
        acid: kpiRatio(ca - inv, cl),
        gross: kpiRatio(gross, rev),
        ebitda: kpiRatio(ebitda, rev),
        ebit: kpiRatio(ebit, rev),
        net: kpiRatio(net, rev),
        roa: kpiRatio(net, assets),
        roe: kpiRatio(net, equity),
        nof: kpiRatio(ar + inv - ap, rev)
      });
    }
    return { rows: rows, labels: c.labels, nH: c.nHist, start: c.start };
  }

  function fmtKpi(v, kind, dec) {
    if (v === null || v === undefined || !isFinite(v)) return "—";
    if (kind === "x") return v.toFixed(dec) + "x";
    return (v * 100).toFixed(dec) + "%";
  }

  function buildSalesMethod() {
    var v = DATA.stats.salesValidation;
    var o = DATA.stats.ols24 || {};
    if (!v) {
      return '<div class="method-card"><h3 class="method-title">Método de proyección de ventas</h3>' +
        '<p class="method-note">No hay métricas de validación en el dataset. Ejecute <code>scripts/prepare_data.py</code> para generarlas.</p></div>';
    }
    var metrics = [
      { l: "MAPE holdout 12m", v: v.mapePct.toFixed(2) + "%", cls: "good" },
      { l: "Naive estacional", v: v.seasonalNaiveMapePct.toFixed(2) + "%" },
      { l: "Sesgo medio", v: (v.biasPct >= 0 ? "+" : "") + v.biasPct.toFixed(2) + "%" },
      { l: "MAE", v: fmtM(v.mae) },
      { l: "RMSE", v: fmtM(v.rmse) },
      { l: "R² del holdout", v: v.r2.toFixed(3) }
    ];
    var metricHtml = metrics.map(function (m) {
      return '<div class="method-metric"><div class="l">' + esc(m.l) + '</div><div class="v ' +
        (m.cls || "") + '">' + esc(m.v) + "</div></div>";
    }).join("");
    var points = (v.points || []).map(function (p) {
      return "<tr><td>" + esc(p.month) + "</td><td>" + fmt(p.actual) + "</td><td>" + fmt(p.predicted) +
        '</td><td class="' + (p.errorPct < 0 ? "neg" : "") + '">' +
        (p.errorPct >= 0 ? "+" : "") + p.errorPct.toFixed(1) + "%</td></tr>";
    }).join("");

    return '<div class="method-card">' +
      '<div class="method-head"><div>' +
        '<h3 class="method-title">Método de proyección de ventas</h3>' +
        '<p class="method-sub">Estacionalidad + tendencia OLS-24m sobre ventas desestacionalizadas.</p>' +
      '</div><span class="method-badge">Backtest fuera de muestra</span></div>' +
      '<div class="method-metrics">' + metricHtml + "</div>" +
      '<p class="method-note"><b>Cómo se proyecta:</b> se estima un factor estacional por mes como ratio contra la media móvil centrada de 12 meses y se normaliza a suma 12; luego se ajusta una regresión lineal (OLS) sobre los últimos 24 meses de ventas desestacionalizadas. El nivel de partida es el último cierre real (' +
        esc(DATA.meta.lastRealMonth) + "). Crecimiento anual estimado del modelo vigente: <b>" +
        (o.growthAnnualPct !== undefined ? o.growthAnnualPct.toFixed(2) : "—") + "%</b>.</p>" +
      '<p class="method-note"><b>Validación:</b> el modelo se estimó solo con datos hasta <b>' + esc(v.trainEnd) +
        '</b> y se proyectaron <b>' + esc(v.testStart) + " a " + esc(v.testEnd) +
        '</b> (' + v.holdoutMonths + ' meses). El MAPE mide el error porcentual absoluto medio contra el real. ' +
        "El modelo (" + v.mapePct.toFixed(2) + "%) supera al naive estacional (" + v.seasonalNaiveMapePct.toFixed(2) +
        "%) y a repetir el último valor (" + v.lastValueNaiveMapePct.toFixed(2) + "%), por lo que aporta valor predictivo.</p>" +
      '<details class="method-details"><summary>Ver backtest mes a mes</summary>' +
        '<table class="method-table"><thead><tr><th>Mes</th><th>Real</th><th>Proyectado</th><th>Error</th></tr></thead><tbody>' +
        points + "</tbody></table></details></div>";
  }

  function buildKpi() {
    var s = kpiSeries(state.range);
    var head = '<thead><tr><th class="sticky">KPI</th>' + s.labels.map(function (m, i) {
      return '<th class="' + (i >= s.nH ? "fc" : "") + '">' + m + "</th>";
    }).join("") + "</tr></thead>";
    var body = "<tbody>";
    KPI_DEFS.forEach(function (g) {
      body += '<tr class="kpi-group"><td class="sticky">' + esc(g.group) + '</td><td colspan="' +
        s.labels.length + '"></td></tr>';
      g.items.forEach(function (it) {
        body += '<tr><td class="sticky"><span class="cuenta-lvl1">' + esc(it.label) + "</span></td>";
        for (var i = 0; i < s.rows.length; i++) {
          var v = s.rows[i][it.key];
          var cls = (i >= s.nH ? "fc " : "") + (v !== null && v < 0 ? "neg" : "");
          body += '<td class="' + cls + '">' + fmtKpi(v, it.kind, it.dec) + "</td>";
        }
        body += "</tr>";
      });
    });
    body += "</tbody>";

    var rangeTxt = s.nH === 0 ? "12 meses proyectados" :
      (s.nH === 1 ? "último cierre real + 12" : s.nH + " meses reales + 12");
    var notes = KPI_DEFS.map(function (g) {
      return g.items.map(function (it) {
        return '<div class="kpi-note"><b>' + esc(it.label) + ":</b> " + esc(it.note) + "</div>";
      }).join("");
    }).join("");

    return '<div class="kpi-wrap">' + buildSalesMethod() +
      '<div class="section-title">KPIs mensuales · ' + esc(rangeTxt) + "</div>" +
      '<div class="table-scroll"><table class="fin kpi">' + head + body + "</table></div>" +
      '<div class="legend-table"><span><i style="background:#fff;border:1px solid #cfdefb"></i>Proyectado</span>' +
        "<span>Escenario <b>" + esc(SC_LABEL[state.active]) + "</b></span>" +
        "<span>ROA/ROE sobre saldos de cierre; ratios mensuales, no anualizados.</span></div>" +
      '<div class="kpi-notes">' + notes + "</div></div>";
  }

  /* ---------------------------------------------------------- escenarios */
  function buildScenarios() {
    var metrics = [
      { label: "Ingresos 12m", f: function (k) { return k.revenue12; }, fmt: fmt, best: "max" },
      { label: "Crecimiento vs 12m real", f: function (k) { return k.revenueGrowth; }, fmt: function (v) { return sgn(v); }, best: "max" },
      { label: "Margen bruto", f: function (k, r) { return 1 + (r.cogs.reduce(function (a, b) { return a + b; }, 0) / k.revenue12); }, fmt: function (v) { return pct(v); }, best: "max" },
      { label: "EBITDA 12m", f: function (k) { return k.ebitda12; }, fmt: fmt, best: "max" },
      { label: "Margen EBITDA", f: function (k) { return k.ebitdaMargin; }, fmt: function (v) { return pct(v); }, best: "max" },
      { label: "EBIT 12m", f: function (k) { return k.ebit12; }, fmt: fmt, best: "max" },
      { label: "Utilidad neta 12m", f: function (k) { return k.netIncome12; }, fmt: fmt, best: "max" },
      { label: "Flujo operativo (CFO)", f: function (k, r) { return r.summary.cfo12; }, fmt: fmt, best: "max" },
      { label: "CAPEX 12m", f: function (k) { return k.capex12; }, fmt: fmt, best: "none" },
      { label: "Flujo de caja libre", f: function (k, r) { return k.fcf12; }, fmt: fmt, best: "max" },
      { label: "Capital de trabajo final", f: function (k) { return k.workingCapitalEnd; }, fmt: fmt, best: "min" },
      { label: "Caja final", f: function (k) { return k.cashEnd; }, fmt: fmt, best: "max" },
      { label: "Deuda final", f: function (k) { return k.debtEnd; }, fmt: fmt, best: "min" },
      { label: "Revolver (déficit)", f: function (k) { return k.revolverEnd; }, fmt: fmt, best: "min" }
    ];

    var head = "<thead><tr><th>Métrica (12 meses)</th>" + SC_KEYS.map(function (k) {
      return '<th class="' + (k === state.active ? "fc" : "") + '">' + SC_LABEL[k] + "</th>";
    }).join("") + "</tr></thead>";

    var body = "<tbody>" + metrics.map(function (m) {
      var vals = SC_KEYS.map(function (k) { return m.f(results[k].kpis, results[k]); });
      var bestIdx = -1, worstIdx = -1;
      if (m.best !== "none") {
        var target = m.best === "max" ? Math.max.apply(null, vals) : Math.min.apply(null, vals);
        bestIdx = vals.indexOf(target);
        var wtarget = m.best === "max" ? Math.min.apply(null, vals) : Math.max.apply(null, vals);
        worstIdx = vals.indexOf(wtarget);
      }
      return "<tr" + (m.hi ? ' class="hi"' : "") + "><td>" + m.label + "</td>" + vals.map(function (v, i) {
        var cls = i === bestIdx ? "best" : i === worstIdx ? "worst" : "";
        return '<td class="' + cls + '">' + m.fmt(v) + "</td>";
      }).join("") + "</tr>";
    }).join("") + "</tbody>";

    return '<div class="cmp-wrap"><table class="cmp">' + head + body + "</table>" +
      '<div class="sens-head" style="margin-top:18px"><div class="sens-chart"><canvas id="chCmp"></canvas></div>' +
      '<div class="sens-note" style="padding-top:10px"><b>Lectura:</b> los tres escenarios comparten las mismas reglas contables y solo difieren en el nivel de ventas (±15%) y en los supuestos que usted edite. ' +
      'El apalancamiento operativo hace que una variación de ventas se amplifique en EBITDA y utilidad neta.<br><br>' +
      "Verde = mejor valor de la métrica · Rojo = peor.</div></div></div>";
  }

  function drawScenarioChart() {
    if (!window.Chart) return;
    var el = document.getElementById("chCmp");
    if (!el) return;
    if (charts.chCmp) charts.chCmp.destroy();
    var metrics = [
      { label: "EBITDA", get: function (r) { return r.kpis.ebitda12 / 1e6; } },
      { label: "Utilidad neta", get: function (r) { return r.kpis.netIncome12 / 1e6; } },
      { label: "FCF", get: function (r) { return r.kpis.fcf12 / 1e6; } },
      { label: "Capital de trabajo", get: function (r) { return r.kpis.workingCapitalEnd / 1e6; } }
    ];
    charts.chCmp = new Chart(el.getContext("2d"), {
      type: "bar",
      data: {
        labels: metrics.map(function (m) { return m.label; }),
        datasets: SC_KEYS.map(function (k) {
          return { label: SC_LABEL[k], data: metrics.map(function (m) { return m.get(results[k]); }),
            backgroundColor: SC_COLOR[k], borderRadius: 3 };
        })
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: "circle", font: { size: 10 } } } },
        scales: { y: { grid: { color: "#eef2f7" }, border: { display: false }, ticks: { callback: function (v) { return v.toFixed(0) + "M"; }, font: { size: 9 } } },
                  x: { grid: { display: false }, ticks: { font: { size: 9 } } } }
      }
    });
  }

  /* --------------------------------------------------------- sensibilidad */
  var sensItems = [];
  // Gráfico tornado: los 8 supuestos con mayor impacto en la utilidad neta 12m.
  function drawSensChart() {
    if (!window.Chart) return;
    var el = document.getElementById("chSens");
    if (!el) return;
    if (charts.chSens) charts.chSens.destroy();
    var top = sensItems.slice(0, 8);
    charts.chSens = new Chart(el.getContext("2d"), {
      type: "bar",
      data: {
        labels: top.map(function (i) { return i.label; }),
        datasets: [{
          label: "Δ Utilidad neta 12m (MM CLP)",
          data: top.map(function (i) { return i.dNI / 1e6; }),
          backgroundColor: top.map(function (i) { return i.dNI >= 0 ? "#60a5fa" : "#f87171"; }),
          borderRadius: 3
        }]
      },
      options: {
        indexAxis: "y", responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false },
          tooltip: { callbacks: { label: function (c) { return "Δ utilidad neta: " + nf1.format(c.raw) + " MM"; } } } },
        scales: { x: { grid: { color: "#eef2f7" }, border: { display: false },
                       ticks: { callback: function (v) { return v + "M"; }, font: { size: 9 } } },
                  y: { grid: { display: false }, ticks: { font: { size: 10 } } } }
      }
    });
  }
  function buildSensitivity() {
    var d = activeDrivers();
    var baseR = results[state.active];
    var items = [];

    SPEC.forEach(function (g) {
      g.items.forEach(function (it) {
        if (!it.key || it.type === "select" || it.type === "toggle" || it.type === "season") return;
        if (it.onlyIf && d.daMethod !== it.onlyIf) return;
        var shock = it.shock;
        if (shock === undefined) return;
        var delta = it.shockUnit === "%" ? d[it.key] * shock : shock;
        var dd = clone(d);
        dd[it.key] = d[it.key] + delta;
        var rr = Engine.run(DATA, dd);
        items.push({
          key: it.key, label: it.label, group: g.group, unit: it.shockUnit,
          delta: delta, shock: shock,
          dEbitda: rr.kpis.ebitda12 - baseR.kpis.ebitda12,
          dNI: rr.kpis.netIncome12 - baseR.kpis.netIncome12,
          dCash: rr.kpis.cashEnd - baseR.kpis.cashEnd
        });
      });
    });

    items.sort(function (a, b) { return Math.abs(b.dNI) - Math.abs(a.dNI); });
    sensItems = items;
    var maxAbs = Math.max.apply(null, items.map(function (i) { return Math.abs(i.dNI); })) || 1;

    var rows = items.map(function (i) {
      var w = Math.abs(i.dNI) / maxAbs * 100;
      var sign = i.dNI >= 0 ? "" : "neg";
      return "<tr><td>" + esc(i.label) + '</td><td class="muted">' + esc(i.group) + "</td><td>" +
        (i.unit === "%" ? (i.shock > 0 ? "+" : "") + (i.shock * 100).toLocaleString("es-CL", { maximumFractionDigits: 1 }) + " %"
          : (i.delta > 0 ? "+" : "") + i.delta.toLocaleString("es-CL", { maximumFractionDigits: 2 }) + " " + i.unit) +
        '</td><td class="' + (i.dEbitda >= 0 ? "" : "neg") + '">' + fmt(i.dEbitda) + "</td><td>" + fmt(i.dNI) +
        '</td><td class="' + (i.dCash >= 0 ? "" : "neg") + '">' + fmt(i.dCash) +
        '</td><td class="bar-cell"><div class="bar ' + sign + '" style="width:' + w + '%"></div></td></tr>';
    }).join("");

    return '<div class="sens-wrap">' +
      '<div class="sens-head"><div class="sens-chart" style="height:320px"><canvas id="chSens"></canvas></div>' +
      '<div class="sens-note"><b>Cómo leer:</b> cada fila mueve <u>un solo</u> supuesto del escenario <b>' + SC_LABEL[state.active] +
      "</b> y mide el efecto en la utilidad neta de 12 meses. Los supuestos se ordenan por impacto absoluto.<br><br>" +
      "El shock es el indicado en la columna «Shock»: +2 pp para tasas y porcentajes, +5 días para capital de trabajo, +10% para montos en CLP.<br><br>" +
      "<b>Uso:</b> concentre la revisión gerencial en las primeras filas. Un modelo no es más confiable por tener más variables, sino por tener bien estimadas las que dominan el resultado.</div></div>" +
      '<table class="sens"><thead><tr><th>Supuesto</th><th>Grupo</th><th>Shock aplicado</th><th>Δ EBITDA 12m</th><th>Δ Utilidad neta 12m</th><th>Δ Caja final</th><th>Impacto relativo</th></tr></thead>' +
      "<tbody>" + rows + "</tbody></table></div>";
  }

  /* ------------------------------------------------------------ panel UI */
  // La estacionalidad SIEMPRE debe sumar 12 (media = 1). Al editar un mes se
  // respeta ese valor y los otros 11 se reescalan proporcionalmente. El residuo
  // de redondeo se absorbe en el factor mayor, operando en unidades enteras de
  // 1e-4 para que la suma quede exacta.
  function enforceSeason(d, editedIdx) {
    var s = d.season.slice();
    var hasIdx = editedIdx !== undefined && editedIdx !== null;
    if (hasIdx) {
      var others = 0, i;
      for (i = 0; i < 12; i++) if (i !== editedIdx) others += s[i];
      var target = 12 - s[editedIdx];
      if (others > 0 && target > 0) {
        var k = target / others;
        for (i = 0; i < 12; i++) if (i !== editedIdx) s[i] = s[i] * k;
      }
    } else {
      var sum = s.reduce(function (a, b) { return a + b; }, 0);
      if (sum > 0) {
        var k2 = 12 / sum;
        s = s.map(function (x) { return x * k2; });
      }
    }
    var units = s.map(function (x) { return Math.round(x * 1000); });
    var total = units.reduce(function (a, b) { return a + b; }, 0);
    // El residuo se absorbe en el factor mayor distinto del editado, para que el
    // valor que el usuario escribió no cambie y la suma de lo mostrado sea 12,000.
    var idxMax = -1;
    for (var j = 0; j < 12; j++) {
      if (hasIdx && j === editedIdx) continue;
      if (idxMax < 0 || units[j] > units[idxMax]) idxMax = j;
    }
    units[idxMax] += 12000 - total;
    d.season = units.map(function (u) { return u / 1000; });
    return d.season;
  }

  function seasonSum(d) {
    return d.season.reduce(function (a, b) { return a + b; }, 0);
  }

  function seasonBlock(d) {
    var sum = seasonSum(d);
    var okSum = Math.abs(sum - 12) < 1e-9;
    var html = '<div class="ctrl"><div class="ctrl-top"><span class="ctrl-label">Factores de estacionalidad' +
      '<span class="ctrl-unit">× media 1</span></span>' +
      '<span class="season-sum' + (okSum ? "" : " bad") + '" id="seasonSum" title="La suma de los 12 factores es siempre 12">Σ ' +
      sum.toFixed(3) + "</span></div>";
    html += '<div class="season-grid">';
    RANGE_LABELS.forEach(function (m, i) {
      html += '<div class="season-item"><label>' + m + '</label><input type="number" data-season="' + i +
        '" value="' + d.season[i].toFixed(3) + '" step="0.005" min="0.5" max="1.5"></div>';
    });
    html += "</div>";
    html += '<div class="season-actions"><button class="mini-btn" data-act="norm-season">Normalizar (media 1)</button>' +
      '<button class="mini-btn" data-act="reset-season">Histórico</button></div>';
    html += '<div class="ctrl-note">Los 12 factores suman siempre 12 (media = 1). Al ajustar un mes, los otros 11 se reescalan proporcionalmente para mantener la suma.</div>';
    return html + "</div>";
  }

  function controlBlock(it, d) {
    if (it.type === "select") {
      return '<div class="ctrl"><div class="ctrl-top"><span class="ctrl-label">' + esc(it.label) + "</span></div>" +
        '<select data-key="' + it.key + '">' + it.options.map(function (o) {
          return '<option value="' + o[0] + '"' + (d[it.key] === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
        }).join("") + "</select></div>";
    }
    if (it.type === "toggle") {
      return '<label class="toggle"><input type="checkbox" data-key="' + it.key + '"' + (d[it.key] ? " checked" : "") + ">" +
        "<span>" + esc(it.label) + "</span></label>" +
        (it.note ? '<div class="ctrl-note">' + esc(it.note) + "</div>" : "") +
        '<div class="ctrl-status" data-status="' + it.key + '"></div>';
    }
    var v = d[it.key];
    var fill = ((v - it.min) / (it.max - it.min)) * 100;
    var unit = it.kind === "pct" ? "%" : it.kind === "days" ? "días" : it.kind === "months" ? "meses" : "CLP";
    return '<div class="ctrl" data-ctrl="' + it.key + '">' +
      '<div class="ctrl-top"><span class="ctrl-label">' + esc(it.label) +
      '<span class="ctrl-unit">' + unit + "</span></span></div>" +
      '<div class="ctrl-row">' +
      '<input type="range" data-key="' + it.key + '" min="' + it.min + '" max="' + it.max + '" step="' + it.step +
      '" value="' + v + '" style="--fill:' + fill + '%">' +
      '<input type="number" data-key="' + it.key + '" min="' + it.min + '" max="' + it.max + '" step="' + it.step +
      '" value="' + (+v.toFixed(it.dec)) + '"' + (it.kind === "clp" ? ' class="wide"' : "") + ">" +
      "</div>" +
      (it.note ? '<div class="ctrl-note">' + esc(it.note) + "</div>" : "") +
      '<div class="ctrl-status" data-status="' + it.key + '"></div>' +
      "</div>";
  }

  function buildPanel() {
    var d = activeDrivers();
    enforceSeason(d);
    var html = "";
    SPEC.forEach(function (g, gi) {
      html += '<div class="group" data-group="' + gi + '">' +
        '<div class="group-head"><span class="group-icon" style="background:' + g.color + '">' + g.icon + "</span>" +
        esc(g.group) + '<span class="chev">▼</span></div><div class="group-body">';
      g.items.forEach(function (it) {
        if (it.type === "season") { html += seasonBlock(d); return; }
        if (it.onlyIf && d.daMethod !== it.onlyIf) return;
        html += controlBlock(it, d);
      });
      html += "</div></div>";
    });
    document.getElementById("driverPanel").innerHTML = html;
    document.getElementById("scenarioHint").textContent = DATA.scenarios[state.active].note;
  }

  function syncPanelValues() {
    var d = activeDrivers();
    document.querySelectorAll("#driverPanel [data-key]").forEach(function (el) {
      var k = el.getAttribute("data-key");
      if (el.type === "checkbox") { el.checked = !!d[k]; return; }
      el.value = d[k];
      if (el.type === "range") el.style.setProperty("--fill", ((d[k] - +el.min) / (+el.max - +el.min)) * 100 + "%");
    });
    syncSeasonInputs(null);
  }

  // Reescribe los inputs de estacionalidad. El que se está editando solo se
  // reescribe si su valor redondeado difiere del escrito (para no mover el cursor).
  function syncSeasonInputs(skipIdx) {
    var d = activeDrivers();
    document.querySelectorAll("#driverPanel [data-season]").forEach(function (el) {
      var i = +el.getAttribute("data-season");
      if (i === skipIdx && Math.abs(parseFloat(el.value) - d.season[i]) < 1e-9) return;
      el.value = d.season[i].toFixed(3);
    });
    var elSum = document.getElementById("seasonSum");
    if (elSum) {
      var s = seasonSum(d);
      elSum.textContent = "Σ " + s.toFixed(3);
      elSum.classList.toggle("bad", Math.abs(s - 12) > 1e-9);
    }
  }

  function setDriver(key, value, isSeason, idx) {
    var d = activeDrivers();
    if (isSeason) {
      d.season[idx] = value;
      enforceSeason(d, idx);
      syncSeasonInputs(idx);
    } else d[key] = value;
    compute();
    renderKPIs();
    renderAlerts();
    renderStatus();
    renderCharts();
    scheduleTableRefresh();
    persist();
  }

  // Avisa cuando un supuesto no puede mover los EEFF en el escenario activo
  // (no hay déficit): así el usuario no cree que el slider está roto.
  function renderStatus() {
    var r = results[state.active];
    var draws = r.summary ? r.summary.draws12 : 0;
    var noDeficit = !(draws > 0);
    var MSG = {
      minCash: noDeficit ? "Sin efecto en este escenario: la caja proyectada nunca baja de este mínimo." : "",
      autoFinancing: noDeficit ? "Sin efecto: no hay déficit que financiar en este escenario." : "",
      revolverRate: noDeficit ? "Sin efecto: el escenario no necesita girar el revolver." : "",
      taxDays: "Impacta el balance y la caja (impuestos por pagar), no la utilidad.",
      payrollDays: "Impacta el balance y la caja (remuneraciones por pagar), no la utilidad."
    };
    document.querySelectorAll("#driverPanel [data-status]").forEach(function (el) {
      var k = el.getAttribute("data-status");
      var msg = MSG[k] || "";
      el.textContent = msg;
      el.classList.toggle("warn", !!msg);
      el.classList.toggle("info", !!msg && k !== "minCash" && k !== "autoFinancing" && k !== "revolverRate");
    });
  }

  var tableTimer = null;
  function scheduleTableRefresh() {
    clearTimeout(tableTimer);
    tableTimer = setTimeout(renderTable, 90);
  }

  /* ------------------------------------------------------------- export */
  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1200);
  }

  function xmlEsc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function sheet(name, rowsOfCells) {
    var out = '<Worksheet ss:Name="' + xmlEsc(name) + '"><Table>';
    rowsOfCells.forEach(function (row) {
      out += "<Row>";
      row.forEach(function (cell) {
        if (cell === null || cell === undefined || cell === "") { out += "<Cell/>"; return; }
        if (typeof cell === "number" && isFinite(cell)) {
          out += '<Cell ss:StyleID="num"><Data ss:Type="Number">' + (+cell.toFixed(6)) + "</Data></Cell>";
        } else {
          out += '<Cell><Data ss:Type="String">' + xmlEsc(cell) + "</Data></Cell>";
        }
      });
      out += "</Row>";
    });
    return out + "</Table></Worksheet>";
  }

  function exportExcel() {
    var payload = [];
    payload.push(sheet("Resumen", (function () {
      var rows = [["Rolling Forecast 12M — Resumen ejecutivo"], [],
        ["Escenario", SC_LABEL[state.active]],
        ["Último mes real", HIST[HIST.length - 1]],
        ["Horizonte", FC[0] + " a " + FC[FC.length - 1]],
        ["Moneda", "CLP nominal"], []];
      rows.push(["Métrica", "Valor"]);
      var k = results[state.active].kpis;
       rows.push(["Ingresos 12m", k.revenue12], ["Crecimiento vs 12m real", +(k.revenueGrowth * 100).toFixed(2)],
        ["EBITDA 12m", k.ebitda12], ["Margen EBITDA (%)", +(k.ebitdaMargin * 100).toFixed(2)],
        ["EBIT 12m", k.ebit12], ["Utilidad neta 12m", k.netIncome12],
        ["Flujo de caja libre 12m", k.fcf12], ["Caja final", k.cashEnd],
        ["Deuda final", k.debtEnd], ["Revolver", k.revolverEnd], []);
      rows.push(["Validación", "Diferencia máxima"]);
      rows.push(["Activos - Pasivos - Patrimonio", results[state.active].checks.balanceMax]);
      return rows;
    })()));

    ["eerr", "balance", "flujo"].forEach(function (kind) {
      // El Excel lleva solo los 12 meses proyectados (sin meses históricos).
      var t = buildTable(kind, "fc");
      var rows = [[""].concat(t.labels)];
      t.defs.forEach(function (def) {
        if (def.cls === "blank") { rows.push([]); return; }
        var row = [def.label];
        for (var i = 0; i < t.labels.length; i++) {
          var v = valueFor(def, i, t.nH, kind, t.start);
          row.push(v === null ? "" : v);
        }
        rows.push(row);
      });
      payload.push(sheet(kind === "eerr" ? "EERR" : kind === "balance" ? "Balance" : "Flujo", rows));
    });

    payload.push(sheet("Supuestos", (function () {
      var rows = [["Supuesto", "Base", "Optimista", "Pesimista"]];
      SPEC.forEach(function (g) {
        g.items.forEach(function (it) {
          if (!it.key || it.type === "season") return;
          rows.push([it.label].concat(SC_KEYS.map(function (k) {
            var v = state.drivers[k][it.key];
            if (typeof v === "boolean") return v ? "Sí" : "No";
            if (it.type === "select" && it.options) {
              var opt = it.options.filter(function (o) { return o[0] === v; })[0];
              return opt ? opt[1] : String(v);
            }
            return typeof v === "string" ? v : +(+v).toFixed(4);
          })));
        });
      });
      rows.push(["Estacionalidad (Ene..Dic)"].concat(SC_KEYS.map(function (k) {
        return state.drivers[k].season.map(function (x) { return +x.toFixed(4); }).join(" "); })));
      return rows;
    })()));

    var xml = '<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" ' +
      'xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" ' +
      'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Styles><Style ss:ID="num"><NumberFormat ss:Format="#,##0"/></Style></Styles>' +
      payload.join("") + "</Workbook>";

    download("Rolling_Forecast_" + SC_LABEL[state.active] + ".xls", xml, "application/vnd.ms-excel");
    toast("Excel exportado: 5 hojas, 12 meses proyectados");
  }

  /* ------------------------------------------------------------------- PDF */
  // Captura un gráfico como JPEG sobre fondo blanco (los canvas son transparentes).
  // Conserva la proporción nativa del canvas: forzar otro ancho/alto deforma las
  // etiquetas de los ejes y las vuelve ilegibles en el PDF.
  function chartJpeg(id) {
    var src = document.getElementById(id);
    if (!src || !src.width) return null;
    var c = document.createElement("canvas");
    c.width = src.width; c.height = src.height;
    var ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0);
    return { b64: c.toDataURL("image/jpeg", 0.92).split(",")[1], w: c.width, h: c.height };
  }

  function assumptionText(it, v) {
    if (it.type === "select") {
      var opt = (it.options || []).filter(function (o) { return o[0] === v; })[0];
      return opt ? opt[1] : String(v);
    }
    if (typeof v === "boolean") return v ? "Sí" : "No";
    if (!isFinite(v)) return "—";
    if (it.kind === "pct") return (+v).toFixed(it.dec === undefined ? 2 : it.dec).replace(".", ",") + "%";
    if (it.kind === "days") return (+v).toFixed(it.dec === undefined ? 1 : it.dec).replace(".", ",") + " días";
    if (it.kind === "months") return (+v).toFixed(it.dec === undefined ? 0 : it.dec) + " meses";
    return nf0.format(Math.round(v)) + " CLP";
  }

  function exportPdf() {
    if (!window.ForecastPDF) { toast("No se encontró assets/pdf.js"); return; }
    var r = results[state.active];
    var k = r.kpis;
    var d = activeDrivers();

    var statements = ["eerr", "balance", "flujo"].map(function (kind) {
      var t = buildTable(kind, "fc");
      return {
        title: kind === "eerr" ? "Estado de resultados · 12 meses proyectados"
             : kind === "balance" ? "Balance general · 12 meses proyectados"
             : "Flujo de caja · 12 meses proyectados",
        subtitle: "Escenario " + SC_LABEL[state.active] + " · " + FC[0] + " a " + FC[FC.length - 1] +
          " · cifras en millones de CLP",
        scenario: SC_LABEL[state.active],
        headers: t.labels,
        rows: t.defs.filter(function (def) { return def.cls !== "blank"; }).map(function (def) {
          return {
            label: def.label,
            indent: def.lvl === 2,
            bold: def.cls === "sub" || def.cls === "total",
            total: def.cls === "total",
            check: !!def.check,
            values: t.labels.map(function (_, i) { return valueFor(def, i, t.nH, kind, t.start); })
          };
        })
      };
    });

    var assumptions = [];
    SPEC.forEach(function (g) {
      g.items.forEach(function (it) {
        if (it.type === "season" || !it.key) return;
        if (it.onlyIf && d.daMethod !== it.onlyIf) return;
        assumptions.push({ label: it.label, value: assumptionText(it, d[it.key]) });
      });
    });
    var charts = [];
    var j1 = chartJpeg("chRevenue");
    var j2 = chartJpeg("chEbitda");
    if (j1) charts.push({ title: "Ingresos mensuales · real y escenarios (CLP)", b64: j1.b64, w: j1.w, h: j1.h });
    if (j2) charts.push({ title: "EBITDA mensual · real y escenarios (CLP)", b64: j2.b64, w: j2.w, h: j2.h });

    var spec = {
      scenario: SC_LABEL[state.active],
      period: FC[0] + " a " + FC[FC.length - 1],
      lastReal: HIST[HIST.length - 1],
      kpis: [
        { label: "Ingresos 12m", text: ForecastPDF.formatMM(k.revenue12) + " MM", sub: sgn(k.revenueGrowth) + " vs 12m real" },
        { label: "EBITDA 12m", text: ForecastPDF.formatMM(k.ebitda12) + " MM", sub: "margen " + pct(k.ebitdaMargin) },
        { label: "Utilidad neta 12m", text: ForecastPDF.formatMM(k.netIncome12) + " MM", sub: "margen neto " + pct(k.netIncome12 / k.revenue12) },
        { label: "Flujo de caja libre 12m", text: ForecastPDF.formatMM(k.fcf12) + " MM", sub: "CFO + CFI" },
        { label: "Caja final", text: ForecastPDF.formatMM(k.cashEnd) + " MM", sub: "a " + FC[FC.length - 1] },
        { label: "Deuda final", text: ForecastPDF.formatMM(k.debtEnd) + " MM", sub: "revolver " + ForecastPDF.formatMM(k.revolverEnd) + " MM" }
      ],
      note: "Modelo mensual en CLP nominal construido sobre " + N_HIST + " meses reales (" + HIST[0] + " – " +
        HIST[HIST.length - 1] + "). Este informe contiene únicamente los 12 meses proyectados; el último " +
        "cierre real (" + HIST[HIST.length - 1] + ") se usa como punto de partida. La estacionalidad suma 12 " +
        "(media 1) y el balance cuadra mes a mes (Activos = Pasivos + Patrimonio). Los valores exactos en CLP están en la " +
        "exportación a Excel.",
      statements: statements,
      assumptions: assumptions,
      season: { labels: RANGE_LABELS, values: d.season },
      charts: charts
    };

    var blob;
    try { blob = ForecastPDF.build(spec); }
    catch (e) { toast("No se pudo generar el PDF: " + e.message); return; }

    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "Rolling_Forecast_" + SC_LABEL[state.active] + ".pdf";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1200);
    toast("PDF descargado: resumen, 3 estados y supuestos");
  }

  function saveConfig() {
    var cfg = { app: "rolling-forecast", version: 1, saved: new Date().toISOString(), active: state.active, range: state.range, drivers: state.drivers };
    download("forecast_config.json", JSON.stringify(cfg, null, 2), "application/json");
    toast("Configuración descargada");
  }

  function normRange(v) {
    if (v === "fc" || v === "last" || v === "all") return v;
    if (v === 48) return "all";     // compatibilidad con versiones previas
    if (v === 12) return "fc";
    return null;
  }

  function loadConfig(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var cfg = JSON.parse(fr.result);
        if (!cfg || !cfg.drivers) throw new Error("Archivo sin supuestos");
        SC_KEYS.forEach(function (k) {
          if (cfg.drivers[k]) state.drivers[k] = mergeSavedDrivers(DATA.scenarios[k].drivers, cfg.drivers[k]);
          enforceSeason(state.drivers[k]);
        });
        if (cfg.active && SC_KEYS.indexOf(cfg.active) >= 0) setScenario(cfg.active, true);
        var rng = normRange(cfg.range);
        if (rng) { state.range = rng; syncRangeButtons(); }
        buildPanel(); compute(); renderAll();
        toast("Configuración cargada");
      } catch (e) {
        toast("No se pudo leer el archivo: " + e.message);
      }
    };
    fr.readAsText(file);
  }

  var persistTimer = null;
  function datasetKey() {
    return (DATA.meta.lastRealMonth || "") + "|" + (DATA.meta.generated || "");
  }
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(function () {
      try { localStorage.setItem(STORE_KEY, JSON.stringify({ dataset: datasetKey(), active: state.active, range: state.range, drivers: state.drivers })); }
      catch (e) { /* almacenamiento restringido: se ignora */ }
    }, 400);
  }

  function restore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var cfg = JSON.parse(raw);
      if (!cfg || !cfg.drivers) return;
      // Si el dataset cambió (nuevo cierre mensual), los supuestos guardados
      // pertenecen a otra corrida: se descartan y se usan los recalibrados.
      if (cfg.dataset !== datasetKey()) {
        localStorage.removeItem(STORE_KEY);
        return;
      }
      SC_KEYS.forEach(function (k) {
        if (cfg.drivers[k]) state.drivers[k] = mergeSavedDrivers(DATA.scenarios[k].drivers, cfg.drivers[k]);
        enforceSeason(state.drivers[k]);
      });
      // Las versiones previas guardaban un número (48/12): se ignora y se usa el
      // nuevo valor por defecto (12 proyectados) para no abrir con la vista histórica.
      var rng = typeof cfg.range === "string" ? normRange(cfg.range) : null;
      if (rng) state.range = rng;
      if (cfg.active && SC_KEYS.indexOf(cfg.active) >= 0) state.active = cfg.active;
      syncRangeButtons();
    } catch (e) { /* ignore */ }
  }

  function resetScenario() {
    state.drivers[state.active] = clone(DATA.scenarios[state.active].drivers);
    enforceSeason(state.drivers[state.active]);
    buildPanel(); compute(); renderAll(); toast("Supuestos restablecidos: " + SC_LABEL[state.active]);
  }

  function resetAll() {
    SC_KEYS.forEach(function (k) {
      state.drivers[k] = clone(DATA.scenarios[k].drivers);
      enforceSeason(state.drivers[k]);
    });
    state.active = "base";
    syncScenarioButtons(); buildPanel(); compute(); renderAll(); toast("Los 3 escenarios fueron restablecidos");
  }

  /* ----------------------------------------------------------------- toast */
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2200);
  }

  /* ---------------------------------------------------------------- eventos */
  function setScenario(k, silent) {
    state.active = k;
    syncScenarioButtons();
    buildPanel();
    compute();
    renderAll();
    if (!silent) toast("Escenario: " + SC_LABEL[k]);
  }

  function syncScenarioButtons() {
    document.querySelectorAll(".sc-btn").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-scenario") === state.active);
    });
  }

  function syncRangeButtons() {
    document.querySelectorAll("#rangeSeg .seg-btn").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-range") === state.range);
    });
  }

  function renderAll() {
    renderKPIs();
    renderAlerts();
    renderStatus();
    renderCharts();
    renderTable();
    persist();
  }

  function bind() {
    document.querySelectorAll(".sc-btn").forEach(function (b) {
      b.addEventListener("click", function () { setScenario(b.getAttribute("data-scenario")); });
    });

    document.querySelectorAll(".tab").forEach(function (t) {
      t.addEventListener("click", function () {
        state.tab = t.getAttribute("data-tab");
        document.querySelectorAll(".tab").forEach(function (x) { x.classList.toggle("active", x === t); });
        renderTable();
      });
    });

    document.querySelectorAll("#rangeSeg .seg-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        state.range = b.getAttribute("data-range");
        syncRangeButtons();
        renderTable();
        persist();
      });
    });

    document.getElementById("driverPanel").addEventListener("input", function (e) {
      var el = e.target;
      if (el.hasAttribute("data-season")) {
        var idx = +el.getAttribute("data-season");
        var v = parseFloat(el.value);
        if (!isFinite(v)) return;
        v = Math.min(1.5, Math.max(0.5, v));
        setDriver(null, v, true, idx);
        return;
      }
      var key = el.getAttribute("data-key");
      if (!key) return;
      if (el.type === "checkbox") { setDriver(key, el.checked); return; }
      if (el.tagName === "SELECT") {
        setDriver(key, el.value);
        buildPanel();
        return;
      }
      var val = parseFloat(el.value);
      if (!isFinite(val)) return;
      var mn = parseFloat(el.min), mx = parseFloat(el.max);
      if (isFinite(mn)) val = Math.max(mn, Math.min(mx, val));
      setDriver(key, val);
      // sincroniza el gemelo (slider <-> numero)
      var twin = document.querySelector('#driverPanel [data-key="' + key + '"]' +
        (el.type === "range" ? ':not([type="range"])' : '[type="range"]'));
      if (twin) {
        twin.value = val;
        if (twin.type === "range") twin.style.setProperty("--fill", ((val - +twin.min) / (+twin.max - +twin.min)) * 100 + "%");
      }
      if (el.type === "range") el.style.setProperty("--fill", ((val - +el.min) / (+el.max - +el.min)) * 100 + "%");
    });

    document.getElementById("driverPanel").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-act]");
      if (!btn) return;
      var d = activeDrivers();
      if (btn.getAttribute("data-act") === "norm-season") {
        var m = d.season.reduce(function (a, b) { return a + b; }, 0) / 12;
        d.season = d.season.map(function (x) { return x / m; });
        enforceSeason(d);
        toast("Estacionalidad normalizada (suma 12, media 1)");
      } else if (btn.getAttribute("data-act") === "reset-season") {
        d.season = DATA.stats.season.slice();
        enforceSeason(d);
        toast("Estacionalidad histórica restablecida (suma 12)");
      }
      buildPanel(); compute(); renderAll();
    });

    document.getElementById("btnReset").addEventListener("click", resetScenario);
    document.getElementById("btnResetAll").addEventListener("click", resetAll);
    document.getElementById("btnSave").addEventListener("click", saveConfig);
    document.getElementById("btnLoad").addEventListener("click", function () { document.getElementById("fileInput").click(); });
    document.getElementById("fileInput").addEventListener("change", function (e) {
      if (e.target.files && e.target.files[0]) loadConfig(e.target.files[0]);
      e.target.value = "";
    });
    document.getElementById("btnExcel").addEventListener("click", exportExcel);
    document.getElementById("btnPdf").addEventListener("click", exportPdf);

    document.getElementById("btnCollapse").addEventListener("click", function () {
      document.getElementById("sidebar").parentElement.classList.toggle("side-hidden");
    });
    document.getElementById("btnPanel").addEventListener("click", function () {
      document.getElementById("sidebar").parentElement.classList.toggle("side-hidden");
    });
  }

  /* ------------------------------------------------------------------ init */
  function init() {
    document.getElementById("periodLabel").textContent =
      "Real " + HIST[0] + " – " + HIST[HIST.length - 1] + "  ·  Proyección " + FC[0] + " – " + FC[FC.length - 1] + "  ·  CLP";
    document.getElementById("lastReal").textContent = HIST[HIST.length - 1];
    document.getElementById("engineVer").textContent = "v" + Engine.VERSION;

    // Etiqueta dinámica del botón "último real + 12" (p. ej. OCT-26 + 12).
    var lastM = HIST[HIST.length - 1];
    var btnLast = document.querySelector('#rangeSeg .seg-btn[data-range="last"]');
    if (btnLast && lastM) btnLast.textContent = lastM.slice(0, 3) + "-" + lastM.slice(-2) + " + 12";
    var btnAll = document.querySelector('#rangeSeg .seg-btn[data-range="all"]');
    if (btnAll) btnAll.textContent = N_HIST + "m + 12m";

    restore();
    syncScenarioButtons();
    syncRangeButtons();
    buildPanel();
    compute();
    bind();
    renderAll();

    if (window.innerWidth < 1150) document.getElementById("sidebar").parentElement.classList.add("side-hidden");

    if (!window.Chart) {
      document.querySelectorAll(".chart-box").forEach(function (b) {
        b.innerHTML = '<div style="display:grid;place-items:center;height:100%;color:#94a3b8;font-size:11px;text-align:center">' +
          "Gráfico no disponible: no se encontró vendor/chart.umd.min.js</div>";
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
