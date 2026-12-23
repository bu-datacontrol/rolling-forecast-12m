/* test_engine.js — pruebas funcionales del motor financiero.
 * Verifica propagacion de drivers, integridad contable bajo perturbaciones
 * aleatorias e independencia de escenarios.
 * Uso: node scripts/test_engine.js */
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Engine = require(path.join(ROOT, "assets", "engine.js"));
const data = require(path.join(ROOT, "forecast_data.json"));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function base() { return Engine.scenarioDrivers(data, "base"); }
function run(d) { return Engine.run(data, d); }
const close = (a, b) => Math.abs(a - b) < 1e-6;

console.log("=".repeat(74));
console.log("1. INTEGRIDAD CONTABLE (3 escenarios)");
console.log("=".repeat(74));
for (const sc of ["base", "optimista", "pesimista"]) {
  const r = run(Engine.scenarioDrivers(data, sc));
  check(`${sc}: Activos = Pasivos + Patrimonio`,
        r.checks.balanceMax < 0.01, `max=${r.checks.balanceMax.toExponential(2)}`);
  check(`${sc}: Caja final CF = Caja Balance`,
        r.checks.cashMax < 0.01, `max=${r.checks.cashMax.toExponential(2)}`);
  check(`${sc}: Resultados acumulados roll-forward`,
        r.checks.reMax < 0.01, `max=${r.checks.reMax.toExponential(2)}`);
  check(`${sc}: NOPAT = EBIT x (1-t)`,
        r.checks.nopatMax < 0.01, `max=${r.checks.nopatMax.toExponential(2)}`);
}

console.log("\n" + "=".repeat(74));
console.log("2. PROPAGACION DE DRIVERS");
console.log("=".repeat(74));
const r0 = run(base());

// --- crecimiento de ventas
let d = base(); d.growthAnnual += 5;
let r = run(d);
check("Crecimiento +5pp eleva Ingresos", r.kpis.revenue12 > r0.kpis.revenue12);
check("Crecimiento +5pp eleva Costo de ventas", Math.abs(r.cogs[11]) > Math.abs(r0.cogs[11]));
check("Crecimiento +5pp eleva EBITDA", r.kpis.ebitda12 > r0.kpis.ebitda12);
check("Crecimiento +5pp eleva Utilidad neta", r.kpis.netIncome12 > r0.kpis.netIncome12);
check("Crecimiento +5pp eleva Cuentas por cobrar", r.ar[11] > r0.ar[11]);
check("Crecimiento +5pp eleva Inventarios", r.inventory[11] > r0.inventory[11]);
check("Crecimiento +5pp eleva CAPEX", r.summary.capex12 > r0.summary.capex12);
check("Crecimiento +5pp eleva Caja", r.kpis.cashEnd > r0.kpis.cashEnd);

// --- costo de ventas
d = base(); d.cogsPct += 3;
r = run(d);
check("Costo +3pp reduce EBITDA", r.kpis.ebitda12 < r0.kpis.ebitda12);
check("Costo +3pp reduce Utilidad neta", r.kpis.netIncome12 < r0.kpis.netIncome12);
check("Costo +3pp no altera Ingresos", close(r.kpis.revenue12, r0.kpis.revenue12));

// --- remuneraciones y administración con drivers independientes
d = base(); d.remGrowth += 5;
r = run(d);
check("Crecimiento de remuneraciones eleva el gasto de remuneraciones", -r.rem[11] > -r0.rem[11] + 1);
check("Crecimiento de remuneraciones no altera administración", close(r.ga[11], r0.ga[11]));
check("Crecimiento de remuneraciones no altera gasto comercial", close(r.gc[11], r0.gc[11]));

d = base(); d.gaGrowth += 5;
r = run(d);
check("Crecimiento de administración eleva el gasto de administración", -r.ga[11] > -r0.ga[11] + 1);
check("Crecimiento de administración no altera remuneraciones", close(r.rem[11], r0.rem[11]));
check("Crecimiento de administración no altera gasto comercial", close(r.gc[11], r0.gc[11]));

