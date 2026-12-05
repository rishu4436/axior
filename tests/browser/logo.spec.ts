import { inflateSync } from "node:zlib";
import { test, expect, type Page } from "@playwright/test";

const SHOTS = "docs/screenshots";

async function openLoadingMarkets(page: Page) {
  await page.route("**/api/v1/markets**", async (route) => {
    await new Promise((r) => setTimeout(r, 8_000));
    await route.abort().catch(() => undefined);
  });
  await page.goto("/markets?tab=crypto", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("axior-loader")).toBeVisible();
}

test.describe("brand logo", () => {
  test("loading state shows a full-contrast lockup on desktop", async ({ page }) => {
    await openLoadingMarkets(page);
    const loader = page.getByTestId("axior-loader");
    await expect(loader.getByRole("img", { name: "AXIOR" })).toHaveCount(2);
    await expect(loader.locator(".axior-swoosh-draw")).toBeVisible();
    await expect(loader.locator(".axior-mark-a")).toBeVisible();
    const box = await loader.boundingBox();
    expect(box).toBeTruthy();
    const shot = await loader.getByRole("img", { name: "AXIOR" }).first().screenshot();
    const { hasBrandBlue, tooCloseToBackground } = inspectContrast(shot);
    expect(tooCloseToBackground, "loader mark must not collapse into the charcoal background").toBe(false);
    expect(hasBrandBlue, "loader mark must include Electric Blue #2563FF").toBe(true);
    await page.screenshot({ path: `${SHOTS}/logo-swoosh-desktop.png` });
  });
});

test.describe("brand logo mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("loading state shows a full-contrast lockup on mobile", async ({ page }) => {
    await openLoadingMarkets(page);
    const loader = page.getByTestId("axior-loader");
    await expect(loader.getByRole("img", { name: "AXIOR" })).toHaveCount(2);
    await expect(loader.locator(".axior-swoosh-draw")).toBeVisible();
    const shot = await loader.getByRole("img", { name: "AXIOR" }).first().screenshot();
    const { hasBrandBlue, tooCloseToBackground } = inspectContrast(shot);
    expect(tooCloseToBackground).toBe(false);
    expect(hasBrandBlue).toBe(true);
    await page.screenshot({ path: `${SHOTS}/logo-swoosh-mobile.png` });
  });

  test("mobile header uses the full-contrast A mark", async ({ page }) => {
    await page.goto("/markets?tab=crypto");
    await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
    const home = page.getByRole("link", { name: "AXIOR home" });
    await expect(home.getByRole("img", { name: "AXIOR" })).toBeVisible();
  });
});

test("desktop rail uses the mark + wordmark lockup", async ({ page }) => {
  await page.goto("/markets?tab=crypto");
  await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
  const home = page.getByRole("link", { name: "AXIOR home" });
  await expect(home.getByRole("img", { name: "AXIOR" })).toHaveCount(2);
});

/** PNG contrast: reject a near-invisible grey A, require brand blue pixels. */
function inspectContrast(png: Buffer) {
  // PNG decode via raw pixels would need a dep; sample via a loose byte scan of the uncompressed IDAT is unreliable.
  // Playwright's screenshot is PNG. Use a minimal parser for RGBA after we rasterize with the built-in.
  // We inspect the PNG by converting through a data URL in a tiny helper using the file's known dimensions later.
  // Here we parse PNG with a very small reader for color-type 6 (RGBA) or 2 (RGB) from Playwright screenshots.
  const pixels = decodePngRgba(png);
  let brand = 0;
  let visible = 0;
  let faint = 0;
  let counted = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
    if (a < 16) continue;
    counted++;
    // Electric Blue #2563FF and neighbouring gradient stops (#2F6BFF, #2B3FE6, #3D6BFF).
    const isBlue = b > 180 && r < 120 && g < 160 && b - r > 80;
    if (isBlue) brand++;
    // Near-charcoal / surface-raised (#0B0F1A, #10151F, #161C28) — the old ghost fill.
    const isNearBg = r < 40 && g < 45 && b < 55;
    if (isNearBg) faint++;
    else visible++;
  }
  return {
    hasBrandBlue: counted > 0 && brand / counted > 0.08,
    tooCloseToBackground: counted > 0 && faint / counted > 0.85 && brand / counted < 0.05,
  };
}

function decodePngRgba(buf: Buffer): Uint8Array {
  // Playwright PNGs are standard. Use the 'sharp' devDependency if present at runtime via dynamic import is heavy;
  // fall back to a sync zlib PNG decoder for 8-bit RGBA/RGB.
  if (buf[0] !== 0x89 || buf.toString("ascii", 1, 4) !== "PNG") throw new Error("not a png");
  let offset = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats: Buffer[] = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idats.push(Buffer.from(data));
    } else if (type === "IEND") break;
    offset += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`unsupported png bit depth ${bitDepth}`);
  const inflated = inflateSync(Buffer.concat(idats));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!bpp) throw new Error(`unsupported png color type ${colorType}`);
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  let src = 0, dst = 0;
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[src++];
    const row = inflated.subarray(src, src + stride);
    src += stride;
    const recon = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? recon[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      const x = row[i];
      let val = x;
      if (filter === 1) val = (x + left) & 255;
      else if (filter === 2) val = (x + up) & 255;
      else if (filter === 3) val = (x + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        val = (x + pr) & 255;
      } else if (filter !== 0) throw new Error(`unknown png filter ${filter}`);
      recon[i] = val;
    }
    if (colorType === 6) {
      out.set(recon, dst);
      dst += stride;
    } else if (colorType === 2) {
      for (let i = 0; i < width; i++) {
        out[dst++] = recon[i * 3];
        out[dst++] = recon[i * 3 + 1];
        out[dst++] = recon[i * 3 + 2];
        out[dst++] = 255;
      }
    } else {
      for (let i = 0; i < width; i++) {
        const v = recon[i];
        out[dst++] = v; out[dst++] = v; out[dst++] = v; out[dst++] = 255;
      }
    }
    prev = recon;
  }
  return out;
}
