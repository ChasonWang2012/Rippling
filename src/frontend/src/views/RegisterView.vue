<!--
  注册页 — 用户名 + 学号 + 密码

  学号格式由站点配置的 studentIdPattern 校验（默认 ^20\d{6}$）。
  注册成功后 Better Auth 自动登录，刷新会话跳回来源页。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  getCaptcha,
  getRegisterQuestions,
  sendEmailCode,
  signUp,
  type RegisterQuestionItem,
  type SignUpInput,
} from "../api/auth";
import { useAuthStore } from "../stores/auth";
import { useThemeStore } from "../stores/theme";
import { showToast } from "../utils/toast";

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const theme = useThemeStore();

const username = ref("");
const studentId = ref("");
const password = ref("");
const confirmPassword = ref("");
const submitting = ref(false);

/** 绑定的真实邮箱 + 验证码 */
const bindEmail = ref("");
const emailCode = ref("");
/** 人机校验：image = 自建图形码；turnstile = Cloudflare 官方组件 */
const captchaMode = ref<"image" | "turnstile">("image");
const captchaImage = ref("");
const captchaToken = ref("");
const captchaAnswer = ref("");
const turnstileSiteKey = ref("");
const turnstileToken = ref("");
const turnstileBox = ref<HTMLElement | null>(null);
let turnstileWidgetId: string | undefined;
const sendingCode = ref(false);
const cooldown = ref(0);
let cooldownTimer: ReturnType<typeof setInterval> | undefined;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** 懒加载 Turnstile 脚本（只在服务端启用 Turnstile 时才请求） */
function loadTurnstileScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as { turnstile?: { render: unknown } };
    if (w.turnstile) return resolve();

    const existing = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("TURNSTILE_LOAD_FAILED")));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.turnstile = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("TURNSTILE_LOAD_FAILED"));
    document.head.appendChild(script);
  });
}

/** 渲染 Turnstile 组件（每次重置都会重新渲染，token 一次性） */
async function renderTurnstile(): Promise<void> {
  if (!turnstileBox.value || !turnstileSiteKey.value) return;

  try {
    await loadTurnstileScript();
  } catch {
    showToast("人机校验组件加载失败，请检查网络后刷新页面", "error");
    return;
  }

  const ts = (window as unknown as {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      remove: (id: string) => void;
    };
  }).turnstile;
  if (!ts) return;

  if (turnstileWidgetId) {
    try {
      ts.remove(turnstileWidgetId);
    } catch {
      // 组件已卸载时忽略
    }
    turnstileWidgetId = undefined;
  }

  turnstileBox.value.innerHTML = "";
  turnstileToken.value = "";
  turnstileWidgetId = ts.render(turnstileBox.value, {
    sitekey: turnstileSiteKey.value,
    theme: "auto",
    callback: (token: string) => {
      turnstileToken.value = token;
    },
    "expired-callback": () => {
      turnstileToken.value = "";
    },
    "error-callback": () => {
      turnstileToken.value = "";
    },
  });
}

/** 拉取人机校验配置（图片模式每次都是新图；Turnstile 模式渲染组件） */
async function loadCaptcha(): Promise<void> {
  captchaAnswer.value = "";
  turnstileToken.value = "";
  try {
    const data = await getCaptcha();
    captchaMode.value = data.mode;

    if (data.mode === "image") {
      captchaToken.value = data.token;
      captchaImage.value = data.image;
    } else {
      captchaImage.value = "";
      captchaToken.value = "";
      turnstileSiteKey.value = data.siteKey;
      await nextTick();
      await renderTurnstile();
    }
  } catch {
    captchaImage.value = "";
  }
}

function startCooldown(seconds: number): void {
  cooldown.value = seconds;
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    cooldown.value -= 1;
    if (cooldown.value <= 0 && cooldownTimer) clearInterval(cooldownTimer);
  }, 1000);
}

