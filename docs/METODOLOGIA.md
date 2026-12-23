# Metodología y documentación técnica

> Documento técnico del modelo. La presentación del proyecto está en el [README](../README.md).

Aplicación HTML que proyecta 12 meses (Ene-2027 → Dic-2027) de los tres estados
financieros a partir de 50 meses de historia sintética (Nov-2022 → Dic-2026). La
fuente original (`EEFF_Reales.xlsx` y cierres mensuales) no se incluye en el
repositorio: el dataset procesado está en `forecast_data.json`.

El producto principal es **`index.html`**. Se abre con doble clic: no requiere
servidor, ni conexión a internet, ni Python para usar los sliders.

---

## 1. Cómo usarla

1. Abra `index.html` en Chrome, Edge o Firefox (doble clic).
2. Mueva los supuestos del panel izquierdo. Cada cambio recalcula de inmediato
   los KPI, los seis gráficos y las tablas del escenario activo.
3. Las tablas muestran **solo los 12 meses proyectados** del escenario activo.
   Arriba a la derecha puede cambiar la vista a **Dic-26 + 12** (último cierre real
   más la proyección) o **50m + 12m** (toda la historia). Los gráficos conservan
   siempre los 50 meses de historia para dar contexto.
4. Cambie de escenario con los botones **Base / Optimista / Pesimista** de la barra
   superior. Cada escenario guarda sus propios supuestos.
5. Use **Restablecer** para volver a los supuestos estadísticos del escenario activo.

> **Estacionalidad:** los 12 factores siempre suman 12 (media = 1). Si ajusta un
> mes, la aplicación reescala los otros 11 proporcionalmente para mantener la suma
> exacta; el indicador `Σ 12.000` junto al título lo confirma. Al importar un JSON
> con una estacionalidad descuadrada, se normaliza automáticamente.

> **Sliders sin efecto visible:** cuando el escenario no tiene déficit de caja, los
> supuestos de liquidez (caja mínima, financiamiento automático y tasa del revolver)
> no alteran los estados. La app lo indica con una nota bajo el control en vez de
> dejarlo a interpretación. Los días de remuneraciones e impuestos mueven el balance
> y la caja, no la utilidad; también se advierte.

> La aplicación funciona desde `file://`. Por eso los datos están embebidos en
> `assets/data.js` (un `fetch()` a un JSON local está bloqueado por el navegador
> cuando se abre un archivo, no un sitio web). `forecast_data.json` es el dataset
> canónico que genera el pipeline y alimenta a `data.js`.

### Persistencia

- **Guardar JSON / Cargar**: descarga y luego reimporta los supuestos de los tres
  escenarios. Es el mecanismo confiable y portable.
- La app también intenta guardar el estado en `localStorage`; si el navegador lo
  bloquea para archivos locales, la aplicación sigue funcionando y el JSON sigue
  disponible.

### Exportaciones

- **Exportar Excel**: genera un `.xls` (SpreadsheetML 2003, sin librerías externas)
  con 5 hojas: Resumen, EERR, Balance, Flujo y Supuestos. Las tres hojas de estados
  llevan **12 columnas**, solo los meses proyectados (Ene-2027 a Dic-2027); no
  incluyen ningún mes histórico ni el cierre real.
- **Descargar PDF**: genera un informe A4 **vertical** con 5 páginas (resumen
  ejecutivo con los dos gráficos principales a ancho completo, EERR, Balance,
  Flujo y supuestos). Los 12 meses se ajustan exactamente al ancho de la hoja, con
  cifras en millones de CLP. El resumen no incluye la tabla de validación contable:
  basta la línea de identidades verificadas, porque el detalle numérico solo
  agregaba ruido. El PDF se escribe con un generador propio (`assets/pdf.js`), sin
  bibliotecas externas y sin pasar por el diálogo de impresión del navegador.

---

## 2. Archivos

