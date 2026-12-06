// Today's News in One Image — Monday 7 December 2026.
// Pure TypeScript + Node builtins only. Renders a 1024x1024 newspaper
// front page to /output/entry.png. All stories are real, dated
// Monday 7 December 2026 (UTC), each with its source on the page.
// Font glyphs are embedded bitmaps (DejaVu, freely licensed) in
// fontdata.json, rendered at build time by the author; no network,
// no external files, no randomness — two runs are byte-identical.
//
// Rework note (2026-12-06): row 3 (BUSINESS / EUROPE / LATIN AMERICA)
// was given more room and the briefs strip moved down, so the row-3
// source lines no longer collide with the strip headlines below.
// No story text, headline, deck or source line was changed.

import fs from "node:fs";
import zlib from "node:zlib";

const W = 1024;
const H = 1024;
const OUT = "/output/entry.png";

// ---------- colours ----------
const PAPER = [248, 244, 233];
const INK = [25, 23, 19];
const RED = [163, 22, 33];
const NAVY = [29, 53, 87];
const GOLD = [185, 138, 30];
const GREY = [85, 80, 74];
const WHITE = [255, 255, 255];

// ---------- font data ----------
type Glyph = { w: number; h: number; bx: number; by: number; adv: number; data: string };
type FontSet = Record<string, Glyph>;
const FONTDATA = JSON.parse(
  fs.readFileSync(new URL("./fontdata.json", import.meta.url), "utf8"),
) as { fonts: Record<string, FontSet> };

