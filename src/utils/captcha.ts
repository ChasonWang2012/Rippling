/**
 * 图形验证码（纯 TS，无外部依赖）
 *
 * 生成 5 位大写字母的 PNG 图片：5x7 点阵字体放大 + 随机倾斜 + 干扰线 + 噪点。
 * 答案不入库，随图片一起返回一个 HMAC 签名的 token（含答案 + 过期时间），
 * 提交时由服务端验签比对，因此无需存储、无法篡改。
 *
 * PNG 编码走 CompressionStream('deflate')（Workers 原生支持），不引入依赖。
 */

// ============================================================
//  5x7 点阵字体（去掉易混淆的 I / O）
// ============================================================

const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
};

/** 可选字符集（24 个，排除 I / O） */
const ALPHABET = Object.keys(FONT);

const WIDTH = 180;
const HEIGHT = 64;
const LENGTH = 5;
/** 每个点阵像素放大成 6px：字符 30×42，在 180×64 里更饱满也更清晰 */
const SCALE = 6;

// ============================================================
//  PNG 编码
// ============================================================

/** CRC32（PNG 每个 chunk 都要） */
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** zlib deflate（PNG 的 IDAT 要 zlib 包装，CompressionStream('deflate') 正好是） */
async function deflateBytes(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(raw).body!.pipeThrough(
    new CompressionStream("deflate")
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** RGBA 像素 → PNG */
async function encodePng(
  width: number,
  height: number,
  rgba: Uint8Array
): Promise<Uint8Array> {
  const stride = width * 4;
  // 每行前置一个 filter 字节（0 = None）
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = await deflateBytes(raw);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", new Uint8Array(0)),
  ];

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

// ============================================================
//  画图
// ============================================================

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(list: T[]): T {
  return list[randInt(0, list.length - 1)];
}

/** 画一条抗锯齿直线（简单 Bresenham，带随机点抖动） */
function drawLine(
  pixels: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: [number, number, number]
) {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;

  for (;;) {
    if (x >= 0 && x < width && y >= 0 && y < height) {
      const i = (y * width + x) * 4;
      // 线与字叠加时取较暗的一方，保证干扰线不会把字盖成一片
      const luma = pixels[i] + pixels[i + 1] + pixels[i + 2];
      if (luma > 300 || Math.random() < 0.5) {
        pixels[i] = color[0];
        pixels[i + 1] = color[1];
        pixels[i + 2] = color[2];
        pixels[i + 3] = 255;
      }
    }
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

export interface CaptchaImage {
  /** 正确答案（大写字母） */
  code: string;
  /** PNG 字节 */
  png: Uint8Array;
}

/**
 * 生成一张验证码图片
 */
export async function generateCaptchaImage(): Promise<CaptchaImage> {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);

  // 背景：浅色随机（偏蓝灰，避免纯白被简单阈值分割）
  const bg: [number, number, number] = [
    randInt(238, 250),
    randInt(240, 252),
    randInt(244, 255),
  ];
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = bg[0];
    pixels[i + 1] = bg[1];
    pixels[i + 2] = bg[2];
    pixels[i + 3] = 255;
  }

  // 背景噪点
  for (let n = 0; n < 60; n++) {
    const x = randInt(0, WIDTH - 1);
    const y = randInt(0, HEIGHT - 1);
    const i = (y * WIDTH + x) * 4;
    const shade = randInt(190, 225);
    pixels[i] = shade;
    pixels[i + 1] = shade;
    pixels[i + 2] = shade;
  }

  // 生成字符
  const chars: string[] = [];
  for (let n = 0; n < LENGTH; n++) chars.push(pick(ALPHABET));
  const code = chars.join("");

  // 字符横向均分，留出边距
  const slot = (WIDTH - 16) / LENGTH;

  chars.forEach((ch, index) => {
    const glyph = FONT[ch];
    if (!glyph) return;

    // 深色随机（保证对比度）
    const color: [number, number, number] = [
      randInt(20, 90),
      randInt(20, 90),
      randInt(40, 110),
    ];

    const glyphW = 5 * SCALE;
    const glyphH = 7 * SCALE;
    const baseX = 8 + index * slot + (slot - glyphW) / 2;
    // 垂直居中，只做很小的上下浮动（幅度过大就会显得没居中）
    const baseY = (HEIGHT - glyphH) / 2 + randInt(-3, 3);
    // 倾斜：每个字符不同角度，纯整数像素偏移，不引入模糊
    const shear = (Math.random() * 0.24 - 0.12) * SCALE;
    const yScale = SCALE;

    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] !== "1") continue;

        const x0 = Math.round(baseX + col * SCALE + shear * row);
        const y0 = Math.round(baseY + row * yScale);
        const w = SCALE;
        const h = yScale;

        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const x = x0 + dx;
            const y = y0 + dy;
            if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) continue;
            const i = (y * WIDTH + x) * 4;
            pixels[i] = color[0];
            pixels[i + 1] = color[1];
            pixels[i + 2] = color[2];
            pixels[i + 3] = 255;
          }
        }
      }
    }
  });

  // 干扰线（2~3 条，穿过整张图）
  const lineCount = randInt(2, 3);
  for (let n = 0; n < lineCount; n++) {
    const color: [number, number, number] = [
      randInt(120, 190),
      randInt(120, 190),
      randInt(120, 190),
    ];
    drawLine(
      pixels,
      WIDTH,
      HEIGHT,
      randInt(0, 20),
      randInt(0, HEIGHT - 1),
      WIDTH - randInt(0, 20),
      randInt(0, HEIGHT - 1),
      color
    );
  }

  const png = await encodePng(WIDTH, HEIGHT, pixels);
  return { code, png };
}

// ============================================================
//  签名 token（答案不下发明文存库，随 token 走 HMAC）
// ============================================================

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const normalized = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(message)
  );
  return toBase64Url(new Uint8Array(signature));
}

/** 签名验证码 token：`base64url({c,e}).签名` */
export async function signCaptcha(
  code: string,
  secret: string,
  ttlSec = 300
): Promise<string> {
  // payload 里只放过期时间：答案不进 token，否则前端 base64 一解码就能自问自答
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ e: Date.now() + ttlSec * 1000 }))
  );
  // 答案参与签名：服务端用「用户输入 + payload」重算，对不上就是错
  const signature = await hmacSign(secret, `${code.toUpperCase()}|${payload}`);
  return `${payload}.${signature}`;
}

/** 校验用户输入；过期 / 篡改 / 答案不符都返回 false */
export async function verifyCaptcha(
  token: string,
  answer: string,
  secret: string
): Promise<boolean> {
  if (!token || !answer) return false;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return false;

  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);

  // 1. 先验时效（payload 只有过期时间，不含答案）
  try {
    const data = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payload))
    ) as { e?: number };
    if (typeof data.e !== "number" || Date.now() > data.e) return false;
  } catch {
    return false;
  }

  // 2. 用「用户输入 + payload」重算签名，等于才放行
  const expected = await hmacSign(secret, `${answer.trim().toUpperCase()}|${payload}`);
  return expected === signature;
}
