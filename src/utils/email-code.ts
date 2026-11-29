/**
 * 邮箱验证码：下发与校验
 *
 * 只存 SHA-256 哈希，不存明文；10 分钟过期、最多试 5 次、同邮箱 60 秒冷却、
 * 同 IP 每小时 10 次。校验成功后立即删除该邮箱的所有验证码，防重放。
 */

import { generateUUID } from "./uuid";
import { nowISO } from "./time";

/** 验证码有效期 */
const CODE_TTL_MS = 10 * 60 * 1000;
/** 同邮箱重新发送的冷却时间 */
const RESEND_COOLDOWN_MS = 60 * 1000;
/** 单个验证码最多尝试次数 */
const MAX_ATTEMPTS = 5;
/** 同 IP 每小时最多发送次数 */
const IP_HOURLY_LIMIT = 10;

/** 邮箱统一小写去空格，避免 A@x.com / a@x.com 发两次 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 邮箱格式校验（够用即可，最终以能否收到邮件为准） */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** 6 位数字验证码（crypto 随机，非 Math.random） */
function randomCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % 1000000).padStart(6, "0");
}

async function hashCode(email: string, code: string): Promise<string> {
  const data = new TextEncoder().encode(`${email}|${code}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export type IssueResult =
  | { ok: true; code: string }
  | { ok: false; reason: "COOLDOWN" | "RATE_LIMITED" | "DB_ERROR"; retryAfter?: number };

/**
 * 下发验证码（写库）
 *
 * 注意：调用方需先校验图形验证码，本函数只管邮箱维度的限流与入库。
 */
export async function issueEmailCode(
  db: D1Database,
  rawEmail: string,
  ip: string
): Promise<IssueResult> {
  const email = normalizeEmail(rawEmail);
  const now = Date.now();

  try {
    // 1. 同邮箱冷却
    const last = await db
      .prepare(
        "SELECT createdAt FROM email_verification WHERE email = ? ORDER BY createdAt DESC LIMIT 1"
      )
      .bind(email)
      .first<{ createdAt: string }>();

    if (last) {
      const elapsed = now - Date.parse(last.createdAt);
      if (elapsed >= 0 && elapsed < RESEND_COOLDOWN_MS) {
        return {
          ok: false,
          reason: "COOLDOWN",
          retryAfter: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000),
        };
      }
    }

    // 2. 同 IP 每小时上限
    const hourAgo = new Date(now - 3600 * 1000).toISOString();
    const ipCount = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM email_verification WHERE ip = ? AND createdAt > ?"
      )
      .bind(ip, hourAgo)
      .first<{ n: number }>();

    if ((ipCount?.n ?? 0) >= IP_HOURLY_LIMIT) {
      return { ok: false, reason: "RATE_LIMITED" };
    }

    // 3. 顺手清掉该邮箱的过期记录
    await db
      .prepare("DELETE FROM email_verification WHERE email = ? AND expiresAt < ?")
      .bind(email, nowISO())
      .run();

    // 4. 入库
    const code = randomCode();
    await db
      .prepare(
        `INSERT INTO email_verification (id, email, codeHash, attempts, expiresAt, createdAt, ip)
         VALUES (?, ?, ?, 0, ?, ?, ?)`
      )
      .bind(
        generateUUID(),
        email,
        await hashCode(email, code),
        new Date(now + CODE_TTL_MS).toISOString(),
        nowISO(),
        ip
      )
      .run();

    return { ok: true, code };
  } catch (err) {
    console.error("[EmailCode] 下发失败:", err);
    return { ok: false, reason: "DB_ERROR" };
  }
}

/**
 * 校验验证码（成功后删除该邮箱全部验证码）
 */
export async function consumeEmailCode(
  db: D1Database,
  rawEmail: string,
  inputCode: string
): Promise<boolean> {
  const email = normalizeEmail(rawEmail);
  const code = inputCode.trim();
  if (!/^\d{6}$/.test(code)) return false;

  const row = await db
    .prepare(
      "SELECT id, codeHash, attempts, expiresAt FROM email_verification WHERE email = ? ORDER BY createdAt DESC LIMIT 1"
    )
    .bind(email)
    .first<{ id: string; codeHash: string; attempts: number; expiresAt: string }>();

  if (!row) return false;
  if (Date.parse(row.expiresAt) < Date.now()) return false;
  if (row.attempts >= MAX_ATTEMPTS) return false;

  const expected = await hashCode(email, code);
  if (expected !== row.codeHash) {
    await db
      .prepare("UPDATE email_verification SET attempts = attempts + 1 WHERE id = ?")
      .bind(row.id)
      .run();
    return false;
  }

  // 一次性：删掉该邮箱所有验证码
  await db
    .prepare("DELETE FROM email_verification WHERE email = ?")
    .bind(email)
    .run();
  return true;
}