```
index.html                      Aplicación (entregable principal)
forecast_data.json              Dataset canónico: historia, anclas, drivers, diagnóstico
assets/
  data.js                       El mismo dataset embebido (generado — no editar)
  engine.js                     Motor financiero (navegador + Node, sin dependencias)
  app.js                        Interfaz: sliders, gráficos, tablas y exportación
  pdf.js                        Generador de PDF A4 vertical (sin dependencias)
  styles.css                    Tema ejecutivo + estilos de impresión
vendor/
  chart.umd.min.js              Chart.js 4.4.1 local (offline)
scripts/
  prepare_data.py               Pipeline estadístico y generación de datos
  validate_model.py             Referencia independiente en Python + validaciones
  parity_test.js                Paridad Python ↔ JavaScript
  test_engine.js                Pruebas funcionales, de propagación y fuzz
  devserver.py                  Servidor local de pruebas (envía no-store)
  reference_forecast.json       Salida de validate_model.py (generada)
docs/METODOLOGIA.md             Este documento
```

> `EEFF_Reales.xlsx` (fuente) no se publica; `prepare_data.py` lo requiere solo para
> regenerar el dataset. El resto de los scripts trabaja sobre `forecast_data.json`.

### Regenerar los datos (opcional)

Solo si cambia el Excel o desea reproducir la estimación:

```bash
pip install openpyxl
python scripts/prepare_data.py        # escribe forecast_data.json y assets/data.js
python scripts/validate_model.py      # referencia Python + validaciones contables
node   scripts/parity_test.js         # exige 0 diferencias entre Python y JS
node   scripts/test_engine.js         # 61 pruebas funcionales
```

`prepare_data.py` imprime los drivers estimados y los diagnósticos. El resultado es
determinista salvo la fecha de generación.

---

## 3. Arquitectura del modelo

Un único motor (`assets/engine.js`) contiene todas las reglas contables y se usa
tanto en el navegador como en Node. `scripts/validate_model.py` reimplementa el
modelo de forma independiente en Python y `scripts/parity_test.js` compara ambas
salidas serie por serie (71 series × 3 escenarios) con tolerancia 1e-8.

### 3.1 Ingresos

- Serie desestacionalizada: se divide cada mes por su factor estacional.
- Crecimiento: tasa compuesta anual estimada por **OLS sobre 24 meses** de la serie
  desestacionalizada, expresada como pendiente / nivel medio × 12. Valor inicial:
  **4,3492% anual** (equivalente 0,355% mensual).
- Estacionalidad: 12 factores calculados como el ratio del mes contra su media
  móvil centrada de 12 meses, normalizados a media 1.
- Nivel: se calibra con el cierre real de Dic-2026, de modo que el primer mes
  proyectado continúa sin saltos desde el dato observado.
- Ajuste de precio/volumen: un multiplicador de nivel sobre toda la curva. El
  archivo **no permite separar precio de volumen**; se documenta como aproximación.

> Consecuencia: el KPI “crecimiento” compara los 12 meses proyectados contra los
> 12 meses reales (+6,62% en Base), mientras que el driver de crecimiento es
> +4,35%. La diferencia es **efecto base**: el nivel desestacionalizado de Dic-2026
> está por encima del promedio de los últimos 12 meses. Ambos indicadores se
> muestran por separado para no confundir unidades.

### 3.2 Costos y gastos

| Concepto | Tratamiento | Valor inicial |
|---|---|---|
| Costo de ventas | % de ingresos (define el margen bruto) | 56,975% |
| Remuneraciones | 100% fijo mensual (promedio 12m), con crecimiento propio | 31.091.863 |
| Crecimiento anual de remuneraciones | promedio 12m vs 12m anteriores | +5,3333% |
| Gastos comerciales | 100% variable (% de ingresos) | 4,2098% |
| Gastos de administración | 100% fijo mensual (promedio 12m), con crecimiento propio | 16.603.726 |
| Crecimiento anual de administración | promedio 12m vs 12m anteriores | +2,3928% |

La clasificación fijo/variable es **económica**: sueldos y administración no varían
con el volumen; las comisiones comerciales sí. Remuneraciones y administración
tienen **dos tasas de crecimiento independientes**, estimadas comparando el promedio
de los últimos 12 meses contra el de los 12 anteriores. El gasto comercial se calcula únicamente como porcentaje de
ingresos y **no recibe un crecimiento fijo**. La regresión OLS de cada gasto contra
ingresos se calculó pero **no se usó** porque arrojaba interceptos negativos
(ver `stats.fixedSplitRegression` en el JSON): el resultado era un artefacto de
tendencia, no economía.

