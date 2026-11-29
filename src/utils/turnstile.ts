/**
 * Cloudflare Turnstile 人机校验（第三方方案）
 *
 * 这是一个「渐进增强」：只要同时配置了 TURNSTILE_SITE_KEY 和
 * TURNSTILE_SECRET_KEY，前后端就自动从自建图形验证码切换到 Turnstile；
 * 没配置时继续用自建 PNG 验证码，不影响任何现有流程。
 *
 * 选它的原因（本机实测）：
 *   challenges.cloudflare.com  ≈ 0.7s 可达
 *   js.hcaptcha.com            ≈ 5.5s 可达（太慢）
 *   www.google.com/recaptcha   不可达（000）
 * 并且它对用户是无感的：多数情况下不用辨认字母，勾一下就过。
 *
 * 变量：
 *   TURNSTILE_SITE_KEY    公开值，前端渲染用（写在 vars 里即可）
 *   TURNSTILE_SECRET_KEY  私密值，必须用 wrangler secret put 写入
 */

export interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}

const SITEVERIFY_ENDPOINT = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** 是否已启用 Turnstile（两个 key 缺一不可） */
export function isTurnstileConfigured(env: TurnstileEnv): boolean {
  return Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
}

export interface TurnstileCheck {
  ok: boolean;
  /** 失败分类，便于排查 */
  reason?:
    | "NOT_CONFIGURED"
    | "MISSING_TOKEN"
    | "NETWORK_ERROR"
    | "HTTP_ERROR"
    | "REJECTED";
  /** Cloudflare 返回的 error-codes */
  codes?: string[];
  /** HTTP 状态（HTTP_ERROR 时） */
  status?: number;
}

/**
 * 校验前端拿到的 Turnstile token
 *
 * token 一次性、5 分钟有效，由 Cloudflare 签发，服务端只能向官方站点验证。
 * 验证失败一律返回 false（不向上抛错，避免把校验异常变成 500 暴露细节）。
 */
export async function verifyTurnstileToken(
  env: TurnstileEnv,
  token: string,
  remoteIp?: string
): Promise<boolean> {
  const result = await verifyTurnstileTokenDetailed(env, token, remoteIp);
  return result.ok;
}

/** 带失败原因版本的校验（用于定位问题） */
export async function verifyTurnstileTokenDetailed(
  env: TurnstileEnv,
  token: string,
  remoteIp?: string
): Promise<TurnstileCheck> {
  if (!isTurnstileConfigured(env)) return { ok: false, reason: "NOT_CONFIGURED" };
  if (!token || token.length > 4096) return { ok: false, reason: "MISSING_TOKEN" };

  const form = new URLSearchParams();
  form.set("secret", env.TURNSTILE_SECRET_KEY as string);
  form.set("response", token);
  // 不传 remoteip：Turnstile 会对它做一致性校验，一旦 Worker 侧看到的
  // 访客 IP 与签发 token 时的 IP 不一致（代理 / 双栈出口），就会直接判失败。
  // 省略该参数不影响安全性（token 本身一次性且与 widget 绑定）。
  void remoteIp;

  try {
    const response = await fetch(SITEVERIFY_ENDPOINT, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      console.error("[Turnstile] siteverify HTTP", response.status);
      return { ok: false, reason: "HTTP_ERROR", status: response.status };
    }

    const result = (await response.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };

    if (result.success !== true) {
      const codes = result["error-codes"] ?? [];
      console.warn("[Turnstile] 校验未通过:", codes);
      return { ok: false, reason: "REJECTED", codes };
    }

    return { ok: true };
  } catch (error) {
    console.error("[Turnstile] 校验请求异常:", error);
    return { ok: false, reason: "NETWORK_ERROR" };
  }
}
