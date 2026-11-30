/**
 * Better Auth 认证入口
 *
 * 前置验证（注册格式）和后处理（创建 profile、绑定设备）。
 * auth 实例由 src/auth 模块统一创建。
 *
 * 功能：
 *   - 学号注册（username 字段）+ 密码登录
 *   - 注册前验证：学号格式、验证问题、IP 频率限制
 *   - 注册成功后自动创建 user_profile（默认权限）
 *   - 登录成功后自动绑定设备
 *
 * ⚠️ 临时方案标注：
 *   - IP 注册频率限制：内存计数（rate-limit.ts）
 *   - 后续 Task 会替换为 D1 持久化
 */

import type { CloudflareEnv } from "../../auth";
import { createAuth } from "../../auth";
import { checkRateLimit } from "../../utils/rate-limit";
import { generateUUID } from "../../utils/uuid";
import { nowISO } from "../../utils/time";
import { DEFAULT_USER_PERMISSIONS } from "../../shared/permissions";
import { getSiteConfig, touchDailyLogin } from "../../db";
import siteConfig from "../../config/site.config.json";
import { generateCaptchaImage, signCaptcha, verifyCaptcha } from "../../utils/captcha";
import { isTurnstileConfigured, verifyTurnstileTokenDetailed } from "../../utils/turnstile";
import {
  consumeEmailCode,
  isValidEmail,
  issueEmailCode,
  normalizeEmail,
} from "../../utils/email-code";
import { isMailConfigured, sendVerificationCode } from "../../utils/mail";

// ============================================================
//  统一 JSON 响应
// ============================================================

