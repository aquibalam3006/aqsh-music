// Builds every logo file the site uses from brand/aqsh-logo-original.png:  node brand/make-logo.mjs
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";
const SRC = "brand/aqsh-logo-original.png";
mkdirSync("public/brand", { recursive: true });
const { data, info } = await sharp(SRC).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, px = (x, y) => { const i = (y * W + x) * 3; return [data[i], data[i + 1], data[i + 2]]; };

// The artwork's box. The gradient behind it is smooth: fit it with a quadratic surface on clean pixels around it.
const X0 = 776, Y0 = 734, X1 = 1268, Y1 = 1336, MUSIC_Y = 1262;
const basis = (x, y) => { const u = (x - 1020) / 300, v = (y - 1035) / 300; return [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v]; };
const n = 10, A = Array.from({ length: n }, () => new Array(n + 3).fill(0));
for (let y = Y0 - 60; y < Y1 + 60; y += 6) for (let x = X0 - 60; x < X1 + 60; x += 6) {
  if (x > X0 && x < X1 && y > Y0 && y < Y1) continue;
  const b = basis(x, y), p = px(x, y);
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += b[i] * b[j]; for (let c = 0; c < 3; c++) A[i][n + c] += b[i] * p[c]; }
}
for (let i = 0; i < n; i++) { let m = i; for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r; [A[i], A[m]] = [A[m], A[i]];
  for (let r = 0; r < n; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < n + 3; c++) A[r][c] -= f * A[i][c]; } }
const bg = (x, y) => { const b = basis(x, y); return [0, 1, 2].map((c) => b.reduce((s, v, i) => s + v * A[i][n + c] / A[i][i], 0)); };

// Each pixel = background + ink + cyan edge + magenta edge. Solve for how much of each.
const solve = (p, B, ink) => { // p = B + k(ink-B) + c(C-B) + m(M-B)
  const cols = [ink, [0, 255, 255], [255, 0, 255]].map((v) => v.map((q, i) => q - B[i])), d = p.map((q, i) => q - B[i]);
  const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]);
  const D = det(...cols), clean = (v) => Math.max(0, v);
  return [det(d, cols[1], cols[2]) / D, det(cols[0], d, cols[2]) / D, det(cols[0], cols[1], d) / D].map(clean);
};
const w = X1 - X0, h = Y1 - Y0;
// The site's colours take the place of the original cyan and magenta edges.
const LIME = [200, 247, 60], PINK = [255, 92, 171];
const render = (ink) => { // ink: letter colour
  const o = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x + X0, Y = y + Y0, music = Y > MUSIC_Y;
    let [k, c, m] = solve(px(X, Y), bg(X, Y), music ? [217, 217, 217] : [0, 0, 0]);
    let a = k + c + m; if (a < 0.16) continue;
    a = Math.min(1, (a - 0.16) / 0.8);
    const t = k + c + m, L = music ? [245, 237, 244] : ink, i = (y * w + x) * 4;
    // Where letters overlap, the original's hairlines are faint: strengthen them so Q, S and H stay readable.
    if (!music && k > 0.5) { const e = Math.min(1, (c + m) * 2.2) / (c + m || 1); c *= e; m *= e; k = Math.max(0, t - c - m); }
    const s = k + c + m;
    for (let q = 0; q < 3; q++) o[i + q] = Math.round((k * L[q] + c * LIME[q] + m * PINK[q]) / s);
    o[i + 3] = Math.round(a * 255);
  }
  return sharp(o, { raw: { width: w, height: h, channels: 4 } });
};
await (await render([255, 250, 253])).png().toFile("public/brand/aqsh-logo-light.png");
// The full artwork with its edges recoloured in place; everything else keeps its original pixels.
const art = Buffer.from(data);
for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
  const B = bg(x, y), [, c, m] = solve(px(x, y), B, y > MUSIC_Y ? [217, 217, 217] : [0, 0, 0]).map((v) => Math.min(1, Math.max(0, v - 0.06) / 0.94));
  const i = (y * W + x) * 3; for (let q = 0; q < 3; q++) art[i + q] = Math.max(0, Math.min(255, Math.round(data[i + q] + c * (LIME[q] - [0, 255, 255][q]) + m * (PINK[q] - [255, 0, 255][q]))));
}
const artwork = () => sharp(art, { raw: { width: W, height: info.height, channels: 3 } });
// The artwork, cropped for the landing tile (16:9), link previews and icons.
await artwork().extract({ left: 320, top: 642, width: 1400, height: 788 }).jpeg({ quality: 92 }).toFile("public/brand/aqsh-logo-lime.jpg");
await artwork().extract({ left: 270, top: 642, width: 1500, height: 788 }).resize(1200, 630).jpeg({ quality: 90 }).toFile("src/app/opengraph-image.jpg");
// Icons: the light letters (readable at tab size) on the logo's gradient.
const letters = await sharp("public/brand/aqsh-logo-light.png").extract({ left: 0, top: 0, width: w, height: 490 }).toBuffer();
const ground = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="540" height="540"><defs><radialGradient id="l" cx="0" cy="0" r=".9"><stop offset="0" stop-color="#c8f73c" stop-opacity=".45"/><stop offset="1" stop-color="#c8f73c" stop-opacity="0"/></radialGradient><radialGradient id="p" cx="1" cy="1" r=".95"><stop offset="0" stop-color="#ff5cab" stop-opacity=".7"/><stop offset="1" stop-color="#ff5cab" stop-opacity="0"/></radialGradient></defs><rect width="540" height="540" fill="#0a0a0b"/><rect width="540" height="540" fill="url(#l)"/><rect width="540" height="540" fill="url(#p)"/></svg>');
const icons = await sharp(ground).composite([{ input: letters, left: 24, top: 25 }]).png().toBuffer();
await sharp(icons).resize(192).png().toFile("src/app/icon.png");
await sharp(icons).resize(180).png().toFile("src/app/apple-icon.png");
// Installed app (src/app/manifest.ts): the maskable one keeps the letters inside the safe circle.
await sharp(icons).resize(512).png().toFile("public/brand/app-512.png");
await sharp(icons).resize(192).png().toFile("public/brand/app-192.png");
await sharp(ground).composite([{ input: await sharp(letters).resize(350).toBuffer(), left: 95, top: 96 }]).png().toBuffer().then((b) => sharp(b).resize(512).png().toFile("public/brand/app-maskable-512.png"));
const p48 = await sharp(icons).resize(48).ensureAlpha().png().toBuffer();
const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 48; head[7] = 48; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(p48.length, 14); head.writeUInt32LE(22, 18);
writeFileSync("src/app/favicon.ico", Buffer.concat([head, p48]));
console.log("logo files written", w, h);