d = base(); r = run(d);
check("Gasto comercial = % de ventas (sin crecimiento fijo)",
      r.gc.every((v, i) => close(-v, (d.gcFixed || 0) + d.gcVarPct / 100 * r.revenue[i])));

// --- DSO
d = base(); d.dso += 10;
r = run(d);
check("DSO +10 dias aumenta Cuentas por cobrar", r.ar[11] > r0.ar[11] + 1e6);
check("DSO +10 dias reduce Caja (mas capital de trabajo)", r.kpis.cashEnd < r0.kpis.cashEnd);
check("DSO +10 dias reduce flujo operativo", r.summary.cfo12 < r0.summary.cfo12);

// --- DIO
d = base(); d.dio += 10;
r = run(d);
check("DIO +10 dias aumenta Inventarios", r.inventory[11] > r0.inventory[11] + 1e6);
check("DIO +10 dias reduce Caja", r.kpis.cashEnd < r0.kpis.cashEnd);

// --- DPO
d = base(); d.dpo += 10;
r = run(d);
check("DPO +10 dias aumenta Cuentas por pagar", r.ap[11] > r0.ap[11] + 1e6);
check("DPO +10 dias aumenta Caja (financiamiento de proveedores)", r.kpis.cashEnd > r0.kpis.cashEnd);

// --- CAPEX
d = base(); d.capexPct += 3;
r = run(d);
check("CAPEX +3pp eleva PPE bruto", r.ppeGross[11] > r0.ppeGross[11] + 1e6);
check("CAPEX +3pp reduce Caja", r.kpis.cashEnd < r0.kpis.cashEnd);
check("CAPEX +3pp reduce flujo de inversion", r.summary.cfi12 < r0.summary.cfi12);
check("CAPEX +3pp eleva D&A (vida util)", r.daAddBack[11] > r0.daAddBack[11]);

// --- deuda
d = base(); d.amortDebt += 2e6;
r = run(d);
check("Mayor amortizacion reduce deuda", r.totalDebt[11] < r0.totalDebt[11]);
check("Mayor amortizacion reduce gasto financiero", -r.finExpense[11] < -r0.finExpense[11]);
check("Mayor amortizacion reduce caja", r.kpis.cashEnd < r0.kpis.cashEnd);

// --- impuestos
d = base(); d.taxRate += 5;
r = run(d);
check("Mayor tasa reduce Utilidad neta", r.kpis.netIncome12 < r0.kpis.netIncome12);

// --- dividendos
d = base(); d.dividendPayout = 40;
r = run(d);
check("Dividendos reducen caja", r.kpis.cashEnd < r0.kpis.cashEnd);
check("Dividendos no alteran EBIT", close(r.kpis.ebit12, r0.kpis.ebit12));
check("Dividendos reducen el resultado financiero (menos caja)", r.finIncome[11] < r0.finIncome[11]);
check("Dividendos reducen Resultados acumulados", r.retained[11] < r0.retained[11]);

// --- estacionalidad (el mes ancla es el ultimo real: ajustar marzo redistribuye el nivel)
var marIdx = data.meta.forecastMonths.findIndex(function (m) { return m.slice(0, 3) === "Mar"; });
d = base(); d.season = d.season.map((v, i) => (i === 2 ? v * 0.8 : v));
r = run(d);
check("Factor estacional de marzo modifica Ingresos de marzo", marIdx >= 0 && !close(r.revenue[marIdx], r0.revenue[marIdx]));
check("Factor estacional de marzo modifica el total de ingresos", !close(r.kpis.revenue12, r0.kpis.revenue12));

// --- capital de trabajo / otros activos
d = base(); d.ocaGrowth *= 4;
r = run(d);
check("Mayor crecimiento de otros activos reduce caja", r.kpis.cashEnd < r0.kpis.cashEnd);

