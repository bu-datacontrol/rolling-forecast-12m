# -*- coding: utf-8 -*-
"""
prepare_data.py
---------------
Procesa EEFF_Reales.xlsx y los cierres de EEFF Mensuales/, estima los parametros
iniciales de los drivers con metodos estadisticos y genera:
    - forecast_data.json   (dataset canonico)
    - assets/data.js       (mismo dataset embebido, para abrir index.html sin servidor)

Uso:  python scripts/prepare_data.py
"""
import json
import os
import sys
from datetime import datetime, timezone
from math import sqrt
from statistics import mean

try:
    import openpyxl
except ImportError:
    sys.exit("Falta openpyxl. Instalar con:  pip install openpyxl")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "EEFF_Reales.xlsx")
OUT_JSON = os.path.join(ROOT, "forecast_data.json")
OUT_JS = os.path.join(ROOT, "assets", "data.js")

MESES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MESES_ES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
MONTHLY_DIR = os.path.join(ROOT, "EEFF Mensuales")

# Los cierres mensuales pueden venir rotulados en espanol o en ingles
# ('Dic-26', 'Dec-26', 'DIC-2026'). El mes se normaliza a la etiqueta
# canonica 'Mmm-AAAA' que usa el historico; el rotulo no cambia la contabilidad.
MES_ALIAS = {
    "jan": 0, "ene": 0, "feb": 1, "mar": 2, "apr": 3, "abr": 3,
    "may": 4, "jun": 5, "jul": 6, "aug": 7, "ago": 7, "sep": 8,
    "oct": 9, "nov": 10, "dec": 11, "dic": 11,
}

# orden de filas de cada estado (debe coincidir con EEFF_Reales.xlsx y los cierres mensuales)
E_ROWS = ["revenue", "cogs", "grossMargin", "rem", "gc", "ga", "ebitda", "da", "ebit",
          "finIncome", "finExpense", "other", "pretax", "tax", "netIncome"]
B_ROWS = ["cash", "ar", "inventory", "otherCA", "totalCA", "ppeNet", "ppeGross", "ppeAcc",
          "intangNet", "intangGross", "intangAcc", "totalNCA", "totalAssets", "ap",
          "payrollPayable", "taxPayable", "debtCurrent", "totalCL", "debtNonCurrent",
          "totalNCL", "totalLiab", "capital", "retained", "equity", "totalLE"]
F_ROWS = ["nopat", "daAddBack", "dAR", "dInv", "dAP", "otherAdj", "cfoNopat", "bridge", "cfo",
          "capex", "cfi", "debtAmort", "dividends", "newDebt", "cff", "netCashChange",
          "cashStart", "cashEnd"]


def m_idx(label):
    return MESES.index(label.split("-")[0])


def month_key(label):
    """Clave ordinal del mes (ano * 12 + indice)."""
    m, y = str(label).split("-")
    return int(y) * 12 + MESES.index(m)


def month_label(key):
    """Etiqueta 'Mmm-AAAA' en espanol a partir de la clave ordinal."""
    y, m = divmod(key, 12)
    return f"{MESES_ES[m]}-{y}"


def parse_month_label(label, source=""):
    """Normaliza el rotulo del mes a 'Mmm-AAAA'.

    Acepta espanol o ingles y ano de 2 o 4 digitos ('Dic-26', 'Dec-2026',
    'DIC 2026'). Solo normaliza el rotulo: no altera ningun valor contable.
    """
    txt = str(label).strip().replace("/", "-").replace("_", "-").replace(" ", "-")
    parts = [p for p in txt.split("-") if p]
    if len(parts) != 2:
        sys.exit(f"{source}: mes no reconocido: {label!r}")
    mon, year = parts[0].strip().lower()[:3], parts[1].strip()
    if mon not in MES_ALIAS or not year.isdigit():
        sys.exit(f"{source}: mes no reconocido: {label!r}")
    y = int(year)
    if y < 100:
        y += 2000
    if not 1900 <= y <= 2200:
        sys.exit(f"{source}: ano fuera de rango: {label!r}")
    return f"{MESES[MES_ALIAS[mon]]}-{y}"


def _norm_label(v):
    return " ".join(str(v if v is not None else "").split()).lower()


