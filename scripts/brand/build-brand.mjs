/**
 * AXIOR brand asset generator — rebuilds the logo system as clean vector
 * geometry from the supplied brand identity artwork
 * (/workspace/axior-brand/AXIOR_Brand_Identity_16K.png, reference only).
 *
 * Geometry (mark, 100 × 86.603 units):
 *   - Equilateral outer triangle (60° base angles), apex (50,0), base y=86.603.
 *   - Crossbar-less "A": outer triangle minus a parallel inner triangle,
 *     leg thickness 22 units measured horizontally at the base.
 *   - Upward directional swoosh from the bottom-left corner to a tip beyond the
 *     right leg (103, 31), knocked out of the right leg by a 3.2-unit gap.
 * Wordmark: geometric wide sans, cap height 60, stroke 12, crossbar-less Λ.
 * Run: pnpm brand:build
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "apps/web/public/brand");
const srcOut = resolve(root, "apps/web/src/brand");
mkdirSync(out, { recursive: true });
mkdirSync(srcOut, { recursive: true });

const C = { blue: "#2563FF", indigo: "#2A1BB8", deep: "#1B1450", charcoal: "#0B0F1A", mint: "#14D4A4", white: "#FFFFFF", light: "#F4F6FA" };
const H = 86.603;
const r = (n) => Math.round(n * 1000) / 1000;

// ---- Mark geometry -------------------------------------------------------
const T = 22; // horizontal leg thickness
const k = 50 / H; // dx per dy along the legs
const innerApexY = H - (50 - T) / k;
const aPath = `M50 0L100 ${r(H)}H${r(100 - T)}L50 ${r(innerApexY)}L${T} ${r(H)}H0Z`;
const swoosh = `M1.5 ${r(H)}C26 ${r(H - 22)} 58 ${r(H - 46)} 103 31C72 47 48 64 30 ${r(H)}Z`;
const GAP = 3.2;

function markSvgInner({ fillA, fillS, defs = "", id = "m" }) {
  return `${defs}<mask id="${id}-k" maskUnits="userSpaceOnUse" x="-2" y="-2" width="110" height="92"><rect x="-2" y="-2" width="110" height="92" fill="#fff"/><g clip-path="url(#${id}-c)"><path d="${swoosh}" fill="#000" stroke="#000" stroke-width="${GAP * 2}" stroke-linejoin="round"/></g></mask><clipPath id="${id}-c"><rect x="44" y="-2" width="70" height="92"/></clipPath><path d="${aPath}" fill="${fillA}" mask="url(#${id}-k)"/><path d="${swoosh}" fill="${fillS}"/>`;
}
const gradDefs = (id) =>
  `<defs><linearGradient id="${id}-ga" x1="20" y1="0" x2="95" y2="${r(H)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2F6BFF"/><stop offset=".55" stop-color="${C.blue}"/><stop offset="1" stop-color="${C.indigo}"/></linearGradient><linearGradient id="${id}-gs" x1="0" y1="${r(H)}" x2="103" y2="31" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${C.indigo}"/><stop offset=".6" stop-color="#2B3FE6"/><stop offset="1" stop-color="#3D6BFF"/></linearGradient></defs>`;

const markGradient = (id = "m") => markSvgInner({ id, defs: gradDefs(id), fillA: `url(#${id}-ga)`, fillS: `url(#${id}-gs)` });
const markSolid = (color, id = "m") => markSvgInner({ id, fillA: color, fillS: color });

// Mark viewBox includes the swoosh tip overhang.
const MARK_VB = { x: -1, y: -1, w: 106, h: H + 2 };
const svg = (vb, body, extra = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.x} ${vb.y} ${r(vb.w)} ${r(vb.h)}"${extra}>${body}</svg>\n`;

// ---- Wordmark geometry (cap height 60, stroke 12) -------------------------
const S = 12;
const CAP = 60;
function diag(x1, x2, w) {
  // stroke from (x1,0) to (x2,CAP) with horizontal thickness w, horizontal cuts
  return `M${r(x1 - w / 2)} 0H${r(x1 + w / 2)}L${r(x2 + w / 2)} ${CAP}H${r(x2 - w / 2)}Z`;
}
function hthick(dx) {
  const len = Math.hypot(dx, CAP);
  return (S * len) / CAP; // horizontal thickness for a diagonal stroke of normal width S
}
const glyphs = [];
let x = 0;
// Λ (crossbar-less A): two diagonals meeting at a pointed apex
{
  const w = 64;
  const t = hthick(w / 2);
  const apexHalf = 0; // pointed
  const p = `M${r(x)} ${CAP}L${r(x + w / 2 - apexHalf)} 0H${r(x + w / 2 + apexHalf)}L${r(x + w)} ${CAP}H${r(x + w - t)}L${r(x + w / 2)} ${r(CAP * (t / (w / 2)))}L${r(x + t)} ${CAP}Z`;
  glyphs.push(p);
  x += w + 9;
}
// X
{
  const w = 60;
  const t = hthick(w - 12);
  glyphs.push(diag(x + t / 2, x + w - t / 2, t), diag(x + w - t / 2, x + t / 2, t));
  x += w + 11;
}
// I
glyphs.push(`M${x} 0H${x + S}V${CAP}H${x}Z`);
x += S + 12;
// O (superellipse-like rounded rectangle ring)
{
  const w = 66, rx = 27, irx = 15;
  const o = (X, Y, W, Hh, R) => `M${X + R} ${Y}H${X + W - R}A${R} ${R} 0 0 1 ${X + W} ${Y + R}V${Y + Hh - R}A${R} ${R} 0 0 1 ${X + W - R} ${Y + Hh}H${X + R}A${R} ${R} 0 0 1 ${X} ${Y + Hh - R}V${Y + R}A${R} ${R} 0 0 1 ${X + R} ${Y}Z`;
  glyphs.push(o(x, 0, w, CAP, rx) + o(x + S, S, w - 2 * S, CAP - 2 * S, irx));
  x += w + 12;
}
// R
{
  const bowlW = 40, bowlH = 36, br = bowlH / 2;
  const outer = `M${x} 0H${x + bowlW - br}A${br} ${br} 0 0 1 ${x + bowlW - br} ${bowlH}H${x + S}V${CAP}H${x}Z`;
  const ir = (bowlH - 2 * S) / 2;
  const inner = `M${x + S} ${S}H${x + bowlW - br}A${ir} ${ir} 0 0 1 ${x + bowlW - br} ${bowlH - S}H${x + S}Z`;
  const legT = hthick(22);
  glyphs.push(outer + inner, `M${r(x + 22)} ${bowlH - 2}H${r(x + 22 + legT)}L${r(x + 50)} ${CAP}H${r(x + 50 - legT)}Z`);
  x += 50;
}
const WORD_W = x;
const wordPath = glyphs.join("");
const word = (color) => `<g fill="${color}" fill-rule="evenodd">${glyphs.map((g) => `<path d="${g}"/>`).join("")}</g>`;

// ---- Compose -------------------------------------------------------------
const files = {};
files["axior-mark.svg"] = svg(MARK_VB, markGradient());
files["axior-mark-white.svg"] = svg(MARK_VB, markSolid(C.white));
files["axior-mark-black.svg"] = svg(MARK_VB, markSolid(C.charcoal));
files["axior-wordmark-dark.svg"] = svg({ x: 0, y: 0, w: WORD_W, h: CAP }, word(C.charcoal));
files["axior-wordmark-light.svg"] = svg({ x: 0, y: 0, w: WORD_W, h: CAP }, word(C.light));

// Lockup: mark height = 1.5 × cap height, baselines aligned, gap = 0.28 × mark width.
const markScale = (CAP * 1.5) / H;
const markW = MARK_VB.w * markScale;
const gap = 0.28 * 100 * markScale;
const lockW = markW + gap + WORD_W;
const lockH = H * markScale;
const lockup = (markBody, wordColor) =>
  svg({ x: 0, y: 0, w: lockW, h: lockH }, `<g transform="translate(${r(-MARK_VB.x * markScale)} 0) scale(${r(markScale)})">${markBody}</g><g transform="translate(${r(markW + gap)} ${r(lockH - CAP)})">${word(wordColor)}</g>`);
files["axior-logo.svg"] = lockup(markGradient("l"), C.charcoal); // for light backgrounds
files["axior-logo-dark.svg"] = files["axior-logo.svg"]; // dark ink, for light backgrounds
files["axior-logo-light.svg"] = lockup(markGradient("l"), C.light); // light ink, for dark backgrounds
files["axior-monochrome.svg"] = lockup(markSolid(C.charcoal, "l"), C.charcoal);
files["axior-monochrome-white.svg"] = lockup(markSolid(C.white, "l"), C.white);

// App icon / favicon: white mark on deep-indigo → electric-blue rounded square.
const iconBody = (size, radius) => {
  const pad = size * 0.2;
  const s = (size - 2 * pad) / MARK_VB.w;
  const my = (size - H * s) / 2 - size * 0.01;
  return `<defs><linearGradient id="ib" x1="${size}" y1="0" x2="0" y2="${size}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0E0B2E"/><stop offset=".55" stop-color="${C.deep}"/><stop offset="1" stop-color="${C.blue}"/></linearGradient></defs><rect width="${size}" height="${size}" rx="${radius}" fill="url(#ib)"/><g transform="translate(${r(pad - MARK_VB.x * s)} ${r(my)}) scale(${r(s)})">${markSolid(C.white, "i")}</g>`;
};
files["axior-icon.svg"] = svg({ x: 0, y: 0, w: 512, h: 512 }, iconBody(512, 112));
files["favicon.svg"] = svg({ x: 0, y: 0, w: 64, h: 64 }, iconBody(64, 14));

for (const [name, content] of Object.entries(files)) writeFileSync(resolve(out, name), content);

// Raster exports
const png = (svgStr, w, h, file) => sharp(Buffer.from(svgStr), { density: 600 }).resize(w, h).png().toFile(resolve(out, file));
await png(files["axior-icon.svg"], 512, 512, "axior-icon.png");
await png(files["axior-icon.svg"], 180, 180, "apple-touch-icon.png");
await png(files["favicon.svg"], 32, 32, "favicon-32.png");
await png(files["favicon.svg"], 16, 16, "favicon-16.png");
await png(files["axior-icon.svg"], 192, 192, "icon-192.png");

// Social preview 1200×630 — product message only, no fabricated metrics.
const ogLogoScale = 0.62;
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="${C.charcoal}"/><rect x="0" y="626" width="1200" height="4" fill="${C.blue}"/><g transform="translate(96 150) scale(${ogLogoScale * 2.2})">${lockup(markGradient("o"), C.light).replace(/^<svg[^>]*>|<\/svg>\n?$/g, "")}</g><text x="96" y="400" font-family="Inter, Helvetica, Arial, sans-serif" font-size="56" font-weight="600" fill="${C.light}">One Terminal. Every Market.</text><text x="96" y="462" font-family="Inter, Helvetica, Arial, sans-serif" font-size="28" fill="#A0A9B8">Non-custodial multi-asset trading on Solana · Market data by CoinGecko</text><circle cx="104" cy="540" r="7" fill="${C.mint}"/><text x="122" y="549" font-family="Inter, Helvetica, Arial, sans-serif" font-size="24" fill="#A0A9B8">Spot · Perpetuals · Tokenized RWAs · Demo trading</text></svg>`;
writeFileSync(resolve(out, "og-image.svg"), og);
await sharp(Buffer.from(og)).png().toFile(resolve(out, "og-image.png"));

// Path data for the React component (single source of truth).
writeFileSync(resolve(srcOut, "geometry.json"), JSON.stringify({ markViewBox: [MARK_VB.x, MARK_VB.y, MARK_VB.w, r(MARK_VB.h)], aPath, swoosh, gap: GAP, wordPaths: glyphs, wordWidth: WORD_W, capHeight: CAP, height: r(H), lockup: { markScale: r(markScale), markW: r(markW), gap: r(gap), width: r(lockW), height: r(lockH) } }, null, 2));
console.log("brand assets written:", Object.keys(files).length + 6, "files to", out);