> **Cambio de método (v1.2).** La primera versión anclaba el nivel en el último
> cierre (Dic-2026) y medía el crecimiento punto a punto (Dic-2026 vs Dic-2025). Como
> ambos gastos tuvieron un máximo en mayo-2026, las tasas quedaban **negativas**
> (−2,5% y −2,2%): el modelo proyectaba costos fijos a la baja mientras las ventas
> crecían 6,6%, y el margen EBITDA saltaba de 22,2% (real 12m) a 24,2%. Con el
> promedio de 12 meses, el margen proyectado queda en 22,9%, coherente con un
> apalancamiento operativo moderado.
>
> **Limitación conocida:** las remuneraciones siguen la estacionalidad de las ventas
> (la regresión contra ingresos tiene R² 0,87), así que tratarlas como 100% fijas es
> una simplificación. Separar un componente variable es una mejora pendiente.

No hay doble conteo: cada línea es `fijo + variable% × ingresos`. Los controles de
remuneraciones y administración tienen su componente variable en 0, y el comercial
tiene su componente fijo en 0.

### 3.3 Depreciación y amortización

- PPE: `depreciación = PPE bruto / vida útil`, con vida útil calibrada en
  **62,58 meses** para reproducir los 17,0M/mes históricos. Así el CAPEX aumenta la
  depreciación futura de forma coherente.
- Intangibles: **750.000/mes**, con tope en cero (los 7,25M netos se agotan al cierre del mes 10).
- Método alternativo: monto constante mensual (17.750.000).

### 3.4 Capital de trabajo

| Cuenta | Driver | Valor inicial |
|---|---|---|
| Cuentas por cobrar | DSO/30 × ventas | 35,54 días |
| Inventarios | DIO/30 × costo de ventas | 40,31 días |
| Cuentas por pagar | DPO/30 × costo de ventas | 31,58 días |
| Remuneraciones por pagar | días de remuneración | 16,70 días |
| Impuestos por pagar | días de impuesto devengado | 9,60 días |
| Otros activos corrientes | variación mensual en CLP | +208.333 |

Aproximaciones documentadas: se asume que **el 100% de las ventas es a crédito**
(no hay apertura de ventas de contado) y que **compras ≈ costo de ventas** (no hay
detalle de compras). Cada cuenta usa su denominador económico, no un denominador
único.

> **Efecto de cierre Dic-2026 en las cuentas por pagar.** El saldo cayó de 171,0M a
> 102,6M (−40,0%) y el EFE registra el pago, por lo que el dato es consistente. Ese
> cierre equivale a **18,3 días** de costo, frente a los **31,6 días** de la media
> 12m que usa el driver: el primer mes proyectado reconstruye el saldo hacia ~179M,
> con un efecto único de **≈ +77M** (variación de cuentas por pagar) en el flujo de
> caja de Ene-2027. Re-centrar el driver en el último cierre (DPO ≈ 18 días)
> eliminaría ese salto; se mantuvo la media 12m porque el cierre de diciembre se
> considera atípico.

### 3.5 Inversión, deuda y resultado financiero

- CAPEX: **4,0006%** de ingresos (promedio 12m). Aumenta PPE bruto.
- Amortización de deuda: **4.500.000/mes** (promedio 12m del balance).
- Tasa de interés: **7,7587%** anual sobre saldo inicial.
- Ingreso financiero: **2,3345%** anual sobre la caja inicial (evita circularidad).
- Otros resultados no operacionales: **−482.787/mes**.
- Reparto corriente/no corriente de la deuda: 35,33% / 64,67% (criterio de
  presentación; el total es lo que genera intereses).

### 3.6 Impuestos, dividendos y liquidez

- Impuesto: 25% sobre utilidad antes de impuestos positiva (sin beneficio en pérdidas).
- Dividendos: 0% de la utilidad neta (política editable).
- Caja mínima: 100.000.000 (política, no estimación histórica).
- Financiamiento del déficit: si la caja proyectada cae bajo el mínimo, se gira un
  **revolver** a 9% anual; cuando vuelve el superávit, se repaga. Si se desactiva la
  regla, la app muestra el déficit y una alerta de liquidez en vez de forzar el cuadre.