console.log("\n" + "=".repeat(74));
console.log("3. INDEPENDENCIA DE ESCENARIOS");
console.log("=".repeat(74));
const eb = run(Engine.scenarioDrivers(data, "base"));
const eo = run(Engine.scenarioDrivers(data, "optimista"));
const ep = run(Engine.scenarioDrivers(data, "pesimista"));
check("Optimista > Base en ingresos", eo.kpis.revenue12 > eb.kpis.revenue12);
check("Pesimista < Base en ingresos", ep.kpis.revenue12 < eb.kpis.revenue12);
check("Escalado de nivel: Optimista ~+15% vs Base",
      Math.abs(eo.kpis.revenue12 / eb.kpis.revenue12 - 1.15) < 1e-9,
      (eo.kpis.revenue12 / eb.kpis.revenue12).toFixed(6));
check("Escalado de nivel: Pesimista ~-15% vs Base",
      Math.abs(ep.kpis.revenue12 / eb.kpis.revenue12 - 0.85) < 1e-9,
      (ep.kpis.revenue12 / eb.kpis.revenue12).toFixed(6));
check("Costos fijos (remuneraciones y administración) identicos entre escenarios",
      close(eo.ga[11], eb.ga[11]) && close(ep.ga[11], eb.ga[11]) &&
      close(eo.rem[11], eb.rem[11]) && close(ep.rem[11], eb.rem[11]));
check("Gasto comercial escala con ventas entre escenarios",
      close(-eo.gc[11] / -eb.gc[11], eo.revenue[11] / eb.revenue[11]) &&
      close(-ep.gc[11] / -eb.gc[11], ep.revenue[11] / eb.revenue[11]));

console.log("\n" + "=".repeat(74));
console.log("4. FUZZ TEST: 300 configuraciones aleatorias");
console.log("=".repeat(74));
let worst = 0, worstCfg = null;
function rand(a, b) { return a + Math.random() * (b - a); }
for (let i = 0; i < 300; i++) {
  const d = base();
  d.growthAnnual = rand(-25, 25);
  d.levelAdj = rand(-30, 30);
  d.cogsPct = rand(40, 75);
  d.remFixed = rand(1e7, 5e7);
  d.remGrowth = rand(-5, 10);
  d.gcVarPct = rand(0, 10);
  d.gaFixed = rand(5e6, 3e7);
  d.gaGrowth = rand(-5, 10);
  d.capexPct = rand(0, 12);
  d.dso = rand(0, 90);
  d.dio = rand(0, 120);
  d.dpo = rand(0, 90);
  d.ocaGrowth = rand(-5e5, 2e6);
  d.newDebt = rand(0, 2e7);
  d.amortDebt = rand(0, 1e7);
  d.interestRate = rand(0, 20);
  d.finIncomeRate = rand(0, 8);
  d.otherResults = rand(-5e6, 5e6);
  d.taxRate = rand(0, 35);
  d.dividendPayout = rand(0, 100);
  d.minCash = rand(0, 3e8);
  d.autoFinancing = Math.random() > 0.2;
  d.season = d.season.map(() => rand(0.8, 1.2));
  const r = run(d);
  if (r.checks.balanceMax > worst) { worst = r.checks.balanceMax; worstCfg = i; }
  if (Math.abs(r.checks.balanceMax) > 0.01) {
    console.log(`  FALLA balance en config ${i}: ${r.checks.balanceMax}`);
    break;
  }
}
check(`Balance cuadra en 300 configuraciones (peor=${worst.toExponential(2)}, cfg ${worstCfg})`, worst < 0.01);

// Financiamiento de deficit
const deficit = base();
deficit.minCash = 5e9; // politica de caja imposible
const rd = run(deficit);
check("Regla de financiamiento activa el revolver", rd.kpis.revolverEnd > 0);
check("Revolver cubre la caja minima", Math.abs(rd.kpis.cashEnd - 5e9) < 1 || rd.kpis.cashEnd >= 5e9 - 1);

console.log("\n" + "=".repeat(74));
console.log(`RESULTADO: ${pass} PASS / ${fail} FAIL`);
console.log("=".repeat(74));
process.exit(fail === 0 ? 0 : 1);
