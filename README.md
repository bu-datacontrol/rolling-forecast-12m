# Rolling Forecast 12M: simulador financiero de tres estados integrados

**[▶ Ver la aplicación en vivo](https://bu-datacontrol.github.io/rolling-forecast-12m/)** · funciona en el navegador, sin instalar nada

Herramienta de planificación financiera para **control de gestión**. A partir de 50 meses de estados financieros, proyecta 12 meses del **Estado de Resultados, el Balance y el Flujo de Caja de forma integrada**, con tres escenarios, 26 supuestos editables y un análisis de sensibilidad que indica qué supuestos conviene revisar primero.

> Datos sintéticos de práctica. Los resultados ilustran el modelo; no describen a una empresa real.

![Dashboard](docs/img/01_dashboard.png)

## Qué resuelve

Un presupuesto en Excel suele proyectar el Estado de Resultados y deja el balance y la caja como una consecuencia aproximada. Este modelo hace lo contrario: **cada supuesto mueve las tres cuentas a la vez**. Si sube el plazo de cobro, aumentan las cuentas por cobrar, baja la caja y, si la caja cae bajo el mínimo, el modelo gira una línea de crédito (revolver) y cobra sus intereses. El balance cuadra en todos los meses, sin cuentas de ajuste.

**Escenario base, enero a diciembre de 2027:**

| Indicador | Resultado |
|---|---|
| Ingresos 12m | 3.669 MM CLP (+6,6% vs últimos 12 meses reales) |
| EBITDA 12m | 838 MM · margen 22,9% (real 12m: 22,2%) |
| Utilidad neta 12m | 485 MM · margen 13,2% |
| Flujo de caja libre | 593 MM |
| Mínimo de caja del año | sobre la política de caja mínima: no requiere financiamiento |

## Cómo funciona

| Bloque | Lógica |
|---|---|
| **Ingresos** | Serie desestacionalizada + crecimiento estimado por regresión (24 meses) + 12 factores estacionales que suman 12 |
| **Costos** | Costo de ventas como % de ingresos; remuneraciones y administración como costos fijos con crecimiento propio; gasto comercial variable |
| **Capital de trabajo** | Cuentas por cobrar, inventarios y proveedores por días (DSO, DIO, DPO), cada uno con su denominador económico |
| **Inversión** | Capex como % de ventas; la depreciación depende de la vida útil, así que el capex aumenta la depreciación futura |
| **Financiamiento** | Amortización de deuda, intereses sobre saldos iniciales (sin circularidad) y revolver automático si la caja cae bajo el mínimo |
| **Escenarios** | Base, optimista (+15% nivel de ventas) y pesimista (−15%), con los mismos costos fijos: muestra el apalancamiento operativo |

![Flujo de caja proyectado](docs/img/02_flujo_caja.png)

## Sensibilidad: qué supuestos dominan el resultado

Cada supuesto se mueve por separado y se mide su efecto en la utilidad neta de 12 meses. El costo de ventas y el nivel de ventas explican la mayor parte del riesgo; la vida útil de los activos pesa más que la tasa de crecimiento. Esto indica dónde debe concentrarse la revisión gerencial.

![Sensibilidad](docs/img/04_sensibilidad.png)

## Validación

- **Balance cuadrado** (Activos = Pasivos + Patrimonio) en los 12 meses de los 3 escenarios, con una diferencia máxima de 0,000002 CLP (redondeo de punto flotante).
- **Doble implementación:** el motor JavaScript que usa la aplicación se reimplementó de forma independiente en Python, y una prueba compara las dos salidas serie por serie (71 series × 3 escenarios): 0 diferencias.
- **61 pruebas automáticas:** propagación de cada supuesto, independencia de escenarios y cuadre del balance en 300 configuraciones aleatorias.

## Decisiones de criterio

**Costos fijos (cambio de método, v1.2).** La primera versión estimaba el crecimiento de remuneraciones y gastos de administración comparando diciembre contra diciembre. Como ambos gastos tuvieron un máximo a mitad de año, las tasas salían negativas: el modelo proyectaba **costos fijos a la baja mientras las ventas crecían**, y el margen EBITDA saltaba de 22,2% a 24,2% sin justificación económica. Se cambió a promedio de 12 meses contra los 12 anteriores, y el margen proyectado quedó en 22,9%.

**Calidad de los datos de origen.** Al procesar la fuente se detectaron inconsistencias que el modelo no replica:
- La hoja de validaciones de la fuente mostraba "0" en el cuadre de caja, pero la brecha real llegaba a −21,8 MM. La causa era que el flujo omitía la amortización de intangibles.
- La caída de 40% de proveedores en el último cierre se trató como atípica: la proyección vuelve a la media de 12 meses, y el efecto en la caja de enero queda alertado en la aplicación.

El detalle técnico completo está en **[docs/METODOLOGIA.md](docs/METODOLOGIA.md)**.

## Limitaciones

- Un solo segmento de negocio: no separa precio de volumen ni líneas de producto.
- Remuneraciones tratadas como 100% fijas, aunque siguen la estacionalidad de las ventas.
- Ventas 100% a crédito y compras ≈ costo de ventas (la fuente no tiene ese detalle).
- CLP nominal, sin NIIF 16, impuestos diferidos ni pérdidas tributarias.
- Los escenarios son supuestos de planificación (±15%), no intervalos de probabilidad.

## Estructura

```
index.html              Aplicación
assets/engine.js        Motor financiero (navegador y Node, sin dependencias)
assets/app.js           Interfaz: supuestos, gráficos, tablas, exportación
assets/pdf.js           Informe PDF A4 propio, sin librerías externas
assets/data.js          Dataset embebido (generado)
forecast_data.json      Dataset procesado: historia, anclas, drivers, diagnóstico
scripts/                Pipeline Python, referencia independiente y pruebas
vendor/                 Chart.js local (funciona sin internet)
docs/METODOLOGIA.md     Documentación técnica del modelo
```

## Ejecutar las pruebas

```bash
python scripts/validate_model.py    # referencia independiente en Python
node   scripts/parity_test.js       # Python vs JavaScript: 0 diferencias
node   scripts/test_engine.js       # 61 pruebas funcionales
```

`scripts/prepare_data.py` regenera el dataset desde la fuente original, que no se publica.

---

*Desarrollado con asistencia de IA. Las decisiones metodológicas, la validación y la revisión de los resultados son propias.*

**Stack:** JavaScript · Chart.js · Python · Node.js · Modelación financiera
