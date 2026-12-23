/* ============================================================================
 * engine.js — Motor financiero integrado (12 meses, 3 estados contables)
 * ----------------------------------------------------------------------------
 * Se usa tal cual en el navegador (window.FinEngine) y en Node (module.exports),
 * de modo que el forecast que muestra la app es el mismo que valida Python.
 *
 * Reglas de integridad garantizadas por construcción:
 *   Activos = Pasivos + Patrimonio      (todo movimiento tiene contrapartida)
 *   Caja final CF = Caja del Balance
 *   Resultados acumulados = anterior + Utilidad neta − Dividendos
 *   NOPAT = EBIT x (1 − tasa)
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FinEngine = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VERSION = "1.2.0";
  var N_MONTHS = 12;

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function defaultDrivers(data) {
    var d = clone(data.driversDefault);
    if (data.scenarios && data.scenarios.base) d = clone(data.scenarios.base.drivers);
    return d;
  }

  function scenarioDrivers(data, key) {
    if (data.scenarios && data.scenarios[key]) return clone(data.scenarios[key].drivers);
    return defaultDrivers(data);
  }

  function sum(a) {
    var s = 0;
    for (var i = 0; i < a.length; i++) s += a[i];
    return s;
  }

  /* ------------------------------------------------------------------ RUN */
  function run(data, d) {
    var A = data.anchors;
    var season = d.season && d.season.length === 12 ? d.season : data.driversDefault.season;

    // --- tasas
    var gAnnual = Math.max(-99, d.growthAnnual) / 100;
    var gMonth = Math.pow(1 + gAnnual, 1 / 12) - 1;
    // Compatibilidad: configuraciones antiguas traen un solo fixedCostGrowth.
    // El dataset nuevo estima remuneraciones y administración por separado.
    var remGrowth = (d.remGrowth == null) ? (d.fixedCostGrowth || 0) : d.remGrowth;
    var gaGrowth = (d.gaGrowth == null) ? (d.fixedCostGrowth || 0) : d.gaGrowth;
    var remGMonth = Math.pow(1 + Math.max(-99, remGrowth) / 100, 1 / 12) - 1;
    var gaGMonth = Math.pow(1 + Math.max(-99, gaGrowth) / 100, 1 / 12) - 1;
    var taxRate = d.taxRate / 100;
    var intRateM = d.interestRate / 100 / 12;
    var revRateM = d.revolverRate / 100 / 12;
    var finIncRateM = d.finIncomeRate / 100 / 12;

    // --- estado inicial (cierre del ultimo mes real)
    var cash = A.cash;
    var arPrev = A.ar, invPrev = A.inventory, ocaPrev = A.otherCA;
    var apPrev = A.ap, payrollPrev = A.payrollPayable, taxPrev = A.taxPayable;
    var ppeGross = A.ppeGross, ppeAcc = A.ppeAcc;
    var intangGross = A.intangGross, intangAcc = A.intangAcc;
    var termDebt = A.termDebt, revolver = A.revolver || 0;
    var capital = A.capital, retained = A.retained;
    var retainedPrev = retained;
    // mes calendario del ultimo cierre real (0=Ene ... 11=Dic)
    var MONTHS = {
      Ene: 0, Feb: 1, Mar: 2, Abr: 3, May: 4, Jun: 5,
      Jul: 6, Ago: 7, Sep: 8, Oct: 9, Nov: 10, Dic: 11,
      // compatibilidad con etiquetas historicas en ingles
      Jan: 0, Apr: 3, Aug: 7, Dec: 11
    };
    var lastIdx = MONTHS[String((data.meta && data.meta.lastRealMonth) || "").slice(0, 3)];
    if (lastIdx === undefined) lastIdx = 10;
    var dsl = A.revenue / season[lastIdx];  // ingreso desestacionalizado del ultimo mes real

    var o = {};
    [
      "revenue", "cogs", "grossMargin", "rem", "gc", "ga", "ebitda", "da", "ebit",
      "finIncome", "finExpense", "other", "pretax", "tax", "netIncome",
      "cash", "ar", "inventory", "otherCA", "totalCA", "ppeGross", "ppeAcc", "ppeNet",
      "intangGross", "intangAcc", "intangNet", "totalNCA", "totalAssets",
      "ap", "payrollPayable", "taxPayable", "debtCurrent", "debtNonCurrent", "totalDebt",
      "totalCL", "totalNCL", "totalLiab", "capital", "retained", "equity", "totalLE",
      "balanceDiff", "nopat", "daAddBack", "dAR", "dInv", "dOCA", "dAP", "dPayroll",
      "dTaxPay", "cfoNopat", "bridge", "cfo", "capex", "cfi", "fcf",
      "newDebt", "debtAmort", "revolverDraw", "revolverRepay", "dividends", "cff",
      "netCashChange", "cashStart", "cashEnd", "cashDiff", "reDiff", "nopatDiff",
      "revolver", "depPPE", "amortIntangibles", "fixedCosts", "variableCosts"
    ].forEach(function (k) { o[k] = []; });

    for (var t = 1; t <= N_MONTHS; t++) {
      // ---------------------------------------------------------- EERR
      dsl *= (1 + gMonth);
      var monthIdx = (lastIdx + t) % 12;
      var revenue = dsl * season[monthIdx] * (1 + (d.levelAdj || 0) / 100);

      var cogs = -(d.cogsPct / 100) * revenue;
      var grossMargin = revenue + cogs;

      var remF = Math.pow(1 + remGMonth, t);
      var gaF = Math.pow(1 + gaGMonth, t);
      var rem = -(d.remFixed * remF + (d.remVarPct / 100) * revenue);
      // Gasto comercial: componente variable como % de ventas. El componente
      // fijo es 0 y no recibe crecimiento; no debe depender de rem/ga.
      var gc = -((d.gcFixed || 0) + (d.gcVarPct / 100) * revenue);
      var ga = -(d.gaFixed * gaF + (d.gaVarPct / 100) * revenue);

      var ebitda = grossMargin + rem + gc + ga;

      // D&A: PPE por vida util + amortizacion de intangibles (tope en cero)
      var intangNetPrev = intangGross + intangAcc;
      var amortInt = Math.min(d.amortIntangibles || 0, Math.max(intangNetPrev, 0));
      var depPPEnow;
      if (d.daMethod === "constante") {
        depPPEnow = Math.max(d.daConstant - (d.amortIntangibles || 0), 0);
      } else {
        depPPEnow = d.usefulLifeMonths > 0 ? ppeGross / d.usefulLifeMonths : 0;
      }
      var daTotal = depPPEnow + amortInt;
      var da = -daTotal;
      var ebit = ebitda + da;

      // Resultado financiero (saldos iniciales, sin circularidad)
      var finIncome = cash * finIncRateM;
      var finExpense = -(termDebt * intRateM + revolver * revRateM);
      var other = d.otherResults || 0;
      var pretax = ebit + finIncome + finExpense + other;
      var tax = -taxRate * Math.max(pretax, 0);
      var netIncome = pretax + tax;
      var dividends = (d.dividendPayout / 100) * Math.max(netIncome, 0);

      // ------------------------------------------------------ CAPITAL TRABAJO
      var ar = (d.dso / 30) * revenue;
      var inventory = (d.dio / 30) * (-cogs);
      var ap = (d.dpo / 30) * (-cogs);
      var otherCA = ocaPrev + d.ocaGrowth;
      var payrollPayable = (d.payrollDays / 30) * (-rem);
      var taxPayable = (d.taxDays / 30) * (-tax);

      var dAR = ar - arPrev, dInv = inventory - invPrev, dOCA = otherCA - ocaPrev;
      var dAP = ap - apPrev, dPayroll = payrollPayable - payrollPrev, dTaxPay = taxPayable - taxPrev;

      // --------------------------------------------------------- INVERSION
      var capex = -(d.capexPct / 100) * revenue;
      ppeGross += -capex;
      ppeAcc -= depPPEnow;
      var ppeNet = ppeGross + ppeAcc;
      intangAcc -= amortInt;
      var intangNet = intangGross + intangAcc;

      // ------------------------------------------------------ FLUJO DE CAJA
      var nopat = ebit * (1 - taxRate);
      var cfoNopat = nopat + daTotal - dAR - dInv - dOCA + dAP + dPayroll + dTaxPay;
      var bridge = netIncome - nopat;
      var cfo = cfoNopat + bridge;
      var cfi = capex;
      var fcf = cfo + cfi;

      // ---------------------------------------------- DEUDA Y FINANCIAMIENTO
      var newDebt = d.newDebt || 0;
      var debtAmort = Math.min(Math.max(d.amortDebt || 0, 0), termDebt + newDebt);
      var termAfter = termDebt + newDebt - debtAmort;

      var cffPre = newDebt - debtAmort - dividends;
      var preFinCash = cash + cfo + cfi + cffPre;

      var draw = 0, repay = 0;
      if (d.autoFinancing) {
        if (preFinCash < d.minCash) draw = d.minCash - preFinCash;
        else if (revolver > 0) repay = Math.min(revolver, preFinCash - d.minCash);
      }
      var cff = cffPre + draw - repay;
      var netCashChange = cfo + cfi + cff;
      var cashEnd = cash + netCashChange;

      revolver = revolver + draw - repay;
      termDebt = termAfter;

      // ------------------------------------------------------------ BALANCE
      var totalDebt = termDebt + revolver;
      var debtCurrent = totalDebt * d.currentShare;
      var debtNonCurrent = totalDebt - debtCurrent;

      retained = retained + netIncome - dividends;
      var equity = capital + retained;

      var totalCA = cashEnd + ar + inventory + otherCA;
      var totalNCA = ppeNet + intangNet;
      var totalAssets = totalCA + totalNCA;

      var totalCL = ap + payrollPayable + taxPayable + debtCurrent;
      var totalNCL = debtNonCurrent;
      var totalLiab = totalCL + totalNCL;
      var totalLE = totalLiab + equity;

      var balanceDiff = totalAssets - totalLE;

      // ------------------------------------------------------------ Chequeos
      var cashDiff = cashEnd - (cash + netCashChange);
      var reDiff = (retained - retainedPrev) - (netIncome - dividends);
      var nopatDiff = nopat - ebit * (1 - taxRate);

      // ------------------------------------------------------------- Guardar
      o.revenue.push(revenue); o.cogs.push(cogs); o.grossMargin.push(grossMargin);
      o.rem.push(rem); o.gc.push(gc); o.ga.push(ga);
      o.ebitda.push(ebitda); o.da.push(da); o.ebit.push(ebit);
      o.finIncome.push(finIncome); o.finExpense.push(finExpense); o.other.push(other);
      o.pretax.push(pretax); o.tax.push(tax); o.netIncome.push(netIncome);

      o.cash.push(cashEnd); o.ar.push(ar); o.inventory.push(inventory); o.otherCA.push(otherCA);
      o.totalCA.push(totalCA); o.ppeGross.push(ppeGross); o.ppeAcc.push(ppeAcc); o.ppeNet.push(ppeNet);
      o.intangGross.push(intangGross); o.intangAcc.push(intangAcc); o.intangNet.push(intangNet);
      o.totalNCA.push(totalNCA); o.totalAssets.push(totalAssets);
      o.ap.push(ap); o.payrollPayable.push(payrollPayable); o.taxPayable.push(taxPayable);
      o.debtCurrent.push(debtCurrent); o.debtNonCurrent.push(debtNonCurrent); o.totalDebt.push(totalDebt);
      o.totalCL.push(totalCL); o.totalNCL.push(totalNCL); o.totalLiab.push(totalLiab);
      o.capital.push(capital); o.retained.push(retained); o.equity.push(equity); o.totalLE.push(totalLE);
      o.balanceDiff.push(balanceDiff);

      o.nopat.push(nopat); o.daAddBack.push(daTotal); o.depPPE.push(depPPEnow);
      o.dAR.push(dAR); o.dInv.push(dInv); o.dOCA.push(dOCA);
      o.dAP.push(dAP); o.dPayroll.push(dPayroll); o.dTaxPay.push(dTaxPay);
      o.cfoNopat.push(cfoNopat); o.bridge.push(bridge); o.cfo.push(cfo);
      o.capex.push(capex); o.cfi.push(cfi); o.fcf.push(fcf);
      o.newDebt.push(newDebt); o.debtAmort.push(-debtAmort);
      o.revolverDraw.push(draw); o.revolverRepay.push(-repay);
      o.dividends.push(-dividends); o.cff.push(cff);
      o.netCashChange.push(netCashChange);
      o.cashStart.push(cash); o.cashEnd.push(cashEnd);
      o.cashDiff.push(cashDiff); o.reDiff.push(reDiff); o.nopatDiff.push(nopatDiff);
      o.revolver.push(revolver);
      o.amortIntangibles.push(amortInt);
      o.fixedCosts.push(-(d.remFixed * remF + d.gaFixed * gaF + (d.gcFixed || 0)));
      o.variableCosts.push(-((d.remVarPct + d.gcVarPct + d.gaVarPct) / 100) * revenue);

      // ------------------------------------------------------------ Avanzar
      cash = cashEnd;
      arPrev = ar; invPrev = inventory; ocaPrev = otherCA;
      apPrev = ap; payrollPrev = payrollPayable; taxPrev = taxPayable;
      retainedPrev = retained;
    }

    // ------------------------------------------------------------- KPIs
    var histRev12 = sum(data.history.eerr.revenue.slice(-12));
    var rev12 = sum(o.revenue);
    o.kpis = {
      revenue12: rev12,
      revenueGrowth: rev12 / histRev12 - 1,
      ebitda12: sum(o.ebitda),
      ebitdaMargin: sum(o.ebitda) / rev12,
      ebit12: sum(o.ebit),
      netIncome12: sum(o.netIncome),
      netMargin: sum(o.netIncome) / rev12,
      fcf12: sum(o.fcf),
      cashEnd: o.cash[N_MONTHS - 1],
      debtEnd: o.totalDebt[N_MONTHS - 1],
      revolverEnd: o.revolver[N_MONTHS - 1],
      dividends12: -sum(o.dividends),
      capex12: -sum(o.capex),
      minCashMonth: Math.min.apply(null, o.cash),
      workingCapitalEnd: o.ar[N_MONTHS - 1] + o.inventory[N_MONTHS - 1] +
                         o.otherCA[N_MONTHS - 1] - o.ap[N_MONTHS - 1],
      histRevenue12: histRev12
    };

    // ------------------------------------------------------------- Chequeos
    var maxAbs = function (arr) {
      var m = 0;
      for (var i = 0; i < arr.length; i++) m = Math.max(m, Math.abs(arr[i]));
      return m;
    };
    // Control independiente: balanceMax (Activos − Pasivos − Patrimonio). Como cada
    // cuenta se mueve por su propio driver, un error en cualquier regla lo descuadra.
    // cashMax, reMax y nopatMax son controles de consistencia interna: se calculan
    // con las mismas variables del modelo y por construcción valen cero.
    var tol = 0.01; // 1 centavo CLP
    o.checks = {
      balanceMax: maxAbs(o.balanceDiff),
      cashMax: maxAbs(o.cashDiff),
      reMax: maxAbs(o.reDiff),
      nopatMax: maxAbs(o.nopatDiff),
      tol: tol,
      ok: maxAbs(o.balanceDiff) < tol && maxAbs(o.cashDiff) < tol &&
          maxAbs(o.reDiff) < tol && maxAbs(o.nopatDiff) < tol
    };

    o.summary = {
      cfo12: sum(o.cfo), cfi12: sum(o.cfi), cff12: sum(o.cff),
      netCash12: sum(o.netCashChange),
      cashStart: A.cash, cashEnd: o.cash[N_MONTHS - 1],
      nopat12: sum(o.nopat), da12: sum(o.daAddBack),
      dAR12: sum(o.dAR), dInv12: sum(o.dInv), dOCA12: sum(o.dOCA),
      dAP12: sum(o.dAP), dPayroll12: sum(o.dPayroll), dTaxPay12: sum(o.dTaxPay),
      bridge12: sum(o.bridge), fcf12: sum(o.fcf),
      capex12: -sum(o.capex), dividends12: -sum(o.dividends),
      newDebt12: sum(o.newDebt), amort12: -sum(o.debtAmort),
      draws12: sum(o.revolverDraw), repays12: -sum(o.revolverRepay)
    };

    return o;
  }

  return {
    VERSION: VERSION,
    N_MONTHS: N_MONTHS,
    run: run,
    defaultDrivers: defaultDrivers,
    scenarioDrivers: scenarioDrivers,
    clone: clone
  };
});