def read_structure(wb):
    """Etiquetas de cuenta y filas de control de la estructura aprobada.

    Devuelve {hoja: (etiquetas_filas_mapeadas, etiquetas_pie_whitelist)}.
    """
    spec = (("EERR", len(E_ROWS)), ("Balance", len(B_ROWS)), ("Flujo_Caja", len(F_ROWS)))
    out = {}
    for sheet, n in spec:
        ws = wb[sheet]
        mapped = [ws.cell(row=2 + i, column=1).value for i in range(n)]
        footer = [_norm_label(ws.cell(row=r, column=1).value)
                  for r in range(2 + n, ws.max_row + 1)
                  if str(ws.cell(row=r, column=1).value or "").strip()]
        out[sheet] = (mapped, set(footer))
    return out


def check_structure(path, ws, sheet, ref):
    """Compara las cuentas del cierre mensual con el plan de cuentas aprobado.

    Si una cuenta aparece, desaparece, cambia de nombre o se agrega una fila
    desconocida, detiene el pipeline para que el usuario decida.
    """
    name = os.path.basename(path)
    mapped, footer_ok = ref[sheet]
    for i, exp in enumerate(mapped):
        row = 2 + i
        got = ws.cell(row=row, column=1).value
        if _norm_label(got) != _norm_label(exp):
            sys.exit(f"{name}: {sheet} fila {row} no coincide con la estructura aprobada.\n"
                     f"    esperado  : {exp!r}\n    encontrado: {got!r}\n"
                     "Detener y consultar al usuario antes de incorporar el periodo.")
    extra = []
    for row in range(2 + len(mapped), ws.max_row + 1):
        lab = ws.cell(row=row, column=1).value
        val = ws.cell(row=row, column=2).value
        if not str(lab or "").strip() and val in (None, ""):
            continue
        if _norm_label(lab) not in footer_ok:
            extra.append(f"fila {row}: {lab!r}={val!r}")
    if extra:
        sys.exit(f"{name}: {sheet} tiene cuentas fuera de la estructura aprobada "
                 f"({'; '.join(extra[:6])}). Detener y consultar al usuario antes de "
                 "incorporar el periodo.")


def read_monthly_file(path, ref=None):
    """Lee un cierre mensual (una columna por hoja) y devuelve (mes, series)."""
    wb = openpyxl.load_workbook(path, data_only=True)
    required = {"EERR", "Balance", "Flujo_Caja"}
    if not required.issubset(set(wb.sheetnames)):
        sys.exit(f"{os.path.basename(path)}: faltan hojas {sorted(required - set(wb.sheetnames))}")
    labels = {wb[s].cell(row=1, column=2).value for s in ("EERR", "Balance", "Flujo_Caja")}
    if len(labels) != 1:
        sys.exit(f"{os.path.basename(path)}: el mes no coincide entre hojas: {labels}")
    label = parse_month_label(next(iter(labels)), os.path.basename(path))
    for s in ("EERR", "Balance", "Flujo_Caja"):
        ws = wb[s]
        if ws.max_column > 2:
            extra = [ws.cell(row=1, column=c).value for c in range(3, ws.max_column + 1)]
            if any(v not in (None, "") for v in extra):
                sys.exit(f"{os.path.basename(path)}: {s} tiene mas de un mes por hoja")
        if ref is not None:
            check_structure(path, ws, s, ref)
    out = {}
    for name, ws, keys in (("eerr", wb["EERR"], E_ROWS),
                           ("balance", wb["Balance"], B_ROWS),
                           ("cashflow", wb["Flujo_Caja"], F_ROWS)):
        vals = []
        for i in range(len(keys)):
            cell = ws.cell(row=2 + i, column=2).value
            if cell is None:
                sys.exit(f"{os.path.basename(path)}: {name} fila {2 + i} vacia")
            try:
                vals.append(float(cell))
            except (TypeError, ValueError):
                sys.exit(f"{os.path.basename(path)}: {name} fila {2 + i} no numerica: {cell!r}")
        out[name] = vals
    return label, out


def ols(serie, t0=1):
    """Regresion lineal y = a + b*t. Devuelve (a, b, r2)."""
    t = list(range(t0, t0 + len(serie)))
    tm, ym = mean(t), mean(serie)
    b = sum((ti - tm) * (yi - ym) for ti, yi in zip(t, serie)) / sum((ti - tm) ** 2 for ti in t)
    a = ym - b * tm
    ssr = sum((yi - (a + b * ti)) ** 2 for ti, yi in zip(t, serie))
    sst = sum((yi - ym) ** 2 for yi in serie)
    return a, b, (1 - ssr / sst if sst else 0.0)