---

## 4. Integridad contable

Se verifica en cada mes y cada escenario:

| Identidad | Tipo de control |
|---|---|
| Activos = Pasivos + Patrimonio | **Control independiente.** Cada cuenta se mueve por su propio driver y no existe cuenta de cuadre: un error en cualquier regla descuadra el balance |
| Caja final del flujo = Caja del balance | Por construcción: la caja del balance es la misma variable que sale del flujo |
| Resultados acumulados | Por construcción: `RE(t) = RE(t−1) + UN(t) − Dividendos(t)` |
| NOPAT = EBIT × (1 − t) | Por construcción |

Los tres últimos son controles de consistencia interna: valen cero por diseño y no
prueban por sí solos que el modelo sea correcto. La prueba real es el cuadre del
balance, más la **reimplementación independiente en Python** (`validate_model.py`)
comparada serie por serie con el motor JavaScript (`parity_test.js`).

El flujo operativo se arma desde NOPAT, agrega D&A, ajusta capital de trabajo y
presenta el **puente NOPAT → utilidad neta** por separado. Luego se separan flujo
de inversión, flujo de financiamiento y variación neta de caja.

Resultado: la diferencia máxima de balance en los tres escenarios es **≈1,9e-6 CLP**
(error de coma flotante) y en 300 configuraciones aleatorias no supera 2,4e-6.

---

## 5. Escenarios

Los tres comparten exactamente las mismas reglas contables y se diferencian solo en
sus supuestos:

| Escenario | Supuesto distintivo |
|---|---|
| Base | Parámetros estimados de la historia |
| Optimista | Nivel de ventas +15%, costos fijos iguales (apalancamiento operativo) |
| Pesimista | Nivel de ventas −15%, costos fijos iguales |

Editar un escenario no altera los otros dos. El panel de **Escenarios** compara
ingresos, margen bruto, EBITDA, EBIT, utilidad neta, capital de trabajo, flujo de caja,
caja final, deuda y revolver.

### Sensibilidad

La pestaña **Sensibilidad** mueve un supuesto a la vez y ordena por impacto en la
utilidad neta de 12 meses. Con los valores iniciales, los tres supuestos dominantes son:

1. Costo de ventas (+2 pp → −55,5M de utilidad neta)
2. Ajuste de nivel de ventas (+5 pp → +53,0M)
3. Vida útil del PPE (−12 meses → −38,5M)

---

## 6. Hallazgos de calidad de los datos

Al procesar `EEFF_Reales.xlsx` se detectaron estas observaciones. Quedan
documentadas aquí; la app **no replica las inconsistencias**: parte del saldo de caja
del Balance y corrige la causa.

1. **La hoja `Validaciones` está precargada con ceros.** Afirma que
   “Caja final EFE − Caja Balance = 0” en los 50 meses, pero la brecha real máxima
   es **−21.841.022 CLP** (Oct-2026) y crecía ~0,75M por mes. Los cierres mensuales
   posteriores (Nov y Dic-2026) sí reconcilian.
2. **El flujo omite la amortización de intangibles.** El EERR registra 17.750.000 de
   D&A; el EFE adiciona 17.040.000 en Dic-2026. Faltan 710.000/mes, justo la causa de
   la brecha.
3. **La amortización de deuda del EFE no siempre coincide con la caída del balance
   de deuda.** En Dic-2026 ambos son 5,0M (reconcilia), pero el promedio 12m es 4,5M
   y en meses previos el EFE reportaba 4,0M.
4. **Los resultados acumulados sí son consistentes**: su variación mensual iguala la
   utilidad neta (sin dividendos).
5. **Salto de cuentas por pagar en Dic-2026** (−40,0%, de 171,0M a 102,6M). Está
   registrado en el EFE y explicado en 3.4; el primer mes proyectado revierte hacia
   la media 12m (≈ +77M de caja), efecto documentado y alertado en la app.

Estas diferencias se ven en la fila “Control: caja CF − caja balance” de la tabla de
flujo: negativa y creciente en la historia, exactamente **0** en los 12 meses
proyectados.

