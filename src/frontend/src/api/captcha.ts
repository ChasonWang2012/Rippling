/**
 * 图形验证码 API（/api/captcha）
 *
 * 发帖 / 回帖用：固定走图片字母验证码，与注册页的 Turnstile 无关。
 */

import { apiGet } from "./client";

/** 一张验证码：token 随表单提交，image 是 data URL */
export interface ImageCaptchaData {
  token: string;
  image: string;
}

/** 取一张新验证码（每次都不同，禁止缓存） */
export function getImageCaptcha(): Promise<ImageCaptchaData> {
  return apiGet<ImageCaptchaData>("/api/captcha/image", { silentError: true });
}

/** 验证码配置（工单页用 Turnstile） */
export interface CaptchaConfig {
  turnstile: { enabled: boolean; siteKey: string };
}

export function getCaptchaConfig(): Promise<CaptchaConfig> {
  return apiGet<CaptchaConfig>("/api/captcha/config", { silentError: true });
}