def ols_pair(x, y):
    """Regresion y = a + b*x. Devuelve (a, b, r2)."""
    xm, ym = mean(x), mean(y)
    b = sum((xi - xm) * (yi - ym) for xi, yi in zip(x, y)) / sum((xi - xm) ** 2 for xi in x)
    a = ym - b * xm
    ssr = sum((yi - (a + b * xi)) ** 2 for xi, yi in zip(x, y))
    sst = sum((yi - ym) ** 2 for yi in y)
    return a, b, (1 - ssr / sst if sst else 0.0)


def sales_backtest(rev, months, holdout=12):
    """Backtest fuera de muestra del modelo de ventas.

    Simula la corrida real: estima estacionalidad y OLS-24m solo con los
    datos disponibles hasta el corte, proyecta los siguientes `holdout`
    meses y compara contra el real. No usa informacion posterior al corte.
    """
    n = len(rev) - holdout
    if n < 30:
        return None

    # Estacionalidad con la misma regla del pipeline, pero solo con train.
    ratios = {m: [] for m in range(12)}
    for i in range(6, n - 5):
        ma12 = mean(rev[i - 6:i + 6])
        ratios[m_idx(months[i])].append(rev[i] / ma12)
    raw = {m: (mean(v) if v else 1.0) for m, v in ratios.items()}
    k = 12 / sum(raw.values())
    season_bt = [raw[m] * k for m in range(12)]

    ds = [rev[i] / season_bt[m_idx(months[i])] for i in range(n)]
    a, b, r2 = ols(ds[-24:])
    g_month = b / mean(ds[-24:])
    level = ds[-1]
    last_idx = m_idx(months[n - 1])

    points = []
    for h in range(1, holdout + 1):
        level *= (1 + g_month)
        pred = level * season_bt[(last_idx + h) % 12]
        act = rev[n + h - 1]
        points.append({
            "month": month_label(month_key(months[n + h - 1])),
            "actual": round(act, 2),
            "predicted": round(pred, 2),
            "errorPct": round((pred - act) / act * 100, 4),
        })

    actual = [p["actual"] for p in points]
    predicted = [p["predicted"] for p in points]
    errs = [p - a for p, a in zip(predicted, actual)]
    naive = [rev[n + h - 1 - 12] for h in range(1, holdout + 1)]
    last_value = [rev[n - 1]] * holdout

    return {
        "method": ("Estacionalidad por ratios contra media movil centrada de 12 meses, "
                   "normalizada a suma 12; tendencia OLS-24m sobre ventas desestacionalizadas; "
                   "nivel desde el ultimo cierre real."),
        "holdoutMonths": holdout,
        "trainMonths": n,
        "trainEnd": month_label(month_key(months[n - 1])),
        "testStart": points[0]["month"],
        "testEnd": points[-1]["month"],
        "mapePct": round(mean(abs(e / a) for e, a in zip(errs, actual)) * 100, 2),
        "mae": round(mean(abs(e) for e in errs), 2),
        "rmse": round(sqrt(mean(e * e for e in errs)), 2),
        "biasPct": round(mean(errs) / mean(actual) * 100, 2),
        "r2": round(r2, 4),
        "growthAnnualPct": round(((1 + g_month) ** 12 - 1) * 100, 2),
        "seasonalNaiveMapePct": round(
            mean(abs((p - a) / a) for p, a in zip(naive, actual)) * 100, 2),
        "lastValueNaiveMapePct": round(
            mean(abs((p - a) / a) for p, a in zip(last_value, actual)) * 100, 2),
        "points": points,
    }


