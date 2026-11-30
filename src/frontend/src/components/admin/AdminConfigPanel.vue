<!--
  管理面板 — 站点配置子面板

  - GET /api/admin/config 拉取当前配置（无 D1 配置时后端回退静态文件）
  - 可编辑：站点名称、学号格式正则 / 提示、归档天数、推荐流权重、主题预设与颜色变量、用户等级颜色
  - 保存（edit_database 权限）：PUT /api/admin/config 提交完整结构
-->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import LoadingSpinner from "../common/LoadingSpinner.vue";
import ErrorState from "../common/ErrorState.vue";
import { getAdminSiteConfig, updateAdminSiteConfig } from "../../api/admin";
import { uploadImage, MAX_IMAGE_SIZE } from "../../api/upload";
import { showToast } from "../../utils/toast";
import type { SiteConfig, SiteConfigHomeAd, SiteConfigHomeAdSlide } from "../../types";

/** 是否具备 edit_database（决定能否保存） */
const props = defineProps<{ canEdit: boolean }>();

const loading = ref(true);
const error = ref(false);
const saving = ref(false);
/** 图标上传状态 */
const iconUploading = ref(false);
const iconInput = ref<HTMLInputElement | null>(null);
/** 表单状态（加载后深拷贝，避免直接引用响应数据） */
const form = ref<SiteConfig | null>(null);

/** 自动分板块默认配置 */
const DEFAULT_AUTO_BLOCK = {
  gradeEnabled: true,
  gradeStart: 1,
  gradeLength: 4,
  gradeNameFormat: "{grade}级年级板",
  classEnabled: true,
  classStart: 5,
  classLength: 2,
  classNameFormat: "{grade}年级{class}班板块",
};

/** 空的一张广告（新增轮播位用） */
function emptySlide(): SiteConfigHomeAdSlide {
  return { image: "", link: "", title: "", subtitle: "", badge: "广告" };
}

/** 首页广告位默认值（旧配置缺 homeAd 时初始化用，与后端兜底文案一致） */
const DEFAULT_HOME_AD: SiteConfigHomeAd = {
  enabled: true,
  title: "广告位招租",
  subtitle: "发工单联系管理员，把你的广告放上首页",
  image: "",
  link: "",
  badge: "广告",
  slides: [],
};

/** 广告图上传状态 */
const adUploading = ref(false);
const adInput = ref<HTMLInputElement | null>(null);
/** 当前正在上传第几张 */
const adUploadIndex = ref(0);

/** 后台统一编辑 slides；单张老字段只作兜底 */
function adSlides(): SiteConfigHomeAdSlide[] {
  const ad = form.value?.homeAd;
  if (!ad) return [];
  if (!ad.slides || !ad.slides.length) {
    ad.slides = [
      {
        image: ad.image ?? "",
        link: ad.link ?? "",
        title: ad.title ?? "",
        subtitle: ad.subtitle ?? "",
        badge: ad.badge ?? "",
      },
    ];
  }
  return ad.slides;
}

/** 新增一张 */
function addSlide(): void {
  const list = adSlides();
  if (list.length >= 6) {
    showToast("最多 6 张，够轮播了", "info");
    return;
  }
  list.push(emptySlide());
}

/** 删除一张（至少留一张） */
function removeSlide(i: number): void {
  const list = adSlides();
  if (list.length <= 1) {
    showToast("至少留一张，想关掉请取消上面的「显示」", "info");
    return;
  }
  list.splice(i, 1);
}

/** 规则测试学号 */
const previewStudentId = ref("20240101");

const previewGradeBlock = computed(() => {
  if (!form.value?.autoBlock?.gradeEnabled) return "（已关闭）";
  const sid = previewStudentId.value.trim();
  const start = (form.value.autoBlock.gradeStart || 1) - 1;
  const len = form.value.autoBlock.gradeLength || 4;
  if (sid.length < start + len) return "（学号位数不足）";
  const grade = sid.slice(start, start + len);
  const fmt = form.value.autoBlock.gradeNameFormat || "{grade}级年级板";
  return fmt.replace(/\{grade\}/g, grade);
});

