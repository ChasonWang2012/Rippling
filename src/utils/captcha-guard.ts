/**
 * 业务接口的图形验证码校验
 *
 * 发帖 / 回帖需要用图片验证码挡一下脚本刷屏，
 * token 由 GET /api/captcha/image 签发（HMAC 签名，5 分钟有效）。
 *
 * 约定：
 *   - 未配置 ENCRYPTION_KEY 时放行（否则站点会直接不可用），并打日志提醒
 *   - 校验失败统一返回 400 CAPTCHA_INVALID
 */

import { verifyCaptcha } from "./captcha";

/** 校验失败时返回给前端的错误体 */
export const CAPTCHA_INVALID = {
  code: "CAPTCHA_INVALID",
  message: "图形验证码不正确，请重新输入",
  statusCode: 400,
} as const;

/**
 * 校验请求体里的图形验证码
 *
 * @returns true 通过；false 需要调用方返回 CAPTCHA_INVALID
 */
export async function checkImageCaptcha(
  env: { ENCRYPTION_KEY?: string },
  body: Record<string, unknown>
): Promise<boolean> {
  const secret = env.ENCRYPTION_KEY;
  if (!secret) {
    console.warn("[captcha] 未配置 ENCRYPTION_KEY，本次跳过图形验证码校验");
    return true;
  }

  const token = (body.captchaToken as string) ?? "";
  const answer = (body.captchaAnswer as string) ?? "";
  if (!token || !answer) return false;

  return verifyCaptcha(token, answer, secret);
}