function jsonResponse(
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

// ============================================================
//  注册自动创建 / 加入年级板块与班级板块
// ============================================================

async function autoJoinGradeAndClassBlocks(
  db: D1Database,
  userId: string,
  studentId: string
): Promise<void> {
  try {
    const dbConfig = await getSiteConfig(db);
    const autoBlock = dbConfig?.autoBlock ?? siteConfig.autoBlock;
    if (!autoBlock) return;

    const now = nowISO();
    const defaultMemberPerms = 4159; // BLOCK_DEFAULT_MEMBER_PERMISSIONS
    const ownerPerms = 32767; // BLOCK_OWNER_PERMISSIONS

    // 查询站长（超级管理员）作为自动创建板块的默认 owner
    const adminRow = await db
      .prepare(
        "SELECT userId FROM user_profile WHERE badge = '站长' ORDER BY createdAt ASC LIMIT 1"
      )
      .first<{ userId: string }>();
    const ownerId = adminRow?.userId ?? userId;

    // 辅助函数：确保板块存在并加入成员
    async function ensureBlockAndJoin(blockName: string, description: string) {
      if (!blockName) return;

      // 1. 查询板块是否存在
      const block = await db
        .prepare("SELECT id FROM block WHERE name = ? AND isDeleted = 0")
        .bind(blockName)
        .first<{ id: string }>();

      let blockId = block?.id;

      // 2. 不存在则创建（以站长作为 ownerId）
      if (!blockId) {
        blockId = generateUUID();
        const placeholderOwner = "__fixed__";
        await db
          .prepare(
            `INSERT INTO block (id, name, description, ownerId, createdAt)
             VALUES (?, ?, ?, ?, ?)`
          )
          .bind(blockId, blockName, description, placeholderOwner, now)
          .run();

        // 将站长（如果存在）作为 owner 角色加入 block_member
        if (adminRow?.userId) {
          await db
            .prepare(
              `INSERT OR IGNORE INTO block_member (id, blockId, userId, role, permissions, joinedAt)
               VALUES (?, ?, ?, 'owner', ?, ?)`
            )
            .bind(generateUUID(), blockId, adminRow.userId, ownerPerms, now)
            .run();
        }
      }

      // 3. 将新注册用户加入该板块成员（若已存在则忽略）
      await db
        .prepare(
          `INSERT OR IGNORE INTO block_member (id, blockId, userId, role, permissions, joinedAt)
           VALUES (?, ?, ?, 'member', ?, ?)`
        )
        .bind(generateUUID(), blockId, userId, defaultMemberPerms, now)
        .run();
    }

    // 1. 处理年级板块
    if (autoBlock.gradeEnabled) {
      const gStart = (autoBlock.gradeStart ?? 1) - 1;
      const gLen = autoBlock.gradeLength ?? 4;
      if (gStart >= 0 && studentId.length >= gStart + gLen) {
        const gradeCode = studentId.slice(gStart, gStart + gLen);
        if (/^\d+$/.test(gradeCode)) {
          const gNameFormat = autoBlock.gradeNameFormat || "{grade}级年级板";
          const gradeBlockName = gNameFormat.replace(/\{grade\}/g, gradeCode);
          await ensureBlockAndJoin(gradeBlockName, `${gradeCode}级官方年级板块`);
        }
      }
    }

    // 2. 处理班级板块
    if (autoBlock.classEnabled) {
      const gStart = (autoBlock.gradeStart ?? 1) - 1;
      const gLen = autoBlock.gradeLength ?? 4;
      const cStart = (autoBlock.classStart ?? 5) - 1;
      const cLen = autoBlock.classLength ?? 2;
      if (
        gStart >= 0 &&
        cStart >= 0 &&
        studentId.length >= Math.max(gStart + gLen, cStart + cLen)
      ) {
        const gradeCode = studentId.slice(gStart, gStart + gLen);
        const classCode = studentId.slice(cStart, cStart + cLen);
        if (/^\d+$/.test(gradeCode) && /^\d+$/.test(classCode)) {
          const cNameFormat =
            autoBlock.classNameFormat || "{grade}年级{class}班板块";
          const classBlockName = cNameFormat
            .replace(/\{grade\}/g, gradeCode)
            .replace(/\{class\}/g, classCode);
          await ensureBlockAndJoin(
            classBlockName,
            `${gradeCode}级${classCode}班官方班级板块`
          );
        }
      }
    }
  } catch (err) {
    console.error("[Auth] autoJoinGradeAndClassBlocks failed:", err);
  }
}

// ============================================================
//  解析验证问题
// ============================================================

interface RegisterQuestion {
  question: string;
  answer: string;
}

function parseRegisterQuestions(raw?: string): RegisterQuestion[] {
  if (!raw) return [];

  // 环境变量面板 / dotenv 可能保留首尾引号或空白，先清理再解析
  let text = raw.trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) ||
      (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1);
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) {
      console.error(
        "[Auth] REGISTER_QUESTIONS 解析结果不是 JSON 数组:",
        raw
      );
      return [];
    }
    // 过滤缺 question / answer 的无效项，避免返回空题 / 无效题
    return parsed.filter(
      (item): item is RegisterQuestion =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as RegisterQuestion).question === "string" &&
        (item as RegisterQuestion).question.trim() !== "" &&
        typeof (item as RegisterQuestion).answer === "string"
    );
  } catch (err) {
    // 不再静默吞掉：打印原始值与错误，方便定位配置问题
    console.error(
      "[Auth] REGISTER_QUESTIONS JSON 解析失败:",
      err,
      "raw:",
      raw
    );
    return [];
  }
}

// ============================================================
//  认证请求核心处理（/auth 与 /api/auth 两个入口共用）
// ============================================================