const previewClassBlock = computed(() => {
  if (!form.value?.autoBlock?.classEnabled) return "（已关闭）";
  const sid = previewStudentId.value.trim();
  const gStart = (form.value.autoBlock.gradeStart || 1) - 1;
  const gLen = form.value.autoBlock.gradeLength || 4;
  const cStart = (form.value.autoBlock.classStart || 5) - 1;
  const cLen = form.value.autoBlock.classLength || 2;
  if (sid.length < Math.max(gStart + gLen, cStart + cLen)) return "（学号位数不足）";
  const grade = sid.slice(gStart, gStart + gLen);
  const cls = sid.slice(cStart, cStart + cLen);
  const fmt = form.value.autoBlock.classNameFormat || "{grade}年级{class}班板块";
  return fmt.replace(/\{grade\}/g, grade).replace(/\{class\}/g, cls);
});

/** 登录墙档位选项（存 site_config.loginWall） */
const LOGIN_WALL_OPTIONS = [
  {
    value: "none" as const,
    label: "无墙",
    desc: "不登录也能刷推荐流、搜索、板块（想让人先看看再注册）",
  },
  {
    value: "soft" as const,
    label: "软墙",
    desc: "内容要登录，但单条帖子详情公开 —— 群里转发链接点开能看",
  },
  {
    value: "hard" as const,
    label: "硬墙",
    desc: "除登录/注册/初始化外全部要登录（只给本校的人用）",
  },
];

/** 主题预设选项 */
const PRESETS = ["light", "dark", "campus", "warm"] as const;

/** 推荐权重字段（与后端 SiteConfigRecommendWeights 一致） */
const WEIGHT_FIELDS = [
  { key: "like", label: "点赞权重" },
  { key: "comment", label: "评论权重" },
  { key: "follow", label: "关注权重" },
  { key: "block", label: "板块权重" },
  { key: "time", label: "时间权重" },
  { key: "random", label: "随机权重" },
] as const;

/** 各类型基础分字段（越大越容易被推荐上来） */
const TYPE_BONUS_FIELDS = [
  { key: "post", label: "帖子基础分" },
  { key: "confession", label: "表白墙基础分" },
  { key: "timeline", label: "大事记基础分" },
  { key: "vote", label: "投票基础分" },
] as const;

/** 各类型基础分默认值（与后端 DEFAULT_TYPE_BONUS 一致） */
const DEFAULT_TYPE_BONUS = {
  post: 0,
  confession: 5,
  timeline: 8,
  vote: 6,
};

/** 主题颜色字段 */
const THEME_FIELDS = [
  { key: "primaryColor", label: "主色" },
  { key: "backgroundColor", label: "背景色" },
  { key: "textColor", label: "文字色" },
  { key: "accentColor", label: "强调色" },
] as const;

/** 用户等级颜色字段（与后端 SiteConfigNameColors 一致） */
const LEVEL_FIELDS = [
  { key: "normal", label: "普通用户" },
  { key: "active", label: "活跃用户" },
  { key: "verified", label: "认证用户" },
  { key: "admin", label: "管理员" },
  { key: "owner", label: "板块长" },
  { key: "superadmin", label: "站长/超级管理员" },
] as const;

/** 等级颜色内置默认值（旧配置缺 nameColors 时初始化用，与后端 DEFAULT_NAME_COLORS 一致） */
const DEFAULT_NAME_COLORS = {
  normal: "#64748B",
  active: "#10B981",
  verified: "#3B82F6",
  admin: "#F59E0B",
  owner: "#8B5CF6",
  superadmin: "#EF4444",
} as const;

/** 图标 MIME 白名单（与后端一致） */
const ICON_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** 选择图标 → 前端校验 → 上传（/api/upload/image）→ 预览 */
async function onIconChange(event: Event): Promise<void> {
  if (!form.value) return;
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 清空 input 以便重复选择同一文件
  input.value = "";
  if (!file) return;

  if (!ICON_TYPES.includes(file.type)) {
    showToast("仅支持 JPEG / PNG / WebP / GIF 图片", "error");
    return;
  }
  if (file.size > MAX_IMAGE_SIZE) {
    showToast("图片超过 2MB，请压缩后再上传", "error");
    return;
  }

  iconUploading.value = true;
  try {
    const { url } = await uploadImage(file);
    form.value.siteIcon = url;
    showToast("图标上传成功，保存后生效", "success");
  } catch {
    // uploadTo 已自动 Toast（含“图床未配置，暂无法上传图片”）
  } finally {
    iconUploading.value = false;
  }
}

/** 移除图标（保存后生效） */
function removeIcon(): void {
  if (!form.value) return;
  form.value.siteIcon = "";
  showToast("已移除图标，保存后生效", "info");
}

