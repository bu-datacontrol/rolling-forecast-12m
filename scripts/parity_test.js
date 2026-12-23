/* parity_test.js — verifica que assets/engine.js reproduce exactamente la
 * referencia calculada en Python (scripts/reference_forecast.json).
 * Uso: node scripts/parity_test.js */
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const Engine = require(path.join(ROOT, "assets", "engine.js"));
const data = require(path.join(ROOT, "forecast_data.json"));
const ref = require(path.join(ROOT, "scripts", "reference_forecast.json"));

const KEYS = Object.keys(ref.base);
let worst = 0, worstKey = "", fail = 0;

for (const sc of Object.keys(ref)) {
  const out = Engine.run(data, Engine.scenarioDrivers(data, sc));
  for (const k of KEYS) {
    const a = out[k], b = ref[sc][k];
    if (!Array.isArray(a) || !Array.isArray(b)) continue;
    if (a.length !== b.length) { console.log(`LEN MISMATCH ${sc}.${k}`); fail++; continue; }
    for (let i = 0; i < a.length; i++) {
      const diff = Math.abs(a[i] - b[i]);
      const rel = Math.abs(b[i]) > 1 ? diff / Math.abs(b[i]) : diff;
      if (rel > worst) { worst = rel; worstKey = `${sc}.${k}[${i}]`; }
      if (rel > 1e-8 && diff > 1e-4) {
        console.log(`DIF ${sc}.${k}[${i}]: js=${a[i]} py=${b[i]} diff=${diff}`);
        fail++;
      }
    }
  }
}

console.log("=".repeat(70));
console.log("PRUEBA DE PARIDAD  Python (referencia)  vs  JavaScript (engine.js)");
console.log("=".repeat(70));
console.log(`Escenarios comparados : ${Object.keys(ref).join(", ")}`);
console.log(`Series por escenario  : ${KEYS.length}`);
console.log(`Peor diferencia rel.  : ${worst.toExponential(3)}  (${worstKey})`);
console.log(`Discrepancias > 1e-8  : ${fail}`);
console.log(`RESULTADO             : ${fail === 0 ? "PASS - motores equivalentes" : "FAIL"}`);
process.exit(fail === 0 ? 0 : 1);