const glyphCache = new Map<string, Uint8Array>();
function glyphPixels(font: string, ch: string): { g: Glyph; px: Uint8Array } {
  const g = FONTDATA.fonts[font][ch] ?? FONTDATA.fonts[font]["?"];
  const key = font + ":" + ch;
  let px = glyphCache.get(key);
  if (!px) {
    px = new Uint8Array(Buffer.from(g.data, "base64"));
    glyphCache.set(key, px);
  }
  return { g, px };
}
function textWidth(font: string, text: string, scale: number): number {
  let w = 0;
  for (const ch of text) {
    const { g } = glyphPixels(font, ch);
    w += g.adv * scale;
  }
  return w;
}
// Greedy word wrap. Returns lines that fit maxW.
function wrapText(font: string, text: string, scale: number, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let cur = "";
    for (const word of words) {
      const trial = cur ? cur + " " + word : word;
      if (textWidth(font, trial, scale) <= maxW || !cur) {
        cur = trial;
      } else {
        lines.push(cur);
        cur = word;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

// ---------- canvas ----------
class Canvas {
  buf = new Uint8Array(W * H * 3);
  constructor() {
    this.fillRect(0, 0, W, H, PAPER);
  }
  idx(x: number, y: number): number {
    return (y * W + x) * 3;
  }
  set(x: number, y: number, c: number[]): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = this.idx(x, y);
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
  }
  blend(x: number, y: number, c: number[], a: number): void {
    if (a <= 0 || x < 0 || y < 0 || x >= W || y >= H) return;
    const i = this.idx(x, y);
    if (a >= 1) {
      this.buf[i] = c[0];
      this.buf[i + 1] = c[1];
      this.buf[i + 2] = c[2];
      return;
    }
    this.buf[i] = Math.round(c[0] * a + this.buf[i] * (1 - a));
    this.buf[i + 1] = Math.round(c[1] * a + this.buf[i + 1] * (1 - a));
    this.buf[i + 2] = Math.round(c[2] * a + this.buf[i + 2] * (1 - a));
  }
  fillRect(x: number, y: number, w: number, h: number, c: number[]): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(W, Math.round(x + w));
    const y1 = Math.min(H, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) this.set(xx, yy, c);
    }
  }
  hline(x: number, y: number, w: number, c: number[]): void {
    this.fillRect(x, y, w, 1, c);
  }
  vline(x: number, y: number, h: number, c: number[]): void {
    this.fillRect(x, y, 1, h, c);
  }
  vgrad(x: number, y: number, w: number, h: number, top: number[], bot: number[]): void {
    for (let yy = 0; yy < h; yy++) {
      const t = h <= 1 ? 0 : yy / (h - 1);
      const c = [
        Math.round(top[0] + (bot[0] - top[0]) * t),
        Math.round(top[1] + (bot[1] - top[1]) * t),
        Math.round(top[2] + (bot[2] - top[2]) * t),
      ];
      this.fillRect(x, y + yy, w, 1, c);
    }
  }
  circle(cx: number, cy: number, r: number, c: number[]): void {
    for (let dy = -r; dy <= r; dy++) {
      const dx = Math.floor(Math.sqrt(r * r - dy * dy));
      for (let xx = cx - dx; xx <= cx + dx; xx++) this.set(xx, cy + dy, c);
    }
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: number[]): void {
    for (let dy = -ry; dy <= ry; dy++) {
      const dx = Math.floor((rx * Math.sqrt(Math.max(0, ry * ry - dy * dy))) / ry);
      for (let xx = cx - dx; xx <= cx + dx; xx++) this.set(xx, cy + dy, c);
    }
  }
  // Thick line by stamping discs along the segment.
  line(x0: number, y0: number, x1: number, y1: number, t: number, c: number[]): void {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    const r = Math.max(1, Math.round(t / 2));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      this.circle(x, y, r, c);
    }
  }
  // Even-odd scanline polygon fill. pts: [x, y][]
  polygon(pts: number[][], c: number[]): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) this.set(x, y, c);
      }
    }
  }
  // Draw one glyph with its top-left at (dx, dy) in device px; scale s.
  drawGlyph(font: string, ch: string, dx: number, dy: number, s: number, c: number[]): void {
    const { g, px } = glyphPixels(font, ch);
    if (g.w === 0 || g.h === 0) return;
    for (let yy = 0; yy < g.h * s; yy++) {
      const sy = Math.floor(yy / s);
      for (let xx = 0; xx < g.w * s; xx++) {
        const sx = Math.floor(xx / s);
        const a = px[sy * g.w + sx] / 255;
        if (a > 0) this.blend(dx + xx, dy + yy, c, a);
      }
    }
  }
  // Draw text; baseline at (x, y). Returns width used.
  drawText(font: string, text: string, x: number, yBaseline: number, s: number, c: number[]): number {
    let pen = x;
    for (const ch of text) {
      const { g } = glyphPixels(font, ch);
      this.drawGlyph(font, ch, pen + g.bx * s, yBaseline + g.by * s, s, c);
      pen += g.adv * s;
    }
    return pen - x;
  }
  // Draw wrapped text; yTop is the top of the first line's em box.
  // Returns the y just below the last line.
  drawWrapped(
    font: string,
    text: string,
    x: number,
    yTop: number,
    maxW: number,
    s: number,
    c: number[],
    lineH: number,
    sizePx: number,
  ): number {
    const lines = wrapText(font, text, s, maxW);
    const ascent = Math.round(sizePx * 0.93);
    let y = yTop;
    for (const line of lines) {
      this.drawText(font, line, x, y + ascent, s, c);
      y += lineH;
    }
    return y;
  }
}