/** 发送邮箱验证码：必须先通过人机校验 */
async function handleSendCode(): Promise<void> {
  if (sendingCode.value || cooldown.value > 0) return;

  if (!EMAIL_RE.test(bindEmail.value.trim())) {
    return showToast("请填写正确的邮箱", "error");
  }
  if (captchaMode.value === "turnstile") {
    if (!turnstileToken.value) return showToast("请先完成人机校验", "error");
  } else if (!captchaAnswer.value.trim()) {
    return showToast("请先填写图形验证码", "error");
  }

  sendingCode.value = true;
  try {
    await sendEmailCode({
      email: bindEmail.value.trim(),
      captchaToken: captchaMode.value === "image" ? captchaToken.value : undefined,
      captchaAnswer:
        captchaMode.value === "image" ? captchaAnswer.value.trim() : undefined,
      turnstileToken:
        captchaMode.value === "turnstile" ? turnstileToken.value : undefined,
    });
    showToast("验证码已发送，请查收邮件（没收到先看垃圾箱）", "success");
    startCooldown(60);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "验证码发送失败", "error");
  } finally {
    sendingCode.value = false;
    // 一次性凭证：发完就重置，避免被复用
    await loadCaptcha();
  }
}

/** 注册验证问题（随机 2 道；未配置 / 获取失败时为空数组，不显示问题区） */
const questions = ref<RegisterQuestionItem[]>([]);
/** 两道题的答案输入 */
const answers = ref(["", ""]);
/** 是否已获取到 2 道验证问题 */
const needQuestions = computed(() => questions.value.length >= 2);

onMounted(async () => {
  await loadCaptcha();
  try {
    questions.value = await getRegisterQuestions();
  } catch {
    // 获取失败不阻塞注册：不展示问题区
    questions.value = [];
  }
});

onBeforeUnmount(() => {
  if (cooldownTimer) clearInterval(cooldownTimer);
});

/** 学号格式提示（来自站点配置） */
const studentIdHint = computed(
  () => theme.config?.studentIdHint ?? "格式：20 开头 + 6 位数字"
);

/** 学号校验正则（来自站点配置，编译失败时回退默认） */
const studentIdPattern = computed(() => {
  try {
    return new RegExp(theme.config?.studentIdPattern ?? "^20\\d{6}$");
  } catch {
    return /^20\d{6}$/;
  }
});