export async function handleAuthRequest(
  request: Request,
  env: CloudflareEnv
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  // 前端注册/登录走 email 通道（学号拼进占位邮箱），username 通道保留兼容
  const isSignUp =
    path.endsWith("/sign-up/username") || path.endsWith("/sign-up/email");
  const isSignIn =
    path.endsWith("/sign-in/username") || path.endsWith("/sign-in/email");

  // ----------------------------------------------------------
  //  注册验证问题：随机返回 2 道题（index 为原数组下标，前端提交时回传）
  // ----------------------------------------------------------
  if (request.method === "GET" && path.endsWith("/register-questions")) {
    // 临时调试日志：定位是环境变量未注入，还是 JSON 解析失败
    console.log("REGISTER_QUESTIONS raw:", env.REGISTER_QUESTIONS);
    const registerQuestions = parseRegisterQuestions(env.REGISTER_QUESTIONS);
    console.log("Parsed questions:", registerQuestions);

    // Fisher-Yates 洗牌后取前 2 道（不足 2 道时返回全部）
    const indices = registerQuestions.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const questions = indices
      .slice(0, 2)
      .filter((i) => registerQuestions[i]?.question)
      .map((i) => ({ index: i, question: registerQuestions[i].question }));

    return new Response(
      JSON.stringify({ success: true, data: { questions } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  // ----------------------------------------------------------
  //  人机校验方式：配置了 Turnstile 就用 Turnstile，否则用自建图形码
  //    自建：PNG 图片 + 签名 token（答案在 token 里，不落库）
  //    Turnstile：只返回 siteKey，由前端渲染官方组件
  // ----------------------------------------------------------
  if (request.method === "GET" && path.endsWith("/captcha")) {
    if (isTurnstileConfigured(env)) {
      return jsonResponse(200, {
        success: true,
        data: { mode: "turnstile", siteKey: env.TURNSTILE_SITE_KEY },
      });
    }

    const secret = env.ENCRYPTION_KEY;
    if (!secret) {
      return jsonResponse(500, {
        success: false,
        error: {
          code: "CAPTCHA_NOT_CONFIGURED",
          message: "服务端缺少 ENCRYPTION_KEY，图形验证码不可用",
        },
      });
    }

    const { code, png } = await generateCaptchaImage();
    const token = await signCaptcha(code, secret);

    let binary = "";
    for (let i = 0; i < png.length; i++) binary += String.fromCharCode(png[i]);

    return jsonResponse(200, {
      success: true,
      data: { mode: "image", token, image: `data:image/png;base64,${btoa(binary)}` },
    });
  }

  // ----------------------------------------------------------
  //  人机校验统一入口：两种模式共用一套判定逻辑
  //    返回失败原因，便于前端提示与线上排查
  // ----------------------------------------------------------
  const verifyHumanProof = async (
    body: Record<string, unknown> | null,
    ip: string
  ): Promise<{ ok: boolean; detail?: string }> => {
    if (isTurnstileConfigured(env)) {
      const result = await verifyTurnstileTokenDetailed(
        env,
        (body?.turnstileToken as string) ?? "",
        ip
      );
      if (result.ok) return { ok: true };
      const codes = result.codes?.length ? `: ${result.codes.join(",")}` : "";
      const status = result.status ? ` HTTP ${result.status}` : "";
      return { ok: false, detail: `${result.reason ?? "UNKNOWN"}${status}${codes}` };
    }

    const secret = env.ENCRYPTION_KEY;
    if (!secret) return { ok: false, detail: "NO_ENCRYPTION_KEY" };
    const ok = await verifyCaptcha(
      (body?.captchaToken as string) ?? "",
      (body?.captchaAnswer as string) ?? "",
      secret
    );
    return ok ? { ok: true } : { ok: false, detail: "IMAGE_CAPTCHA_INVALID" };
  };

  // ----------------------------------------------------------
  //  邮箱验证码：发送（必须先过图形验证码）
  // ----------------------------------------------------------
  if (request.method === "POST" && path.endsWith("/email-code/send")) {
    const body = (await request.clone().json().catch(() => null)) as
      | Record<string, unknown>
      | null;

    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";

    // 1. 人机校验（已配 Turnstile 走 Turnstile，否则走自建图形码）
    const proof = await verifyHumanProof(body, ip);
    if (!proof.ok) {
      return jsonResponse(400, {
        success: false,
        error: {
          code: "CAPTCHA_INVALID",
          message: isTurnstileConfigured(env)
            ? "人机校验未通过，请重新勾选后再试"
            : "图形验证码不正确或已过期，请重新输入",
          // 技术细节仅用于排查，前端不展示
          detail: proof.detail,
        },
      });
    }

    // 2. 邮箱格式
    const email = normalizeEmail((body?.email as string) ?? "");
    if (!isValidEmail(email)) {
      return jsonResponse(400, {
        success: false,
        error: { code: "INVALID_EMAIL", message: "邮箱格式不对，请检查" },
      });
    }

    // 3. 发信服务是否就绪
    if (!isMailConfigured(env)) {
      return jsonResponse(500, {
        success: false,
        error: {
          code: "MAIL_NOT_CONFIGURED",
          message: "邮件服务未配置，暂时无法发送验证码，请联系站长",
        },
      });
    }

    // 4. 邮箱是否已被绑定
    const bound = await env.DB
      .prepare("SELECT userId FROM user_email WHERE email = ?")
      .bind(email)
      .first<{ userId: string }>();
    if (bound) {
      return jsonResponse(400, {
        success: false,
        error: { code: "EMAIL_ALREADY_BOUND", message: "这个邮箱已经绑定过账号了" },
      });
    }

    // 5. 限流 + 入库
    const issued = await issueEmailCode(env.DB, email, ip);
    if (!issued.ok) {
      if (issued.reason === "COOLDOWN") {
        const retryAfter = issued.retryAfter ?? 60;
        return jsonResponse(
          429,
          {
            success: false,
            error: { code: "COOLDOWN", message: `请 ${retryAfter} 秒后再发送` },
            retryAfter,
          },
          { "Retry-After": String(retryAfter) }
        );
      }
      if (issued.reason === "RATE_LIMITED") {
        return jsonResponse(429, {
          success: false,
          error: { code: "RATE_LIMITED", message: "发送太频繁了，过一会儿再试" },
        });
      }
      return jsonResponse(500, {
        success: false,
        error: { code: "DB_ERROR", message: "验证码保存失败，请稍后重试" },
      });
    }

    // 6. 发信；失败则清掉刚写入的码，别让用户被 60 秒冷却卡住
    const dbConfig = await getSiteConfig(env.DB);
    const siteName = dbConfig?.siteName ?? siteConfig.siteName;
    try {
      await sendVerificationCode(env, email, issued.code, siteName);
    } catch (err) {
      console.error("[Auth] 发送验证码邮件失败:", err);
      await env.DB
        .prepare("DELETE FROM email_verification WHERE email = ?")
        .bind(email)
        .run();

      // 区分「收件地址被服务商拒绝」和「服务本身异常」，给出可操作的提示
      const detail = err instanceof Error ? err.message : "";
      let message = "验证码邮件发送失败，请稍后重试或联系站长";
      if (detail.includes("422")) {
        message = "这个邮箱地址不被邮件服务接受（可能是临时邮箱或无效域名），请换一个常用邮箱";
      } else if (detail.includes("401") || detail.includes("403")) {
        message = "邮件服务鉴权异常，请联系站长处理";
      } else if (detail.includes("429")) {
        message = "邮件发送过于频繁，请过一会儿再试";
      }

      return jsonResponse(502, {
        success: false,
        error: { code: "MAIL_SEND_FAILED", message },
      });
    }

    return jsonResponse(200, { success: true, data: { cooldown: 60 } });
  }

  // ----------------------------------------------------------
  //  登录：强制图形验证码（在 Better Auth 处理前拦截）
  //
  //  固定用自建图片码，不跟随全站的 Turnstile 开关 ——
  //  登录页只有账号密码两栏，加勾选组件反而要多一跳。
  //  失败直接 400，凭据不会被送到 Better Auth。
  // ----------------------------------------------------------
  if (isSignIn && request.method === "POST") {
    const body = (await request.clone().json().catch(() => null)) as
      | Record<string, unknown>
      | null;
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";

    // 顺带挡住密码爆破：同 IP 每分钟最多 10 次登录尝试
    const loginRate = checkRateLimit(ip, "login", 60, 10);
    if (loginRate.limited) {
      return jsonResponse(
        429,
        {
          success: false,
          error: { code: "RATE_LIMITED", message: "尝试太频繁了，请一分钟后再试" },
          retryAfter: loginRate.retryAfter,
        },
        { "Retry-After": String(loginRate.retryAfter) }
      );
    }

    const secret = env.ENCRYPTION_KEY;
    if (secret) {
      const ok = await verifyCaptcha(
        (body?.captchaToken as string) ?? "",
        (body?.captchaAnswer as string) ?? "",
        secret
      );
      if (!ok) {
        return jsonResponse(400, {
          success: false,
          error: {
            code: "CAPTCHA_INVALID",
            message: "图形验证码不正确或已过期，请重新输入",
          },
        });
      }
    }
  }

  // ----------------------------------------------------------
  //  注册：前置验证（在 Better Auth 处理前拦截）
  // ----------------------------------------------------------
  if (isSignUp) {
    const body = await request.clone().json().catch(() => null) as Record<string, unknown> | null;

    if (body) {
      // email 通道时学号存放在邮箱前缀（学号@rippling.local）
      const emailValue = (body.email as string) ?? "";
      const username = (body.username as string) ?? emailValue.split("@")[0];
      const password = (body.password as string) ?? "";
      const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";

      // 用数据库里的站点配置（管理员可能在后台改过学号规则 / 提示语），
      // 只有 D1 没有配置时才回退静态模板
      const dbConfig = await getSiteConfig(env.DB);
      const activeConfig = dbConfig ?? siteConfig;
      const studentIdRegex = new RegExp(activeConfig.studentIdPattern);
      const registerQuestions = parseRegisterQuestions(env.REGISTER_QUESTIONS);

      // 1. 学号格式验证（superadmin 学号 00000000 不匹配正则，无法通过普通注册）
      if (!studentIdRegex.test(username)) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "INVALID_STUDENT_ID",
              message: `学号格式不对 —— ${activeConfig.studentIdHint}`,
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      // 2. 密码最小长度
      if (password.length < 8) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "VALIDATION_ERROR", message: "密码至少 8 位" },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      // 3. 验证问题：配置了 >= 2 道题时强制校验（前端必须提交下标与答案）
      //    缺失 / 下标越界 / 答案不匹配一律返回 400，不允许跳过验证
      if (registerQuestions.length >= 2) {
        const q1 = Number(body.questionIndex1);
        const q2 = Number(body.questionIndex2);
        const a1 = (body.answer1 as string) ?? "";
        const a2 = (body.answer2 as string) ?? "";

        const fieldsMissing =
          body.questionIndex1 === undefined ||
          body.questionIndex2 === undefined ||
          body.answer1 === undefined ||
          body.answer2 === undefined;

        if (fieldsMissing || !a1.trim() || !a2.trim()) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { code: "MISSING_ANSWERS", message: "两个验证问题都要回答" },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }

        if (
          isNaN(q1) || isNaN(q2) ||
          !Number.isInteger(q1) || !Number.isInteger(q2) ||
          q1 < 0 || q1 >= registerQuestions.length ||
          q2 < 0 || q2 >= registerQuestions.length ||
          q1 === q2
        ) {
          return new Response(
            JSON.stringify({
              success: false,
              error: {
                code: "STALE_QUESTIONS",
                message: "验证问题已失效，刷新页面重新获取题目",
              },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }

        if (
          a1.trim() !== registerQuestions[q1].answer ||
          a2.trim() !== registerQuestions[q2].answer
        ) {
          return new Response(
            JSON.stringify({
              success: false,
              error: {
                code: "WRONG_ANSWERS",
                message: "验证问题答案不对（答案区分大小写，注意不要多打空格）",
              },
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
      }

      // 4. IP 注册频率限制（每小时 3 次）⚠️ 临时方案：内存计数
      const rateResult = checkRateLimit(ip, "register", 3600, 3);
      if (rateResult.limited) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "RATE_LIMITED", message: "注册过于频繁，请稍后再试" },
            retryAfter: rateResult.retryAfter,
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": String(rateResult.retryAfter),
            },
          }
        );
      }

      // 5. 邮箱：必须绑定 + 验证码（含邮箱/学号唯一性预检，避免白烧一次验证码）
      const bindEmail = normalizeEmail((body.bindEmail as string) ?? "");
      const emailCode = ((body.emailCode as string) ?? "").trim();

      if (!bindEmail) {
        return jsonResponse(400, {
          success: false,
          error: { code: "EMAIL_REQUIRED", message: "请填写邮箱并完成邮箱验证" },
        });
      }

      if (!isValidEmail(bindEmail)) {
        return jsonResponse(400, {
          success: false,
          error: { code: "INVALID_EMAIL", message: "邮箱格式不对，请检查" },
        });
      }

      if (!/^\d{6}$/.test(emailCode)) {
        return jsonResponse(400, {
          success: false,
          error: { code: "EMAIL_CODE_REQUIRED", message: "请填写邮箱收到的 6 位验证码" },
        });
      }

      // 邮箱已被占用
      const bound = await env.DB
        .prepare("SELECT userId FROM user_email WHERE email = ?")
        .bind(bindEmail)
        .first<{ userId: string }>();

      if (bound) {
        return jsonResponse(400, {
          success: false,
          error: { code: "EMAIL_ALREADY_BOUND", message: "这个邮箱已经绑定过账号了" },
        });
      }

      // 学号已被注册（Better Auth 也会拦，这里提前拦，避免验证码被白白消耗）
      const existed = await env.DB
        .prepare("SELECT id FROM user WHERE email = ?")
        .bind(`${username}@rippling.local`)
        .first<{ id: string }>();

      if (existed) {
        return jsonResponse(400, {
          success: false,
          error: { code: "USER_ALREADY_EXISTS", message: "这个学号已经注册过了，直接登录就行" },
        });
      }

      // 6. 校验邮箱验证码（成功后服务端即删除，防重放）
      const emailVerified = await consumeEmailCode(env.DB, bindEmail, emailCode);
      if (!emailVerified) {
        return jsonResponse(400, {
          success: false,
          error: {
            code: "EMAIL_CODE_INVALID",
            message: "邮箱验证码不正确或已过期，请重新获取",
          },
        });
      }
    }
  }

  // ----------------------------------------------------------
  //  交给 Better Auth 处理
  // ----------------------------------------------------------
  const auth = createAuth(env);
  const response = await auth.handler(request);

  // ----------------------------------------------------------
  //  注册成功后：创建 user_profile（后处理）
  // ----------------------------------------------------------
  if (isSignUp && response.status < 300) {
    try {
      const body = await request.clone().json().catch(() => null) as Record<string, unknown> | null;
      const data = (await response.clone().json()) as { user?: { id?: string } };
      const userId = data?.user?.id;

      if (userId) {
        // 用户昵称：优先使用 body.name，为空则用学号作为默认昵称
        // email 通道时学号存放在邮箱前缀
        const username =
          (body?.username as string) ??
          (((body?.email as string) ?? "").split("@")[0]);
        const name = (body?.name as string) ?? "";
        const userDisplayName = name.trim() || username;

        const now = nowISO();
        await env.DB
          .prepare(
            `INSERT INTO user_profile (id, userId, studentId, username, permissions, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            generateUUID(),
            userId,
            username,
            userDisplayName,
            siteConfig.defaultPermissions,
            now,
            now
          )
          .run();

        // 绑定注册时验证过的真实邮箱（user.email 仍是占位邮箱，真实邮箱单独存）
        const bindEmail = normalizeEmail((body?.bindEmail as string) ?? "");
        if (bindEmail && isValidEmail(bindEmail)) {
          await env.DB
            .prepare(
              `INSERT INTO user_email (userId, email, verifiedAt, createdAt)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(userId) DO UPDATE SET email = excluded.email, verifiedAt = excluded.verifiedAt`
            )
            .bind(userId, bindEmail, now, now)
            .run();
        }

        // 自动创建 / 加入年级板块与班级板块
        await autoJoinGradeAndClassBlocks(env.DB, userId, username);
      }
    } catch (err) {
      console.error("[Auth] Failed to create user_profile after sign-up:", err);
    }
  }

  // ----------------------------------------------------------
  //  登录成功后：绑定设备
  // ----------------------------------------------------------
  if (isSignIn && response.status < 300) {
    try {
      const data = (await response.clone().json()) as { user?: { id?: string } };
      const userId = data?.user?.id;
      if (userId) {
        // 从请求 Header 读取设备 ID，无则生成新的
        let deviceId = request.headers.get("X-Device-ID");
        if (!deviceId) {
          deviceId = generateUUID();
        }

        const now = nowISO();

        // 写入 / 更新 user_device 表
        await env.DB
          .prepare(
            `INSERT INTO user_device (id, userId, deviceId, isMainDevice, lastLoginAt, createdAt)
             VALUES (?, ?, ?, 0, ?, ?)
             ON CONFLICT(userId, deviceId) DO UPDATE SET lastLoginAt = ?`
          )
          .bind(generateUUID(), userId, deviceId, now, now, now)
          .run();

        // 活跃度：每日首次登录 +1（同日重复登录不会加分）
        await touchDailyLogin(env.DB, userId);
      }
    } catch (err) {
      console.error("[Auth] Failed to bind device after sign-in:", err);
    }
  }

  return response;
}

// ============================================================
//  onRequest：Cloudflare Pages Functions 入口
// ============================================================

export const onRequest: PagesFunction<CloudflareEnv> = (context) =>
  handleAuthRequest(context.request, context.env);