---

## 7. Pruebas de aceptación ejecutadas

| # | Prueba | Resultado |
|---|---|---|
| 1 | La aplicación abre y funciona | 0 errores de consola; 6 KPI, 6 gráficos, 13 columnas por defecto, 64 controles |
| 2 | Los sliders modifican resultados | Verificado en todos los grupos (ingresos, costos, capital de trabajo, inversión, caja) |
| 3 | Crecimiento de ventas se propaga | Ingresos +139M, EBITDA +54M, UN +40M, CxC, inventarios, CAPEX y caja se mueven en la dirección esperada |
| 4 | DSO / DIO / DPO | DSO +34 días → caja −322M; DIO +54 días → caja −292M; DPO +37 días → caja +201M |
| 5 | CAPEX | +6 pp → PPE bruto mayor, flujo de inversión menor, caja −217M, D&A futura mayor |
| 6 | Escenarios independientes | Editar Optimista no altera Base ni Pesimista; los valores persisten al volver |
| 7 | Conciliaciones | El balance cuadra en 12/12 meses y 3/3 escenarios |
| 8 | Restablecer | Devuelve exactamente los KPI originales (comparación estricta de los 6 valores) |
| 9 | Guardar / cargar | JSON de 3,5 KB descargado y reimportado; restaura los 6 KPI idénticos y el toast confirma |
| 10 | Actualización sin recargar | KPI, gráficos y tablas se actualizan en el mismo documento |
| 11 | Sliders sobre la tabla proyectada | 23 de 26 supuestos mueven los EEFF visibles; los 3 de liquidez muestran “sin efecto” porque no hay déficit |
| 12 | Estacionalidad | Editar un mes reescala los otros 11; la suma de lo mostrado es exactamente 12,000 (incluye normalizar, histórico e importación JSON) |
| 13 | Excel sin historia | Hojas EERR/Balance/Flujo con 12 columnas (Ene-2027 a Dic-2027), sin meses históricos |
| 14 | PDF vertical | 5 páginas A4 vertical (595×842 pt); los 12 meses caben en el ancho, sin recortes ni texto truncado |

Además, en Node: **61/61 pruebas PASS**, **paridad Python↔JS con 0 diferencias**,
**balance cuadra en 300 configuraciones aleatorias** y la regla de financiamiento
gira y repaga el revolver correctamente.

---

## 8. Limitaciones

- Datos **sintéticos de práctica** (así lo declara la hoja LEEME del libro original).
- Un solo segmento de negocio: el archivo no permite abrir líneas ni separar precio
  de volumen.
- Modelo mensual en CLP nominal: no incorpora inflación, indexación ni estacionalidad
  intra-mes.
- Ventas 100% a crédito y compras ≈ costo de ventas (aproximaciones documentadas).
- Remuneraciones tratadas como 100% fijas aunque siguen la estacionalidad de las ventas.
- Sin arrendamientos (NIIF 16), sin impuestos diferidos ni pérdidas tributarias.
- La política de caja mínima y la tasa del revolver son **políticas**, no estimaciones
  históricas; están marcadas como tales en la interfaz.
- La amortización de intangibles termina cuando el activo llega a cero: la D&A cae
  250k en el mes 10 y 500k adicionales desde el mes 11 (750k en total).

---

## 9. Solución de problemas

| Síntoma | Causa / solución |
|---|---|
| No aparecen los gráficos | Falta `vendor/chart.umd.min.js`. Las tablas y KPI siguen funcionando |
| “No se pudo iniciar la aplicación” | Faltan `assets/data.js` o `assets/engine.js`; regenere con `prepare_data.py` |
| No recuerda los cambios al reabrir | `localStorage` bloqueado para archivos locales: use Guardar/Cargar JSON |
| Excel advierte sobre el formato | El archivo es SpreadsheetML 2003 con extensión `.xls`; Excel lo abre nativamente |
| El factor del último mes no cambia ese mes | El nivel se calibra con el cierre real de diciembre: ajustar ese factor redistribuye los demás meses (documentado en el panel) |

---

*Motor v1.2.0 · Chart.js 4.4.1 (local) · sin dependencias de red.*
