/**
 * 邮件发送（Resend HTTP API）
 *
 * Cloudflare Worker 不能直连 SMTP，必须走服务商的 HTTP 接口。
 * 目前只实现 Resend，后续换服务商只需改本文件的 sendMail 实现。
 *
 * 需要的环境变量：
 *   RESEND_API_KEY  在 Resend 后台创建（re_ 开头）
 *   MAIL_FROM       已验证域名的发件地址，如 "莲花中学 <noreply@chasonwang.win>"
 */

export interface MailEnv {
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** 发件服务是否可用 */
export function isMailConfigured(env: MailEnv): boolean {
  return Boolean(env.RESEND_API_KEY && env.MAIL_FROM);
}

export interface MailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** 发送邮件；失败时抛错（调用方转成用户能看懂的提示） */
export async function sendMail(env: MailEnv, input: MailInput): Promise<void> {
  if (!isMailConfigured(env)) {
    throw new Error("MAIL_NOT_CONFIGURED");
  }

  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("[Mail] Resend 返回错误:", response.status, detail);
    throw new Error(`MAIL_SEND_FAILED_${response.status}`);
  }
}

/** 发送注册验证码邮件 */
export async function sendVerificationCode(
  env: MailEnv,
  to: string,
  code: string,
  siteName: string
): Promise<void> {
  const minutes = 10;
  await sendMail(env, {
    to,
    subject: `【${siteName}】注册验证码 ${code}`,
    text: `你的注册验证码是 ${code}，${minutes} 分钟内有效。如果不是你本人操作，请忽略本邮件。`,
    html: `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="margin:0 0 16px;font-size:18px;color:#111">${siteName} · 注册验证码</h2>
        <p style="margin:0 0 16px;color:#444;font-size:14px">你正在注册账号，验证码：</p>
        <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#1f2937;background:#f3f4f6;border-radius:8px;padding:16px;text-align:center">${code}</div>
        <p style="margin:16px 0 0;color:#888;font-size:12px">${minutes} 分钟内有效。如果不是你本人操作，请忽略本邮件。</p>
      </div>
    `,
  });
}