/** 选择广告图（3:1）→ 校验 → 上传 → 回填预览 */
async function onAdChange(event: Event): Promise<void> {
  const list = adSlides();
  const target = list[adUploadIndex.value];
  if (!target) return;

  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;

  if (!ICON_TYPES.includes(file.type)) {
    showToast("仅支持 JPEG / PNG / WebP / GIF 图片", "error");
    return;
  }
  if (file.size > MAX_IMAGE_SIZE) {
    showToast("图片超过 2MB，请压缩后再上传", "error");
    return;
  }

  adUploading.value = true;
  try {
    const { url } = await uploadImage(file);
    target.image = url;
    showToast("广告图上传成功，保存后生效", "success");
  } catch {
    // uploadTo 已自动 Toast
  } finally {
    adUploading.value = false;
  }
}

/** 点某一张的「上传/更换」 */
function pickAdImage(i: number): void {
  adUploadIndex.value = i;
  adInput.value?.click();
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = false;
  try {
    const config = await getAdminSiteConfig();
    // JSON 深拷贝隔离表单与响应数据
    form.value = JSON.parse(JSON.stringify(config)) as SiteConfig;
    // 兼容旧配置：缺 nameColors 时用默认色初始化，保证编辑区可渲染
    if (!form.value.nameColors) {
      form.value.nameColors = { ...DEFAULT_NAME_COLORS };
    }
    // 兼容旧配置：缺 autoBlock 时初始化
    if (!form.value.autoBlock) {
      form.value.autoBlock = { ...DEFAULT_AUTO_BLOCK };
    }
    // 兼容旧配置：缺首页广告位时填默认（管理员点保存即写入 D1）
    if (!form.value.homeAd) {
      form.value.homeAd = { ...DEFAULT_HOME_AD };
    }
    // 兼容旧配置：没有 slides 时用单张字段兜成一条
    adSlides();
    // 兼容旧配置：缺类型基础分时用默认值（以前这些值是写死在后端的）
    if (!form.value.recommendTypeBonus) {
      form.value.recommendTypeBonus = { ...DEFAULT_TYPE_BONUS };
    }
    // 兼容旧配置：没有登录墙字段时按硬墙显示（跟后端缺省一致）
    if (!form.value.loginWall) {
      form.value.loginWall = "hard";
    }
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}

/** 保存配置（提交完整结构，DAL 层做结构校验） */
async function save(): Promise<void> {
  if (!form.value || saving.value) return;

  // 基础前端校验：数值字段非负
  if (form.value.archiveDays < 0) {
    showToast("归档天数不能为负数", "error");
    return;
  }

  saving.value = true;
  try {
    await updateAdminSiteConfig(form.value);
    showToast("配置已保存", "success");
  } catch {
    // Toast 由 client 层统一处理
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div>
    <LoadingSpinner v-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <template v-else-if="form">
      <p v-if="!props.canEdit" class="mb-3 rounded-lg bg-page px-3 py-2 text-xs text-ink-soft">
        当前账号无 edit_database 权限，仅可查看配置
      </p>

      <fieldset :disabled="!props.canEdit" class="space-y-4">
        <!-- 基础配置 -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">基础配置</h3>
          <label class="block">
            <span class="mb-1 block text-xs text-ink-soft">站点名称</span>
            <input v-model="form.siteName" type="text" class="input-base w-full" />
          </label>

          <!-- 站点图标 -->
          <div>
            <span class="mb-1 block text-xs text-ink-soft">站点图标</span>
            <div class="flex items-center gap-4">
              <!-- 当前图标预览 -->
              <div
                class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-page"
              >
                <img
                  v-if="form.siteIcon"
                  :src="form.siteIcon"
                  alt="站点图标"
                  class="h-full w-full object-cover"
                />
                <span v-else class="text-xl text-ink-soft">🏫</span>
              </div>

              <div class="flex-1 space-y-1.5">
                <input
                  ref="iconInput"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  class="hidden"
                  @change="onIconChange"
                />
                <button
                  type="button"
                  class="btn-secondary w-full text-sm"
                  :disabled="iconUploading"
                  @click="iconInput?.click()"
                >
                  {{ iconUploading ? "上传中…" : form.siteIcon ? "更换图标" : "上传图标" }}
                </button>
                <button
                  v-if="form.siteIcon"
                  type="button"
                  class="w-full text-left text-xs text-red-500 hover:underline"
                  @click="removeIcon"
                >
                  移除图标
                </button>
                <p class="text-xs text-ink-soft">
                  支持 JPEG / PNG / WebP / GIF，≤2MB；保存后作为标签页 favicon 与站内 Logo
                </p>
              </div>
            </div>
          </div>

          <label class="block">
            <span class="mb-1 block text-xs text-ink-soft">学号格式正则</span>
            <input v-model="form.studentIdPattern" type="text" class="input-base w-full font-mono text-xs" />
          </label>
          <label class="block">
            <span class="mb-1 block text-xs text-ink-soft">学号格式提示</span>
            <input v-model="form.studentIdHint" type="text" class="input-base w-full" />
          </label>
          <label class="block">
            <span class="mb-1 block text-xs text-ink-soft">归档天数</span>
            <input v-model.number="form.archiveDays" type="number" min="0" class="input-base w-full" />
          </label>
        </div>

        <!-- 首页广告轮播 -->
        <div v-if="form.homeAd" class="card-base space-y-3">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-semibold text-ink-soft">首页广告轮播（3:1 横幅）</h3>
            <label class="flex items-center gap-1.5 text-xs text-ink-soft">
              <input v-model="form.homeAd.enabled" type="checkbox" />
              显示
            </label>
          </div>

          <input
            ref="adInput"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            class="hidden"
            @change="onAdChange"
          />

          <div
            v-for="(slide, i) in form.homeAd.slides ?? []"
            :key="`slide-${i}`"
            class="space-y-2 rounded-lg border border-line p-2.5"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-ink-soft">第 {{ i + 1 }} 张</span>
              <button
                v-if="(form.homeAd.slides?.length ?? 0) > 1"
                type="button"
                class="text-xs text-red-500 hover:underline"
                @click="removeSlide(i)"
              >
                删除
              </button>
            </div>

            <!-- 预览 -->
            <div class="overflow-hidden rounded-md border border-line">
              <div class="relative" style="aspect-ratio: 3 / 1">
                <img
                  v-if="slide.image"
                  :src="slide.image"
                  alt=""
                  class="absolute inset-0 h-full w-full object-cover"
                />
                <div
                  v-else
                  class="absolute inset-0"
                  style="background: linear-gradient(135deg, var(--c-primary), var(--c-accent))"
                />
                <div v-if="slide.title || slide.subtitle || slide.badge" class="absolute inset-0 bg-black/35" />
                <div class="relative flex h-full flex-col justify-between p-2">
                  <span
                    v-if="slide.badge"
                    class="self-start rounded bg-black/35 px-1.5 py-0.5 text-[10px] leading-none text-white"
                  >
                    {{ slide.badge }}
                  </span>
                  <div class="min-w-0">
                    <p class="truncate text-[12px] font-semibold leading-tight text-white">
                      {{ slide.title || "（未填标题）" }}
                    </p>
                    <p v-if="slide.subtitle" class="line-clamp-1 text-[10px] leading-tight text-white/85">
                      {{ slide.subtitle }}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                class="btn-secondary flex-1 text-xs"
                :disabled="adUploading"
                @click="pickAdImage(i)"
              >
                {{ adUploading ? "上传中…" : slide.image ? "更换图片" : "上传图片" }}
              </button>
              <button
                v-if="slide.image"
                type="button"
                class="text-xs text-red-500 hover:underline"
                @click="slide.image = ''"
              >
                移除
              </button>
            </div>

            <div class="grid grid-cols-2 gap-2">
              <input
                v-model="slide.title"
                type="text"
                maxlength="20"
                class="input-base"
                placeholder="标题（可空）"
              />
              <input
                v-model="slide.badge"
                type="text"
                maxlength="6"
                class="input-base"
                placeholder="角标（广告）"
              />
            </div>
            <input
              v-model="slide.subtitle"
              type="text"
              maxlength="40"
              class="input-base w-full"
              placeholder="副标题（可空）"
            />
            <input
              v-model="slide.link"
              type="text"
              class="input-base w-full"
              placeholder="跳转链接；留空则点击去发工单"
            />
          </div>

          <button
            type="button"
            class="btn-secondary w-full text-xs"
            :disabled="(form.homeAd.slides?.length ?? 0) >= 6"
            @click="addSlide"
          >
            + 添加一张（最多 6 张，超过 1 张自动轮播）
          </button>

          <p class="text-xs text-ink-soft">
            图片按 3:1 铺满，建议 900×300；不传图则用主题色渐变。多张时每 3.8 秒自动切换。
          </p>
        </div>

        <!-- 学号自动分板块与年级解析 -->
        <div v-if="form.autoBlock" class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">学号自动分板块与年级解析</h3>
          <p class="text-xs text-ink-soft">
            注册成功后，系统可根据学号规则自动创建并加入对应的年级板块与班级板块，并在个人主页展示年级标识。
          </p>

          <!-- 年级板块设置 -->
          <div class="rounded-lg border border-line p-3 space-y-3 bg-page/50">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold">年级板块与主页标识</span>
              <label class="relative inline-flex cursor-pointer items-center">
                <input
                  v-model="form.autoBlock.gradeEnabled"
                  type="checkbox"
                  class="peer sr-only"
                />
                <div class="peer h-5 w-9 rounded-full bg-line transition-colors peer-checked:bg-primary after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform after:content-[''] peer-checked:after:translate-x-full"></div>
              </label>
            </div>
            <div v-if="form.autoBlock.gradeEnabled" class="grid grid-cols-2 gap-3 pt-1">
              <label class="block">
                <span class="mb-1 block text-xs text-ink-soft">年级起始位 (第N位开始)</span>
                <input
                  v-model.number="form.autoBlock.gradeStart"
                  type="number"
                  min="1"
                  class="input-base w-full text-xs"
                />
              </label>
              <label class="block">
                <span class="mb-1 block text-xs text-ink-soft">年级长度 (占N位)</span>
                <input
                  v-model.number="form.autoBlock.gradeLength"
                  type="number"
                  min="1"
                  class="input-base w-full text-xs"
                />
              </label>
              <label class="col-span-2 block">
                <span class="mb-1 block text-xs text-ink-soft">年级板块名称模板 ({grade} 为占位符)</span>
                <input
                  v-model="form.autoBlock.gradeNameFormat"
                  type="text"
                  placeholder="{grade}级年级板"
                  class="input-base w-full font-mono text-xs"
                />
              </label>
            </div>
          </div>

          <!-- 班级板块设置 -->
          <div class="rounded-lg border border-line p-3 space-y-3 bg-page/50">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold">班级板块设置</span>
              <label class="relative inline-flex cursor-pointer items-center">
                <input
                  v-model="form.autoBlock.classEnabled"
                  type="checkbox"
                  class="peer sr-only"
                />
                <div class="peer h-5 w-9 rounded-full bg-line transition-colors peer-checked:bg-primary after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform after:content-[''] peer-checked:after:translate-x-full"></div>
              </label>
            </div>
            <div v-if="form.autoBlock.classEnabled" class="grid grid-cols-2 gap-3 pt-1">
              <label class="block">
                <span class="mb-1 block text-xs text-ink-soft">班级起始位 (第N位开始)</span>
                <input
                  v-model.number="form.autoBlock.classStart"
                  type="number"
                  min="1"
                  class="input-base w-full text-xs"
                />
              </label>
              <label class="block">
                <span class="mb-1 block text-xs text-ink-soft">班级长度 (占N位)</span>
                <input
                  v-model.number="form.autoBlock.classLength"
                  type="number"
                  min="1"
                  class="input-base w-full text-xs"
                />
              </label>
              <label class="col-span-2 block">
                <span class="mb-1 block text-xs text-ink-soft">班级板块名称模板 ({grade} 与 {class} 为占位符)</span>
                <input
                  v-model="form.autoBlock.classNameFormat"
                  type="text"
                  placeholder="{grade}年级{class}班板块"
                  class="input-base w-full font-mono text-xs"
                />
              </label>
            </div>
          </div>

          <!-- 规则实时演示 -->
          <div class="rounded-lg bg-page p-3 text-xs space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-medium text-ink-soft">规则测试预览：</span>
              <input
                v-model="previewStudentId"
                type="text"
                placeholder="输入示例学号"
                class="input-base w-32 font-mono text-xs py-1 px-2"
              />
            </div>
            <div class="text-[11px] text-ink-soft space-y-1">
              <div>🎯 对应年级板块：<span class="font-medium text-ink">{{ previewGradeBlock }}</span></div>
              <div>🎯 对应班级板块：<span class="font-medium text-ink">{{ previewClassBlock }}</span></div>
            </div>
          </div>
        </div>

        <!-- 访问控制（登录墙） -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">访问控制</h3>
          <p class="text-xs text-ink-soft">没登录的人能看到什么。</p>
          <div class="space-y-2">
            <label
              v-for="opt in LOGIN_WALL_OPTIONS"
              :key="opt.value"
              class="flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors"
              :class="(form.loginWall ?? 'hard') === opt.value
                ? 'border-primary bg-[color-mix(in_srgb,var(--c-primary)_6%,transparent)]'
                : 'border-line'"
            >
              <input
                v-model="form.loginWall"
                type="radio"
                :value="opt.value"
                class="mt-0.5 h-4 w-4 accent-[var(--c-primary)]"
              />
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-medium">{{ opt.label }}</span>
                <span class="block text-xs text-ink-soft">{{ opt.desc }}</span>
              </span>
            </label>
          </div>
          <p class="text-[11px] text-ink-soft">
            保存后最多 10 秒生效（档位在服务端有短缓存）。只影响浏览入口，接口那边同样按这个挡。
          </p>
        </div>

        <!-- 推荐流权重 -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">推荐流权重</h3>
          <div class="grid grid-cols-2 gap-3">
            <label v-for="field in WEIGHT_FIELDS" :key="field.key" class="block">
              <span class="mb-1 block text-xs text-ink-soft">{{ field.label }}</span>
              <input
                v-model.number="form.recommendWeights[field.key]"
                type="number"
                min="0"
                step="0.1"
                class="input-base w-full"
              />
            </label>
          </div>
        </div>

        <!-- 推荐流 · 各类型基础分 -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">推荐流 · 类型基础分</h3>
          <p class="text-[11px] leading-relaxed text-ink-soft">
            在权重算完之后直接加到这个类型的每一条内容上。想让大事记/表白墙更容易出现就调大它。
          </p>
          <div class="grid grid-cols-2 gap-3">
            <label v-for="field in TYPE_BONUS_FIELDS" :key="field.key" class="block">
              <span class="mb-1 block text-xs text-ink-soft">{{ field.label }}</span>
              <input
                v-if="form.recommendTypeBonus"
                v-model.number="form.recommendTypeBonus[field.key]"
                type="number"
                min="0"
                step="0.5"
                class="input-base w-full"
              />
            </label>
          </div>
        </div>

        <!-- 主题 -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">主题</h3>
          <div>
            <span class="mb-1 block text-xs text-ink-soft">预设</span>
            <div class="flex gap-2">
              <button
                v-for="preset in PRESETS"
                :key="preset"
                type="button"
                class="rounded-full px-4 py-1.5 text-sm transition-colors"
                :class="form.theme.preset === preset ? 'bg-primary text-white' : 'bg-page text-ink-soft'"
                @click="form.theme.preset = preset"
              >
                {{ preset }}
              </button>
            </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label v-for="field in THEME_FIELDS" :key="field.key" class="block">
              <span class="mb-1 block text-xs text-ink-soft">{{ field.label }}</span>
              <div class="flex items-center gap-2">
                <input
                  v-model="form.theme[field.key]"
                  type="color"
                  class="h-9 w-9 shrink-0 cursor-pointer rounded border border-line bg-surface"
                />
                <input
                  v-model="form.theme[field.key]"
                  type="text"
                  class="input-base w-full font-mono text-xs"
                />
              </div>
            </label>
          </div>
        </div>

        <!-- 用户等级颜色 -->
        <div class="card-base space-y-3">
          <h3 class="text-sm font-semibold text-ink-soft">用户等级颜色</h3>
          <p class="text-xs text-ink-soft">
            用户名颜色按用户等级动态计算，此处配置各等级的展示颜色
          </p>
          <div class="grid grid-cols-2 gap-3">
            <label v-for="field in LEVEL_FIELDS" :key="field.key" class="block">
              <span class="mb-1 flex items-center gap-1.5 text-xs text-ink-soft">
                <!-- 颜色预览：实时展示当前配置色 -->
                <span
                  class="inline-block h-3 w-3 shrink-0 rounded-full border border-line"
                  :style="{ backgroundColor: form.nameColors[field.key] }"
                />
                {{ field.label }}
              </span>
              <div class="flex items-center gap-2">
                <input
                  v-model="form.nameColors[field.key]"
                  type="color"
                  class="h-9 w-9 shrink-0 cursor-pointer rounded border border-line bg-surface"
                />
                <input
                  v-model="form.nameColors[field.key]"
                  type="text"
                  class="input-base w-full font-mono text-xs"
                />
              </div>
            </label>
          </div>
        </div>
      </fieldset>

      <!-- 保存按钮 -->
      <button
        v-if="props.canEdit"
        type="button"
        class="btn-primary mt-4 w-full"
        :disabled="saving"
        @click="save"
      >
        {{ saving ? "保存中…" : "保存配置" }}
      </button>
    </template>
  </div>
</template>
