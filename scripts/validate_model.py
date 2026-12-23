# -*- coding: utf-8 -*-
"""
validate_model.py
-----------------
Reimplementacion independiente del motor (en Python) sobre forecast_data.json.
Su proposito es triple:
  1. Servir de referencia numerica para la prueba de paridad con assets/engine.js.
  2. Ejecutar las validaciones contables y de negocio exigidas.
  3. Emitir reference_forecast.json que consume scripts/parity_test.js.

Uso:  python scripts/validate_model.py
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "forecast_data.json")
REF = os.path.join(ROOT, "scripts", "reference_forecast.json")
N = 12


def run(data, d):
    A = data["anchors"]
    season = d["season"]

    g_month = (1 + max(-99, d["growthAnnual"]) / 100) ** (1 / 12) - 1
    # Compatibilidad con datasets/configuraciones previas de un solo driver.
    rem_growth = d.get("remGrowth", d.get("fixedCostGrowth", 0))
    ga_growth = d.get("gaGrowth", d.get("fixedCostGrowth", 0))
    rem_g_month = (1 + max(-99, rem_growth) / 100) ** (1 / 12) - 1
    ga_g_month = (1 + max(-99, ga_growth) / 100) ** (1 / 12) - 1
    tax_rate = d["taxRate"] / 100
    int_m = d["interestRate"] / 100 / 12
    rev_m = d["revolverRate"] / 100 / 12
    fin_m = d["finIncomeRate"] / 100 / 12

    cash = A["cash"]
    ar_p, inv_p, oca_p = A["ar"], A["inventory"], A["otherCA"]
    ap_p, pay_p, tax_p = A["ap"], A["payrollPayable"], A["taxPayable"]
    ppe_g, ppe_a = A["ppeGross"], A["ppeAcc"]
    int_g, int_a = A["intangGross"], A["intangAcc"]
    term, revol = A["termDebt"], A["revolver"]
    capital, retained = A["capital"], A["retained"]
    MONTHS = {"Ene": 0, "Feb": 1, "Mar": 2, "Abr": 3, "May": 4, "Jun": 5,
              "Jul": 6, "Ago": 7, "Sep": 8, "Oct": 9, "Nov": 10, "Dic": 11,
              "Jan": 0, "Apr": 3, "Aug": 7, "Dec": 11}
    last_idx = MONTHS.get(data["meta"]["lastRealMonth"].split("-")[0], 10)
    dsl = A["revenue"] / season[last_idx]

    o = {k: [] for k in [
        "revenue", "cogs", "grossMargin", "rem", "gc", "ga", "ebitda", "da", "ebit",
        "finIncome", "finExpense", "other", "pretax", "tax", "netIncome",
        "cash", "ar", "inventory", "otherCA", "totalCA", "ppeGross", "ppeAcc", "ppeNet",
        "intangGross", "intangAcc", "intangNet", "totalNCA", "totalAssets",
        "ap", "payrollPayable", "taxPayable", "debtCurrent", "debtNonCurrent", "totalDebt",
        "totalCL", "totalNCL", "totalLiab", "capital", "retained", "equity", "totalLE",
        "balanceDiff", "nopat", "daAddBack", "depPPE", "dAR", "dInv", "dOCA", "dAP",
        "dPayroll", "dTaxPay", "cfoNopat", "bridge", "cfo", "capex", "cfi", "fcf",
        "newDebt", "debtAmort", "revolverDraw", "revolverRepay", "dividends", "cff",
        "netCashChange", "cashStart", "cashEnd", "cashDiff", "reDiff", "nopatDiff",
        "revolver", "amortIntangibles"]}

    for t in range(1, N + 1):
        dsl *= (1 + g_month)
        mi = (last_idx + t) % 12
        revenue = dsl * season[mi] * (1 + d["levelAdj"] / 100)
        cogs = -(d["cogsPct"] / 100) * revenue
        gross = revenue + cogs

        rem_f = (1 + rem_g_month) ** t
        ga_f = (1 + ga_g_month) ** t
        rem = -(d["remFixed"] * rem_f + d["remVarPct"] / 100 * revenue)
        # Gasto comercial: % de ventas; componente fijo en 0 sin crecimiento.
        gc = -((d.get("gcFixed", 0)) + d["gcVarPct"] / 100 * revenue)
        ga = -(d["gaFixed"] * ga_f + d["gaVarPct"] / 100 * revenue)
        ebitda = gross + rem + gc + ga

        int_net_prev = int_g + int_a
        amort_int = min(d["amortIntangibles"], max(int_net_prev, 0))
        if d["daMethod"] == "constante":
            dep_ppe = max(d["daConstant"] - d["amortIntangibles"], 0)
        else:
            dep_ppe = ppe_g / d["usefulLifeMonths"] if d["usefulLifeMonths"] > 0 else 0
        da_total = dep_ppe + amort_int
        da = -da_total
        ebit = ebitda + da

        fin_income = cash * fin_m
        fin_expense = -(term * int_m + revol * rev_m)
        other = d["otherResults"]
        pretax = ebit + fin_income + fin_expense + other
        tax = -tax_rate * max(pretax, 0)
        net_income = pretax + tax
        dividends = d["dividendPayout"] / 100 * max(net_income, 0)

        ar = d["dso"] / 30 * revenue
        inventory = d["dio"] / 30 * (-cogs)
        ap = d["dpo"] / 30 * (-cogs)
        other_ca = oca_p + d["ocaGrowth"]
        pay_pay = d["payrollDays"] / 30 * (-rem)
        tax_pay = d["taxDays"] / 30 * (-tax)

        d_ar, d_inv, d_oca = ar - ar_p, inventory - inv_p, other_ca - oca_p
        d_ap, d_pay, d_tax = ap - ap_p, pay_pay - pay_p, tax_pay - tax_p

        capex = -(d["capexPct"] / 100) * revenue
        ppe_g += -capex
        ppe_a -= dep_ppe
        ppe_net = ppe_g + ppe_a
        int_a -= amort_int
        int_net = int_g + int_a

        nopat = ebit * (1 - tax_rate)
        cfo_nopat = nopat + da_total - d_ar - d_inv - d_oca + d_ap + d_pay + d_tax
        bridge = net_income - nopat
        cfo = cfo_nopat + bridge
        cfi = capex
        fcf = cfo + cfi

        new_debt = d["newDebt"]
        amort = min(max(d["amortDebt"], 0), term + new_debt)
        term_after = term + new_debt - amort

        cff_pre = new_debt - amort - dividends
        pre_cash = cash + cfo + cfi + cff_pre

        draw = repay = 0.0
        if d["autoFinancing"]:
            if pre_cash < d["minCash"]:
                draw = d["minCash"] - pre_cash
            elif revol > 0:
                repay = min(revol, pre_cash - d["minCash"])

        cff = cff_pre + draw - repay
        net_cash = cfo + cfi + cff
        cash_end = cash + net_cash
        revol = revol + draw - repay
        term = term_after

        total_debt = term + revol
        debt_cur = total_debt * d["currentShare"]
        debt_non = total_debt - debt_cur

        retained_prev = retained
        retained = retained + net_income - dividends
        equity = capital + retained

        total_ca = cash_end + ar + inventory + other_ca
        total_nca = ppe_net + int_net
        total_assets = total_ca + total_nca
        total_cl = ap + pay_pay + tax_pay + debt_cur
        total_ncl = debt_non
        total_liab = total_cl + total_ncl
        total_le = total_liab + equity
        bal_diff = total_assets - total_le

        for k, v in [
            ("revenue", revenue), ("cogs", cogs), ("grossMargin", gross), ("rem", rem),
            ("gc", gc), ("ga", ga), ("ebitda", ebitda), ("da", da), ("ebit", ebit),
            ("finIncome", fin_income), ("finExpense", fin_expense), ("other", other),
            ("pretax", pretax), ("tax", tax), ("netIncome", net_income),
            ("cash", cash_end), ("ar", ar), ("inventory", inventory), ("otherCA", other_ca),
            ("totalCA", total_ca), ("ppeGross", ppe_g), ("ppeAcc", ppe_a), ("ppeNet", ppe_net),
            ("intangGross", int_g), ("intangAcc", int_a), ("intangNet", int_net),
            ("totalNCA", total_nca), ("totalAssets", total_assets),
            ("ap", ap), ("payrollPayable", pay_pay), ("taxPayable", tax_pay),
            ("debtCurrent", debt_cur), ("debtNonCurrent", debt_non), ("totalDebt", total_debt),
            ("totalCL", total_cl), ("totalNCL", total_ncl), ("totalLiab", total_liab),
            ("capital", capital), ("retained", retained), ("equity", equity), ("totalLE", total_le),
            ("balanceDiff", bal_diff), ("nopat", nopat), ("daAddBack", da_total),
            ("depPPE", dep_ppe), ("dAR", d_ar), ("dInv", d_inv), ("dOCA", d_oca),
            ("dAP", d_ap), ("dPayroll", d_pay), ("dTaxPay", d_tax), ("cfoNopat", cfo_nopat),
            ("bridge", bridge), ("cfo", cfo), ("capex", capex), ("cfi", cfi), ("fcf", fcf),
            ("newDebt", new_debt), ("debtAmort", -amort), ("revolverDraw", draw),
            ("revolverRepay", -repay), ("dividends", -dividends), ("cff", cff),
            ("netCashChange", net_cash), ("cashStart", cash), ("cashEnd", cash_end),
            ("cashDiff", cash_end - (cash + net_cash)),
            ("reDiff", (retained - retained_prev) - (net_income - dividends)),
            ("nopatDiff", nopat - ebit * (1 - tax_rate)),
            ("revolver", revol), ("amortIntangibles", amort_int),
        ]:
            o[k].append(v)

        cash = cash_end
        ar_p, inv_p, oca_p = ar, inventory, other_ca
        ap_p, pay_p, tax_p = ap, pay_pay, tax_pay

    return o


def main():
    with open(DATA, encoding="utf-8") as f:
        data = json.load(f)

    hist_rev12 = sum(data["history"]["eerr"]["revenue"][-12:])
    ref = {}
    print("=" * 88)
    print("VALIDACION DEL MODELO (referencia Python)")
    print("=" * 88)

    all_ok = True
    for key, sc in data["scenarios"].items():
        d = sc["drivers"]
        o = run(data, d)
        rev12 = sum(o["revenue"])
        ebitda12 = sum(o["ebitda"])
        ni12 = sum(o["netIncome"])
        growth = rev12 / hist_rev12 - 1
        margin = ebitda12 / rev12

        bal = max(abs(x) for x in o["balanceDiff"])
        cash_d = max(abs(x) for x in o["cashDiff"])
        re_d = max(abs(x) for x in o["reDiff"])
        nopat_d = max(abs(x) for x in o["nopatDiff"])

        v1 = ni12 > 0
        v2 = 0.15 <= margin <= 0.30
        v3 = -0.10 <= growth <= 0.20
        integridad = bal < 0.01 and cash_d < 0.01 and re_d < 0.01 and nopat_d < 0.01

        print(f"\n{sc['label']}")
        print(f"  Ingresos 12m        : {rev12:>18,.0f}")
        print(f"  Crecimiento anual   : {growth:>+18.2%}")
        print(f"  EBITDA 12m          : {ebitda12:>18,.0f}   margen {margin:.2%}")
        print(f"  Utilidad neta 12m   : {ni12:>18,.0f}")
        print(f"  Caja final          : {o['cash'][-1]:>18,.0f}")
        print(f"  Deuda final         : {o['totalDebt'][-1]:>18,.0f}")
        print(f"  Integridad contable : balance {bal:.2e} | caja {cash_d:.2e} | "
              f"RE {re_d:.2e} | NOPAT {nopat_d:.2e} -> {'OK' if integridad else 'FALLA'}")
        print(f"  [1] U.Neta>0        : {'OK' if v1 else 'FALLA'}")
        print(f"  [2] Margen 15-30%   : {'OK' if v2 else 'FALLA'}")
        print(f"  [3] Crec -10/+20%   : {'OK' if v3 else 'FALLA'}")

        oblig = key in ("base", "estresado")
        if oblig and not (v1 and v2 and v3 and integridad):
            all_ok = False

        ref[key] = o

    with open(REF, "w", encoding="utf-8") as f:
        json.dump(ref, f)

    print("\n" + "=" * 88)
    print(f"Referencia escrita en {REF}")
    print(f"Escenarios obligatorios (Base): {'PASS' if all_ok else 'FAIL'}")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