/** 提交注册 */
async function handleSubmit(): Promise<void> {
  if (submitting.value) return;

  if (!username.value.trim()) return showToast("请输入用户名", "error");
  if (!studentIdPattern.value.test(studentId.value.trim())) {
    return showToast(`学号格式不正确（${studentIdHint.value}）`, "error");
  }
  if (password.value.length < 8) return showToast("密码至少 8 位", "error");
  if (password.value !== confirmPassword.value) return showToast("两次密码不一致", "error");
  if (!EMAIL_RE.test(bindEmail.value.trim())) return showToast("请填写正确的邮箱", "error");
  if (!/^\d{6}$/.test(emailCode.value.trim())) return showToast("请填写邮箱收到的 6 位验证码", "error");

  // 后端配置了验证问题时，两道答案必填
  if (needQuestions.value) {
    if (!answers.value[0].trim() || !answers.value[1].trim()) {
      return showToast("请回答验证问题", "error");
    }
  }

  const payload: SignUpInput = {
    name: username.value.trim(),
    email: studentId.value.trim(),
    password: password.value,
    bindEmail: bindEmail.value.trim(),
    emailCode: emailCode.value.trim(),
  };

  // 携带验证问题下标与答案（index 为题目在原数组中的下标）
  if (needQuestions.value) {
    payload.questionIndex1 = questions.value[0].index;
    payload.questionIndex2 = questions.value[1].index;
    payload.answer1 = answers.value[0].trim();
    payload.answer2 = answers.value[1].trim();
  }

  submitting.value = true;
  try {
    await signUp(payload);
    await auth.fetchSession();
    showToast("注册成功", "success");

    const redirect = route.query.redirect as string | undefined;
    router.replace(redirect && redirect.startsWith("/") ? redirect : "/");
  } catch (err) {
    const message = err instanceof Error ? err.message : "注册失败";
    showToast(message, "error");
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="mx-auto flex min-h-screen min-h-dvh w-full max-w-app flex-col justify-center px-6 py-10">
    <h1 class="mb-6 text-center text-2xl font-bold text-primary">注册</h1>

    <form class="space-y-4" @submit.prevent="handleSubmit">
      <div>
        <label for="username" class="mb-1 block text-sm text-ink-soft">用户名</label>
        <input
          id="username"
          v-model="username"
          type="text"
          autocomplete="nickname"
          class="input-base"
          placeholder="你的昵称"
        />
      </div>

      <div>
        <label for="reg-student-id" class="mb-1 block text-sm text-ink-soft">学号</label>
        <input
          id="reg-student-id"
          v-model="studentId"
          type="text"
          inputmode="numeric"
          autocomplete="username"
          class="input-base"
          :placeholder="studentIdHint"
        />
      </div>

      <div>
        <label for="reg-password" class="mb-1 block text-sm text-ink-soft">密码</label>
        <input
          id="reg-password"
          v-model="password"
          type="password"
          autocomplete="new-password"
          class="input-base"
          placeholder="至少 8 位"
        />
      </div>

      <div>
        <label for="reg-confirm" class="mb-1 block text-sm text-ink-soft">确认密码</label>
        <input
          id="reg-confirm"
          v-model="confirmPassword"
          type="password"
          autocomplete="new-password"
          class="input-base"
          placeholder="再次输入密码"
        />
      </div>

      <!-- 邮箱绑定（必填）：先过图形验证码，再收 6 位邮箱验证码 -->
      <div class="space-y-3 rounded-xl border border-line bg-surface p-3">
        <p class="text-sm font-semibold text-ink">邮箱（必填）</p>

        <input
          v-model="bindEmail"
          type="email"
          autocomplete="email"
          class="input-base"
          placeholder="常用邮箱，用于找回账号"
        />

        <div class="flex gap-2">
          <input
            v-model="emailCode"
            type="text"
            inputmode="numeric"
            maxlength="6"
            autocomplete="one-time-code"
            class="input-base flex-1"
            placeholder="6 位邮箱验证码"
          />
          <button
            type="button"
            class="btn-secondary shrink-0 px-3"
            :disabled="sendingCode || cooldown > 0"
            @click="handleSendCode"
          >
            {{ cooldown > 0 ? `${cooldown}s` : sendingCode ? "发送中…" : "发送验证码" }}
          </button>
        </div>

        <!-- 人机校验：自建图形码 -->
        <div v-if="captchaMode === 'image'" class="flex items-end gap-2">
          <div class="flex-1">
            <label class="mb-1 block text-xs text-ink-soft">图形验证码（发送前填写）</label>
            <input
              v-model="captchaAnswer"
              type="text"
              maxlength="5"
              autocapitalize="characters"
              class="input-base uppercase"
              placeholder="图片里的 5 个字母"
            />
          </div>
          <img
            v-if="captchaImage"
            :src="captchaImage"
            alt="图形验证码，点击换一张"
            title="点击换一张"
            class="h-16 w-auto cursor-pointer rounded-lg border border-line"
            @click="loadCaptcha"
          />
        </div>

        <!-- 人机校验：Cloudflare Turnstile（服务端配置后自动切换） -->
        <div v-else>
          <label class="mb-1 block text-xs text-ink-soft">人机校验（发送前完成）</label>
          <div ref="turnstileBox" class="min-h-[65px]"></div>
        </div>
      </div>

      <!-- 验证问题（后端配置了 >= 2 道题时显示，答案必填） -->
      <div v-if="needQuestions" class="space-y-3 rounded-xl border border-line bg-surface p-3">
        <p class="text-sm font-semibold text-ink">验证问题</p>
        <div v-for="(q, qi) in questions.slice(0, 2)" :key="q.index">
          <label class="mb-1 block text-sm text-ink-soft">{{ q.question }}</label>
          <input
            v-model="answers[qi]"
            type="text"
            class="input-base"
            :placeholder="`请输入答案（${qi + 1}）`"
          />
        </div>
      </div>

      <button type="submit" class="btn-primary w-full" :disabled="submitting">
        {{ submitting ? "注册中…" : "注册" }}
      </button>
    </form>

    <p class="mt-6 text-center text-sm text-ink-soft">
      已有账号？
      <RouterLink to="/login" class="font-medium text-primary">去登录</RouterLink>
    </p>
  </div>
</template>
