/**
 * 图形验证码 API（业务侧）
 *
 * 与注册用的 /api/auth/captcha 区别：
 *   注册接口在配置了 Turnstile 时会切成官方组件，
 *   而发帖 / 回帖要求的是**图片字母验证码**，所以这里强制走图片模式。
 *
 * 路由表（挂载前缀 /api/captcha）：
 *   GET /config 是否启用 Turnstile（工单页用）
 *   GET /image  生成一张 5 位字母验证码，返回 { token, image }
 */

import { Hono } from "hono";
import type { CloudflareEnv } from "../auth";
import type { AppContextVars } from "../middleware/auth";
import { generateCaptchaImage, signCaptcha } from "../utils/captcha";
import { isTurnstileConfigured } from "../utils/turnstile";
import { INTERNAL_ERROR } from "../utils/errors";

type E = { Bindings: CloudflareEnv; Variables: AppContextVars };

const captchaRoutes = new Hono<E>();

/**
 * 验证码配置（公开）
 *
 * 工单页据此决定是否渲染 Cloudflare Turnstile；
 * 图片验证码走 /image，不受这里影响。
 */
captchaRoutes.get("/config", (c) => {
  const enabled = isTurnstileConfigured(c.env);
  return c.json({
    success: true,
    data: {
      turnstile: {
        enabled,
        siteKey: enabled ? (c.env.TURNSTILE_SITE_KEY as string) : "",
      },
    },
  });
});

captchaRoutes.get("/image", async (c) => {
  const secret = c.env.ENCRYPTION_KEY;
  if (!secret) {
    return c.json(
      {
        success: false,
        error: {
          code: "CAPTCHA_NOT_CONFIGURED",
          message: "服务端缺少 ENCRYPTION_KEY，图形验证码不可用",
        },
      },
      500
    );
  }

  try {
    const { code, png } = await generateCaptchaImage();
    const token = await signCaptcha(code, secret);

    let binary = "";
    for (let i = 0; i < png.length; i += 1) binary += String.fromCharCode(png[i]);

    // 验证码必须每次现取，不能进任何缓存
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return c.json({
      success: true,
      data: { token, image: `data:image/png;base64,${btoa(binary)}` },
    });
  } catch (err) {
    console.error("[captcha] 生成失败:", err);
    return c.json(
      { success: false, error: { code: INTERNAL_ERROR.code, message: "验证码生成失败" } },
      INTERNAL_ERROR.statusCode as any
    );
  }
});

export default captchaRoutes;
