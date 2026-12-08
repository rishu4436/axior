import { createElement, type ReactNode } from "react";

const SUB = "₀₁₂₃₄₅₆₇₈₉";
export const subDigits = (n: number) => String(n).split("").map((d) => SUB[Number(d)]).join("");

/**
 * USD price for display. Prices below $0.0001 use subscript-zero notation: $0.00000193 → $0.0₅193 (subscript = zeros after the
 * decimal point). `plain` is the text form (tests, titles); Price renders a real <sub>.
 */
export function priceParts(x: number, sig = 4): { plain: string; zeroCount: number | null; head: string; tail: string } {
  const sign = x < 0 ? "-" : "";
  const a = Math.abs(x);
  if (!Number.isFinite(a)) return { plain: "—", zeroCount: null, head: "—", tail: "" };
  if (a === 0 || a >= 0.0001) {
    const t = a < 1 ? Number(a.toPrecision(sig)).toString() : a.toLocaleString("en-US", { maximumFractionDigits: a < 100 ? 3 : 2 });
    return { plain: `${sign}$${t}`, zeroCount: null, head: `${sign}$${t}`, tail: "" };
  }
  const [mant, e] = a.toExponential(sig - 1).split("e"); // e.g. "1.930e-6"
  const zeros = -Number(e) - 1; // zeros after the decimal point
  const digits = mant!.replace(".", "").replace(/0+$/, "") || "0";
  return { plain: `${sign}$0.0${subDigits(zeros)}${digits}`, zeroCount: zeros, head: `${sign}$0.0`, tail: digits };
}

export function Price({ x, sig = 4 }: { x: number; sig?: number }): ReactNode {
  const p = priceParts(x, sig);
  if (p.zeroCount == null) return p.plain;
  return createElement("span", { title: x.toString() }, p.head, createElement("sub", { className: "text-[0.7em]" }, String(p.zeroCount)), p.tail);
}