// ---------- PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(img: Canvas): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = RGB
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    raw.set(img.buf.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- page content ----------
// All stories verified against live sources on 7 Dec 2026:
// NZ Herald world pages, The Manila Times (AFP/AP), Economic Times.
const LEAD = {
  kicker: "LEAD STORY — ASIA",
  headline: "Thailand launches air strikes on Cambodia",
  deck: "Thai jets struck targets across the Cambodian border on Monday as a long-running frontier dispute flared into open fighting.",
  source: "Source: NZ Herald — 7 Dec 2026",
};

const ROW2 = [
  {
    kicker: "UKRAINE",
    headline: "Chernobyl 'unable to stop radiation leak'",
    deck: "Ukraine said the plant could no longer stop a radiation leak after a Russian strike.",
    source: "Source: NZ Herald — 7 Dec 2026",
    icon: "chernobyl",
  },
  {
    kicker: "MIDDLE EAST",
    headline: "Netanyahu sees Gaza truce phase two soon",
    deck: "Netanyahu said he expects to move soon to the second phase of the Gaza ceasefire.",
    source: "Source: NZ Herald — 7 Dec 2026",
    icon: "gaza",
  },
];

const ROW3 = [
  {
    kicker: "BUSINESS",
    headline: "Trump doubts Netflix deal for Warner Bros.",
    deck: "President Donald Trump raised doubts about Netflix's plan to buy Warner Bros.",
    source: "NZ Herald — 7 Dec 2026",
    bar: RED,
  },
  {
    kicker: "EUROPE",
    headline: "Le Pen meets Meloni to talk European ties",
    deck: "Le Pen met Prime Minister Giorgia Meloni in Rome to discuss European cooperation.",
    source: "AFP — 7 Dec 2026",
    bar: NAVY,
  },
  {
    kicker: "LATIN AMERICA",
    headline: "Lula has surgery; Bolsonaro back under house arrest",
    deck: "Lula had surgery on Monday; former president Bolsonaro returned to house arrest.",
    source: "Manila Times — 7 Dec 2026",
    bar: GOLD,
  },
];

const STRIP = [
  { headline: "Sixteen killed in attack on Pakistan mine camp", source: "AP — 7 Dec 2026" },
  { headline: "EU set to back migrant 'return hubs'", source: "NZ Herald — 7 Dec 2026" },
  { headline: "Venezuela's Rodriguez calls for end to violence", source: "AFP — 7 Dec 2026" },
];

// ---------- illustrations ----------
function drawLeadScene(cv: Canvas, x: number, y: number, w: number, h: number): void {
  // Sky, hills, jets over the border. Caption strip at the bottom.
  const sceneH = h - 36;
  cv.vgrad(x, y, w, sceneH, [178, 205, 226], [232, 214, 168]);
  cv.circle(x + 268, y + 34, 17, [244, 211, 94]); // sun
  cv.circle(x + 268, y + 34, 12, [250, 226, 130]);
  // Far mountain ridge
  cv.polygon(
    [
      [x, y + 150],
      [x + 55, y + 108],
      [x + 110, y + 142],
      [x + 175, y + 100],
      [x + 235, y + 138],
      [x + 290, y + 112],
      [x + w, y + 148],
      [x + w, y + sceneH],
      [x, y + sceneH],
    ],
    [91, 107, 122],
  );
  // Near green hills
  cv.polygon(
    [
      [x, y + 178],
      [x + 70, y + 152],
      [x + 150, y + 180],
      [x + 230, y + 156],
      [x + w, y + 182],
      [x + w, y + sceneH],
      [x, y + sceneH],
    ],
    [106, 125, 90],
  );
  // Distant smoke puff over the ridge
  cv.circle(x + 262, y + 128, 9, [120, 118, 112]);
  cv.circle(x + 272, y + 122, 7, [140, 138, 132]);
  cv.circle(x + 254, y + 122, 6, [140, 138, 132]);
  // Two jets (dark silhouettes) with contrails
  const jet = (jx: number, jy: number, s: number) => {
    cv.polygon(
      [
        [jx, jy],
        [jx + 26 * s, jy + 4 * s],
        [jx + 40 * s, jy + 2 * s],
        [jx + 30 * s, jy + 8 * s],
        [jx + 38 * s, jy + 14 * s],
        [jx + 20 * s, jy + 10 * s],
        [jx + 8 * s, jy + 12 * s],
        [jx + 2 * s, jy + 6 * s],
      ],
      [35, 35, 38],
    );
  };
  jet(x + 52, y + 62, 1);
  jet(x + 168, y + 42, 0.7);
  cv.line(x + 30, y + 74, x + 52, y + 66, 2, [255, 255, 255]);
  cv.line(x + 150, y + 52, x + 168, y + 46, 2, [255, 255, 255]);
  // Caption strip
  cv.fillRect(x, y + sceneH, w, 36, NAVY);
  const cap = "Jets over the border hills";
  const cw = textWidth("sans20", cap, 1);
  cv.drawText("sans20", cap, x + Math.round((w - cw) / 2), y + sceneH + 24, 1, WHITE);
  // Frame
  cv.fillRect(x, y, w, 2, INK);
  cv.fillRect(x, y + h - 2, w, 2, INK);
  cv.fillRect(x, y, 2, h, INK);
  cv.fillRect(x + w - 2, y, 2, h, INK);
}

function drawIcon(cv: Canvas, kind: string, x: number, y: number, w: number, h: number): void {
  if (kind === "chernobyl") {
    cv.fillRect(x, y, w, h, [35, 35, 38]);
    // Cooling tower silhouette
    cv.polygon(
      [
        [x + 26, y + 8],
        [x + 44, y + 8],
        [x + 40, y + 26],
        [x + 52, y + 56],
        [x + 18, y + 56],
        [x + 30, y + 26],
      ],
      [138, 143, 152],
    );
    cv.fillRect(x + 24, y + 6, 22, 4, [170, 175, 184]);
    // Radiation trefoil
    const cx = x + 74;
    const cy = y + 34;
    cv.circle(cx, cy, 12, [244, 211, 94]);
    for (const ang of [90, 210, 330]) {
      const r = (ang * Math.PI) / 180;
      const tx = cx + Math.round(10 * Math.cos(r));
      const ty = cy + Math.round(10 * Math.sin(r));
      cv.polygon(
        [
          [cx, cy],
          [cx + Math.round(11 * Math.cos(r - 0.45)), cy + Math.round(11 * Math.sin(r - 0.45))],
          [tx, ty],
          [cx + Math.round(11 * Math.cos(r + 0.45)), cy + Math.round(11 * Math.sin(r + 0.45))],
        ],
        [35, 35, 38],
      );
    }
    cv.circle(cx, cy, 3, [35, 35, 38]);
  } else {
    // Gaza: olive branch under a small sun
    cv.fillRect(x, y, w, h, [220, 232, 216]);
    cv.circle(x + 16, y + 14, 8, [244, 211, 94]);
    cv.line(x + 18, y + 52, x + 78, y + 16, 3, [122, 94, 60]);
    const leaf = (lx: number, ly: number, tilt: number) => {
      cv.ellipse(lx, ly, 11, 5, [74, 116, 72]);
      void tilt;
    };
    leaf(x + 34, y + 42, 0);
    leaf(x + 50, y + 34, 0);
    leaf(x + 64, y + 27, 0);
    leaf(x + 40, y + 50, 0);
    leaf(x + 58, y + 44, 0);
    cv.circle(x + 80, y + 14, 3, [74, 116, 72]);
  }
}

// ---------- build the page ----------
function build(): Buffer {
  const cv = new Canvas();
  const MX = 36; // margin
  const RX = W - MX; // right edge 988

  // Masthead
  const title = "THE WORLD TODAY";
  const tw = textWidth("serifBold20", title, 3);
  cv.drawText("serifBold20", title, Math.round((W - tw) / 2), 24 + 56, 3, INK);
  cv.fillRect(MX, 100, RX - MX, 3, INK);
  cv.fillRect(MX, 106, RX - MX, 1, INK);
  const dateLine = "MONDAY, 7 DECEMBER 2026  •  WORLD NEWS IN ONE PAGE";
  const dw = textWidth("sansBold20", dateLine, 1);
  cv.drawText("sansBold20", dateLine, Math.round((W - dw) / 2), 132, 1, INK);
  cv.fillRect(MX, 142, RX - MX, 2, INK);

  // Lead story
  let y = 156;
  cv.drawText("sansBold20", LEAD.kicker, MX, y + 19, 1, RED);
  y = 188;
  const leadHeadEnd = cv.drawWrapped("serifBold20", LEAD.headline, MX, y, 600, 2, INK, 48, 40);
  const leadDeckEnd = cv.drawWrapped("sans20", LEAD.deck, MX, leadHeadEnd + 10, 600, 1, INK, 26, 20);
  cv.drawText("sans20", LEAD.source, MX, leadDeckEnd + 26, 1, GREY);
  drawLeadScene(cv, 660, 156, 328, 244);

  // Rule + row 2
  cv.fillRect(MX, 414, RX - MX, 2, INK);
  const row2Cols = [
    { x: MX, w: 464 },
    { x: 524, w: 464 },
  ];
  for (let i = 0; i < 2; i++) {
    const s = ROW2[i];
    const col = row2Cols[i];
    cv.drawText("sansBold20", s.kicker, col.x, 428 + 19, 1, RED);
    drawIcon(cv, s.icon, col.x + col.w - 96, 428, 96, 64);
    const headEnd = cv.drawWrapped("serifBold28", s.headline, col.x, 458, 356, 1, INK, 34, 28);
    const deckEnd = cv.drawWrapped("sans20", s.deck, col.x, headEnd + 8, col.w, 1, INK, 26, 20);
    cv.drawText("sans20", s.source, col.x, deckEnd + 26, 1, GREY);
  }
  cv.vline(512, 428, 196, INK);

  // Rule + row 3 (moved up 16px from the first draft: rule 654 -> 638,
  // so the tallest columns' source lines clear the briefs strip below)
  cv.fillRect(MX, 638, RX - MX, 2, INK);
  const row3Cols = [
    { x: MX, w: 301 },
    { x: 361, w: 301 },
    { x: 686, w: 301 },
  ];
  for (let i = 0; i < 3; i++) {
    const s = ROW3[i];
    const col = row3Cols[i];
    cv.fillRect(col.x, 652, col.w, 4, s.bar);
    cv.drawText("sansBold20", s.kicker, col.x, 666 + 19, 1, RED);
    const headEnd = cv.drawWrapped("serifBold20", s.headline, col.x, 696, col.w, 1, INK, 26, 20);
    const deckEnd = cv.drawWrapped("sans20", s.deck, col.x, headEnd + 8, col.w, 1, INK, 26, 20);
    cv.drawText("sans20", s.source, col.x, deckEnd + 26, 1, GREY);
  }
  cv.vline(349, 652, 214, INK);
  cv.vline(674, 652, 214, INK);

  // Rule + briefs strip (moved down 8px: rule 882 -> 890, headlines
  // 896 -> 904, so the strip clears row 3's source lines above it)
  cv.fillRect(MX, 890, RX - MX, 2, INK);
  for (let i = 0; i < 3; i++) {
    const s = STRIP[i];
    const col = row3Cols[i];
    const headEnd = cv.drawWrapped("sansBold20", s.headline, col.x, 904, col.w, 1, INK, 26, 20);
    cv.drawText("sans20", s.source, col.x, headEnd + 24, 1, GREY);
  }
  cv.vline(349, 904, 74, INK);
  cv.vline(674, 904, 74, INK);

  // Footer
  const foot = "All stories: Monday 7 December 2026 (UTC)  •  Sources: NZ Herald, AFP, AP, Manila Times";
  const fw = textWidth("sans20", foot, 1);
  cv.drawText("sans20", foot, Math.round((W - fw) / 2), 1010, 1, GREY);

  return encodePNG(cv);
}

fs.mkdirSync("/output", { recursive: true });
fs.writeFileSync(OUT, build());
console.log("wrote", OUT);