def main():
    if not os.path.exists(SRC):
        sys.exit(f"No se encuentra {SRC}")

    wb = openpyxl.load_workbook(SRC, data_only=True)
    g = lambda ws, r: [ws.cell(row=r, column=c).value for c in range(2, ws.max_column + 1)]

    eerr, bal, fc, val = wb["EERR"], wb["Balance"], wb["Flujo_Caja"], wb["Validaciones"]
    months = [eerr.cell(row=1, column=c).value for c in range(2, eerr.max_column + 1)]

    # ------------------------------------------------------------------ EERR
    E = {
        "revenue": g(eerr, 2), "cogs": g(eerr, 3), "grossMargin": g(eerr, 4),
        "rem": g(eerr, 5), "gc": g(eerr, 6), "ga": g(eerr, 7), "ebitda": g(eerr, 8),
        "da": g(eerr, 9), "ebit": g(eerr, 10), "finIncome": g(eerr, 11),
        "finExpense": g(eerr, 12), "other": g(eerr, 13), "pretax": g(eerr, 14),
        "tax": g(eerr, 15), "netIncome": g(eerr, 16),
    }

    # --------------------------------------------------------------- BALANCE
    B = {
        "cash": g(bal, 2), "ar": g(bal, 3), "inventory": g(bal, 4), "otherCA": g(bal, 5),
        "totalCA": g(bal, 6), "ppeNet": g(bal, 7), "ppeGross": g(bal, 8), "ppeAcc": g(bal, 9),
        "intangNet": g(bal, 10), "intangGross": g(bal, 11), "intangAcc": g(bal, 12),
        "totalNCA": g(bal, 13), "totalAssets": g(bal, 14),
        "ap": g(bal, 15), "payrollPayable": g(bal, 16), "taxPayable": g(bal, 17),
        "debtCurrent": g(bal, 18), "totalCL": g(bal, 19),
        "debtNonCurrent": g(bal, 20), "totalNCL": g(bal, 21), "totalLiab": g(bal, 22),
        "capital": g(bal, 23), "retained": g(bal, 24), "equity": g(bal, 25),
        "totalLE": g(bal, 26),
    }

    # ------------------------------------------------------------ FLUJO CAJA
    F = {
        "nopat": g(fc, 2), "daAddBack": g(fc, 3), "dAR": g(fc, 4), "dInv": g(fc, 5),
        "dAP": g(fc, 6), "otherAdj": g(fc, 7), "cfoNopat": g(fc, 8),
        "bridge": g(fc, 9), "cfo": g(fc, 10), "capex": g(fc, 11), "cfi": g(fc, 12),
        "debtAmort": g(fc, 13), "dividends": g(fc, 14), "newDebt": g(fc, 15),
        "cff": g(fc, 16), "netCashChange": g(fc, 17), "cashStart": g(fc, 18), "cashEnd": g(fc, 19),
    }

    # ------------------------------------------------ CIERRES MENSUALES
    if os.path.isdir(MONTHLY_DIR):
        ref = read_structure(wb)
        files = [f for f in sorted(os.listdir(MONTHLY_DIR))
                 if not f.startswith("~$") and f.lower().endswith((".xlsx", ".xlsm"))]
        # Se procesan en orden cronologico, no por nombre de archivo.
        pending = []
        seen = {}
        for fn in files:
            label, data = read_monthly_file(os.path.join(MONTHLY_DIR, fn), ref)
            key = month_key(label)
            if key in seen:
                sys.exit(f"{fn}: {label} duplica el cierre {seen[key]}. Revisar como revision.")
            seen[key] = fn
            pending.append((key, fn, label, data))
        pending.sort(key=lambda x: x[0])
        for key, fn, label, data in pending:
            if key <= month_key(months[-1]):
                sys.exit(f"{fn}: {label} ya existe en el historico (ultimo: {months[-1]}). "
                         "Revisar como revision, no duplicar.")
            if key != month_key(months[-1]) + 1:
                sys.exit(f"{fn}: falta el mes entre {months[-1]} y {label}.")
            # Continuidad de caja: el cierre anterior es el punto de partida.
            prev_cash = B["cash"][-1]
            start = data["cashflow"][F_ROWS.index("cashStart")]
            end = data["cashflow"][F_ROWS.index("cashEnd")]
            bal_cash = data["balance"][B_ROWS.index("cash")]
            if abs(start - prev_cash) > 1:
                print(f"  AVISO caja inicial {label}: {start:,.2f} vs cierre previo {prev_cash:,.2f} "
                      f"(dif {start - prev_cash:,.2f})")
            if abs(end - bal_cash) > 1:
                print(f"  AVISO caja final {label}: EFE {end:,.2f} vs Balance {bal_cash:,.2f} "
                      f"(dif {end - bal_cash:,.2f})")
            months.append(label)
            for k, v in zip(E_ROWS, data["eerr"]):
                E[k].append(v)
            for k, v in zip(B_ROWS, data["balance"]):
                B[k].append(v)
            for k, v in zip(F_ROWS, data["cashflow"]):
                F[k].append(v)
            print(f"Mes incorporado : {label} ({fn})")

    N = len(months)
    months_es = [month_label(month_key(m)) for m in months]
    forecast_months = [month_label(month_key(months[-1]) + k) for k in range(1, 13)]

    # =========================================================== ESTIMACIONES
    rev, cogs = E["revenue"], E["cogs"]

    # --- estacionalidad: ratio vs media movil centrada 12m, normalizado media=1
    ratios = {m: [] for m in range(12)}
    for i in range(6, N - 5):
        ma12 = mean(rev[i - 6:i + 6])
        ratios[m_idx(months[i])].append(rev[i] / ma12)
    season_raw = {m: mean(v) for m, v in ratios.items()}
    k = 12 / sum(season_raw.values())
    season = [round(season_raw[m] * k, 6) for m in range(12)]

    # --- tendencia: OLS 24m sobre serie desestacionalizada
    rev_ds = [rev[i] / season[m_idx(months[i])] for i in range(N)]
    a24, b24, r2_24 = ols(rev_ds[-24:])
    g_month = b24 / mean(rev_ds[-24:])
    growth_annual = ((1 + g_month) ** 12 - 1) * 100

    # contraste: OLS 48m
    a48, b48, r2_48 = ols(rev_ds)

    # --- validacion fuera de muestra del modelo de ventas (holdout 12m)
    sales_validation = sales_backtest(rev, months, 12)

    # --- costo de ventas como % de ingresos (12m)
    cogs_pct = -sum(cogs[-12:]) / sum(rev[-12:]) * 100

    # --- descomposicion fijo / variable (criterio economico + diagnostico OLS)
    diag_fv = {}
    for name, serie in [("rem", E["rem"]), ("gc", E["gc"]), ("ga", E["ga"])]:
        aa, bb, r2 = ols_pair(rev, [-x for x in serie])
        diag_fv[name] = {"fixed": aa, "variablePct": bb * 100, "r2": r2}
    fixed_split = {
        # Nivel base = promedio de los últimos 12 meses (no el último cierre), para
        # no anclar la proyección en un mes puntual.
        "remFixed": mean([abs(x) for x in E["rem"][-12:]]), "remVarPct": 0.0,
        "gcFixed": 0.0, "gcVarPct": mean([-E["gc"][i] / rev[i] for i in range(N - 12, N)]) * 100,
        "gaFixed": mean([abs(x) for x in E["ga"][-12:]]), "gaVarPct": 0.0,
    }
    # Crecimiento independiente de remuneraciones y administración: promedio de
    # los últimos 12 meses contra el promedio de los 12 anteriores. La versión
    # anterior comparaba dos meses puntuales (Dic vs Dic) y quedaba negativa por
    # el efecto de un máximo intermedio, proyectando costos fijos a la baja
    # mientras las ventas crecían. El gasto comercial no usa esta tasa: se
    # calcula como % de ventas (gcVarPct), con componente fijo en 0.
    def avg12_growth(serie):
        a1 = mean([abs(x) for x in serie[-12:]])
        a0 = mean([abs(x) for x in serie[-24:-12]])
        return (a1 / a0 - 1) * 100
    rem_12m_growth = avg12_growth(E["rem"])
    ga_12m_growth = avg12_growth(E["ga"])
    rem_month_growth = ((1 + rem_12m_growth / 100) ** (1 / 12) - 1) * 100
    ga_month_growth = ((1 + ga_12m_growth / 100) ** (1 / 12) - 1) * 100

    # --- capital de trabajo (dias, convencion 30 dias)
    dso = mean([B["ar"][i] / rev[i] * 30 for i in range(N - 12, N)])
    dio = mean([B["inventory"][i] / -cogs[i] * 30 for i in range(N - 12, N)])
    dpo = mean([B["ap"][i] / -cogs[i] * 30 for i in range(N - 12, N)])
    payroll_days = B["payrollPayable"][-1] / -E["rem"][-1] * 30
    tax_days = B["taxPayable"][-1] / -E["tax"][-1] * 30

    # --- inversion / depreciacion
    capex_pct = mean([-F["capex"][i] / rev[i] for i in range(N - 12, N)]) * 100
    dep_ppe = 17_000_000.0                      # componente PPE de la D&A historica
    amort_int = 750_000.0                       # amortizacion de intangibles
    useful_life = B["ppeGross"][-1] / dep_ppe   # meses
    da_total = abs(E["da"][-1])

    # --- deuda y tasas
    debt = [B["debtCurrent"][i] + B["debtNonCurrent"][i] for i in range(N)]
    amort_debt = mean([debt[i - 1] - debt[i] for i in range(N - 12, N)])
    int_rate = mean([-E["finExpense"][i] / debt[i] * 12 for i in range(N - 12, N)]) * 100
    fin_inc_rate = mean([E["finIncome"][i] / B["cash"][i] * 12 for i in range(N - 12, N)]) * 100
    current_share = B["debtCurrent"][-1] / debt[-1]
    other_monthly = mean(E["other"][-12:])
    oca_growth = mean([B["otherCA"][i] - B["otherCA"][i - 1] for i in range(N - 12, N)])

    # --- diagnostico de calidad de datos
    cash_gaps = [B["cash"][i] - F["cashEnd"][i] for i in range(N)]
    gap_i = max(range(N), key=lambda i: abs(cash_gaps[i]))
    cash_gap_max = cash_gaps[gap_i]
    cash_gap = cash_gaps[-1]
    da_gap = abs(E["da"][-1]) - F["daAddBack"][-1]
    debt_move = debt[-2] - debt[-1]
    last_amort = -F["debtAmort"][-1]
    re_diffs = [(B["retained"][i] - B["retained"][i - 1]) - E["netIncome"][i] - F["dividends"][i]
                for i in range(1, N)]
    re_max = max(abs(x) for x in re_diffs) if re_diffs else 0.0
    bs_max = max(abs(B["totalAssets"][i] - B["totalLE"][i]) for i in range(N))

    # --- saltos de capital de trabajo: afectan el primer mes proyectado
    wc_alerts = []
    for label_wc, serie_wc, denom_wc, days_wc, key_wc in (
            ("Cuentas por pagar comerciales", B["ap"], -cogs[-1], dpo, "dpo"),
            ("Cuentas por cobrar comerciales", B["ar"], rev[-1], dso, "dso"),
            ("Inventarios", B["inventory"], -cogs[-1], dio, "dio")):
        prev_wc, cur_wc = serie_wc[-2], serie_wc[-1]
        if prev_wc and abs(cur_wc / prev_wc - 1) > 0.20:
            implied = days_wc / 30 * denom_wc
            wc_alerts.append({
                "id": "wc_jump_" + key_wc, "severity": "medium",
                "title": f"Salto de capital de trabajo en {months_es[-1]}",
                "detail": (f"{label_wc} pasó de {prev_wc:,.0f} a {cur_wc:,.0f} CLP "
                           f"({cur_wc / prev_wc - 1:+.1%}) entre {months_es[-2]} y {months_es[-1]}; el movimiento "
                           f"está registrado en el EFE. El cierre equivale a {cur_wc / denom_wc * 30:.1f} días, frente "
                           f"a {days_wc:.1f} días de la media 12m que usa el driver. Por eso el primer mes proyectado "
                           f"reconstruye el saldo hacia {implied:,.0f} CLP, con un efecto único de "
                           f"{implied - cur_wc:+,.0f} CLP en el flujo de caja. Es una consecuencia del método "
                           "aprobado (promedios 12m), no un ajuste a los datos reales; re-centrar el driver en el "
                           "último cierre requiere aprobación."),
            })

    data_quality = [
        {"id": "cash_gap", "severity": "medium",
         "title": "Brecha historica de caja entre el EFE y el Balance",
         "detail": (f"La serie historica del EFE no cuadra con el balance: la brecha maxima fue {cash_gap_max:,.0f} CLP "
                    f"en {months_es[gap_i]}. El cierre de {months_es[-1]} reconcilia (brecha {cash_gap:,.0f}). Causa: el EFE "
                    f"suma como no-caja solo {F['daAddBack'][-1]:,.0f} de depreciacion, omitiendo {da_gap:,.0f} de "
                    f"amortizacion de intangibles que si estan en el EERR.")},
        {"id": "da_addback", "severity": "high",
         "title": "Inconsistencia en la adicion de depreciacion",
         "detail": (f"El EERR registra D&A por {abs(E['da'][-1]):,.0f} en {months_es[-1]}; el EFE adiciona "
                    f"{F['daAddBack'][-1]:,.0f}. Diferencia sistematica de {da_gap:,.0f}/mes. El cierre reconcilia "
                    f"porque 'Otros ajustes operacionales' incorpora un compensador equivalente.")},
        {"id": "debt_move", "severity": "ok" if abs(debt_move - last_amort) <= 1 else "medium",
         "title": "Amortizacion de deuda vs balance",
         "detail": (f"En {months_es[-1]} el EFE reporta {last_amort:,.0f} de amortizacion y la deuda del balance cae "
                    f"{debt_move:,.0f}. Promedio 12m: {amort_debt:,.0f}.")},
        {"id": "validaciones", "severity": "high",
         "title": "La hoja Validaciones esta precargada con ceros",
         "detail": (f"Las cuatro comprobaciones del libro historico muestran 0 en los {N} meses, incluyendo 'Caja final "
                    f"EFE - Caja Balance', que en realidad llega a {cash_gap_max:,.0f}. No es una validacion viva; "
                    "esta aplicacion recalcula las identidades mes a mes.")},
        {"id": "re_ok", "severity": "ok" if re_max <= 1 else "high",
         "title": "Resultados acumulados consistentes" if re_max <= 1 else "Resultados acumulados inconsistentes",
         "detail": f"Diferencia maxima del roll-forward en {N} meses: {re_max:,.2f} CLP."},
        {"id": "val_bs", "severity": "ok" if bs_max <= 1 else "high",
         "title": "Balance historico cuadra" if bs_max <= 1 else "Balance historico no cuadra",
         "detail": f"Activos = Pasivos + Patrimonio en {N} meses (diferencia maxima {bs_max:,.2f})."},
    ]
    data_quality.extend(wc_alerts)

    # ------------------------------------------------------------- ANCHORS
    anchors = {
        "cash": B["cash"][-1], "ar": B["ar"][-1], "inventory": B["inventory"][-1],
        "otherCA": B["otherCA"][-1], "ppeGross": B["ppeGross"][-1], "ppeAcc": B["ppeAcc"][-1],
        "intangGross": B["intangGross"][-1], "intangAcc": B["intangAcc"][-1],
        "ap": B["ap"][-1], "payrollPayable": B["payrollPayable"][-1],
        "taxPayable": B["taxPayable"][-1],
        "debtCurrent": B["debtCurrent"][-1], "debtNonCurrent": B["debtNonCurrent"][-1],
        "termDebt": debt[-1], "revolver": 0.0,
        "capital": B["capital"][-1], "retained": B["retained"][-1],
        "revenue": rev[-1], "rem": E["rem"][-1], "ga": E["ga"][-1], "gc": E["gc"][-1],
        "taxExpense": -E["tax"][-1],
    }

    drivers = {
        "growthAnnual": round(growth_annual, 4),
        "levelAdj": 0.0,
        "season": season,
        "cogsPct": round(cogs_pct, 4),
        "remFixed": round(fixed_split["remFixed"], 2),
        "remVarPct": fixed_split["remVarPct"],
        "remGrowth": round(rem_12m_growth, 4),
        "gcFixed": fixed_split["gcFixed"],
        "gcVarPct": round(fixed_split["gcVarPct"], 4),
        "gaFixed": round(fixed_split["gaFixed"], 2),
        "gaVarPct": fixed_split["gaVarPct"],
        "gaGrowth": round(ga_12m_growth, 4),
        "capexPct": round(capex_pct, 4),
        "daMethod": "vida_util",
        "usefulLifeMonths": round(useful_life, 2),
        "daConstant": round(da_total, 2),
        "amortIntangibles": amort_int,
        "dso": round(dso, 4), "dio": round(dio, 4), "dpo": round(dpo, 4),
        "ocaGrowth": round(oca_growth, 2),
        "payrollDays": round(payroll_days, 4),
        "taxDays": round(tax_days, 4),
        "newDebt": 0.0, "amortDebt": round(amort_debt, 2),
        "interestRate": round(int_rate, 4),
        "finIncomeRate": round(fin_inc_rate, 4),
        "otherResults": round(other_monthly, 2),
        "taxRate": 25.0,
        "dividendPayout": 0.0,
        "minCash": 100_000_000.0,
        "autoFinancing": True,
        "revolverRate": 9.0,
        "currentShare": round(current_share, 6),
    }

    def scenario(base, level, label, note):
        d = dict(base)
        d["levelAdj"] = level
        return {"label": label, "note": note, "drivers": d}

    scenarios = {
        "base": scenario(drivers, 0.0, "Base",
                         "Parametros estimados por OLS-24m sobre ventas desestacionalizadas y promedios 12m."),
        "optimista": scenario(drivers, 15.0, "Optimista",
                              "Nivel de ventas +15% respecto del Base (mismos costos fijos: apalancamiento operativo)."),
        "pesimista": scenario(drivers, -15.0, "Pesimista",
                              "Nivel de ventas -15% respecto del Base (mismos costos fijos: apalancamiento operativo)."),
    }

    payload = {
        "meta": {
            "source": "EEFF_Reales.xlsx + EEFF Mensuales/",
            "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "currency": "CLP",
            "note": "Datos sinteticos de practica segun hoja LEEME del libro original.",
            "lastRealMonth": months_es[-1],
            "nHistory": N,
            "forecastMonths": forecast_months,
        },
        "history": {"months": months_es, "eerr": E, "balance": B, "cashflow": F},
        "anchors": anchors,
        "driversDefault": drivers,
        "scenarios": scenarios,
        "stats": {
            "seasonRaw": {str(m): round(season_raw[m], 6) for m in range(12)},
            "season": season,
            "ols24": {"a": a24, "b": b24, "r2": r2_24, "growthAnnualPct": growth_annual},
            "ols48": {"a": a48, "b": b48, "r2": r2_48},
            "cogsPct12": cogs_pct,
            "fixedSplit": fixed_split,
            "fixedSplitRegression": diag_fv,
            "costGrowth": {
                "rem12mPct": rem_12m_growth,
                "ga12mPct": ga_12m_growth,
                "remMonthlyPct": rem_month_growth,
                "gaMonthlyPct": ga_month_growth,
            },
            "wc": {"dso": dso, "dio": dio, "dpo": dpo,
                   "payrollDays": payroll_days, "taxDays": tax_days},
            "capexPct12": capex_pct,
            "usefulLifeMonths": useful_life,
            "depPPE": dep_ppe,
            "amortIntangibles": amort_int,
            "debt": {"balance": debt[-1], "amort12m": amort_debt,
                     "interestRatePct": int_rate, "currentShare": current_share},
            "finIncomeRatePct": fin_inc_rate,
            "otherMonthly": other_monthly,
            "ocaMonthly": oca_growth,
            "historicalCashGap": cash_gap_max,
            "historicalCashGapMonth": months_es[gap_i],
            "salesValidation": sales_validation,
        },
        "dataQuality": data_quality,
    }

    # --------------------------------------------------------------- escribir
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)

    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    js = ("/* Generado por scripts/prepare_data.py - NO editar a mano.\n"
          "   Se embebe el dataset para que index.html funcione desde file:// sin fetch(). */\n"
          "window.FORECAST_DATA = " + json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + ";\n")
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(js)

    # ------------------------------------------------------------- reporte
    print("=" * 78)
    print("PIPELINE COMPLETADO")
    print("=" * 78)
    print(f"Historico      : {N} meses ({months_es[0]} a {months_es[-1]})")
    print(f"Forecast       : 12 meses ({forecast_months[0]} a {forecast_months[-1]})")
    print(f"JSON           : {OUT_JSON}  ({os.path.getsize(OUT_JSON):,} bytes)")
    print(f"JS embebido    : {OUT_JS}  ({os.path.getsize(OUT_JS):,} bytes)")
    print("\n--- DRIVERS ESTIMADOS ---")
    for k_, v_ in drivers.items():
        if k_ == "season":
            print(f"  {'season':<22}: " + " ".join(f"{x:.3f}" for x in v_))
        elif isinstance(v_, float):
            print(f"  {k_:<22}: {v_:>18,.4f}")
        else:
            print(f"  {k_:<22}: {v_}")
    print("\n--- DIAGNOSTICOS ---")
    print(f"  R2 OLS-24m        : {r2_24:.4f}  (pendiente {b24:,.0f}/mes)")
    print(f"  Crecimiento anual : {growth_annual:.3f}%")
    print(f"  Crecimiento rem.  : {rem_12m_growth:.3f}% anual (independiente)")
    print(f"  Crecimiento adm.  : {ga_12m_growth:.3f}% anual (independiente)")
    if sales_validation:
        print(f"  MAPE holdout 12m  : {sales_validation['mapePct']:.2f}%  "
              f"(naive estacional {sales_validation['seasonalNaiveMapePct']:.2f}%)")
    print(f"  Vida util PPE     : {useful_life:.1f} meses")
    print(f"  Brecha caja hist. : {cash_gap:,.0f}")


if __name__ == "__main__":
    main()
