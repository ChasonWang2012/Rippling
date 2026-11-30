/**
 * 站点配置数据访问层
 *
 * 底层表：site_config（KV 形式，configKey 唯一）
 * 整个站点配置以 JSON 存储在 configKey = 'site_config' 的单行中。
 *
 * 读取策略：D1 无配置时由调用方回退到静态 config/site.config.json。
 * 写入策略：需要 edit_database 权限，并写 admin_log。
 */

import type { CurrentUser } from "../utils/permission";
import { can } from "../utils/permission";
import { PERM_EDIT_DATABASE } from "../shared/permissions";
import { generateUUID } from "../utils/uuid";
import { nowISO } from "../utils/time";
import { writeAdminLog } from "./adminLog";

// ============================================================
//  类型定义（与 config/site.config.json 结构一致）
// ============================================================

/** 站点主题配置 */
export interface SiteConfigTheme {
  preset: string;
  primaryColor: string;
  backgroundColor: string;
  textColor: string;
  accentColor: string;
}

/** 推荐流权重配置 */
export interface SiteConfigRecommendWeights {
  like: number;
  comment: number;
  follow: number;
  block: number;
  time: number;
  random: number;
}

/** 各类型内容在推荐流里的基础分（越大越容易被推上来） */
export interface SiteConfigTypeBonus {
  /** 普通帖子 */
  post: number;
  /** 表白墙 */
  confession: number;
  /** 大事记 */
  timeline: number;
  /** 投票 */
  vote: number;
}

/** 用户等级名称颜色配置（key 与 utils/userLevel.ts 的 UserLevel 一致） */
export interface SiteConfigNameColors {
  /** 普通用户 */
  normal: string;
  /** 活跃用户 */
  active: string;
  /** 认证用户 */
  verified: string;
  /** 管理员 */
  admin: string;
  /** 板块长 */
  owner: string;
  /** 站长/超级管理员 */
  superadmin: string;
}

/** 学号自动分板块配置 */
export interface SiteConfigAutoBlock {
  /** 是否开启年级板块自动创建/加入 */
  gradeEnabled: boolean;
  /** 年级起始位置（1-indexed） */
  gradeStart: number;
  /** 年级长度 */
  gradeLength: number;
  /** 年级板块名称模板，如 "{grade}级年级板" */
  gradeNameFormat: string;
  /** 是否开启班级板块自动创建/加入 */
  classEnabled: boolean;
  /** 班级起始位置（1-indexed） */
  classStart: number;
  /** 班级长度 */
  classLength: number;
  /** 班级板块名称模板，如 "{grade}年级{class}班板块" */
  classNameFormat: string;
}

/** 轮播中的一张广告 */
export interface SiteConfigHomeAdSlide {
  /** 图片 URL（3:1，空串用主题渐变） */
  image: string;
  /** 点击跳转地址（空串则去发工单） */
  link: string;
  /** 主标题 */
  title: string;
  /** 副标题 */
  subtitle: string;
  /** 角标文案 */
  badge: string;
}

/** 首页横幅广告位（3:1 整宽，可多张轮播） */
export interface SiteConfigHomeAd {
  /** 是否展示 */
  enabled: boolean;
  /** 轮播图列表（>1 张自动轮播；为空则用下面的单张字段） */
  slides?: SiteConfigHomeAdSlide[];
  /** 主标题，如「广告位招租」 */
  title: string;
  /** 副标题，说明怎么上广告 */
  subtitle: string;
  /** 背景图 URL（2:1，建议 800×400；空串则用渐变底） */
  image: string;
  /** 点击跳转地址（空串则不可点） */
  link: string;
  /** 角标文案（如「广告」） */
  badge: string;
}

/**
 * 登录墙档位
 *
 *   none —— 无墙：没登录也能刷（推荐流/搜索/板块/帖子）
 *   soft —— 软墙：只能看**单条帖子详情**，其余要登录（群里转发链接友好）
 *   hard —— 硬墙：除登录/注册/初始化外全部要登录
 */
export type LoginWallMode = "none" | "soft" | "hard";

/** 认不出来的值一律当硬墙（宁严不松） */
export function normalizeLoginWall(value: unknown): LoginWallMode {
  return value === "none" || value === "soft" || value === "hard" ? value : "hard";
}

/** 从一份配置里取墙档位（配置缺失 / 缺字段 → hard） */
export function loginWallOf(config: SiteConfig | null | undefined): LoginWallMode {
  if (!config) return "hard";
  return normalizeLoginWall(config.loginWall);
}

/** 站点配置 */
export interface SiteConfig {
  siteName: string;
  /** 站点图标（图片 URL，可为空串表示未设置） */
  siteIcon?: string;
  authMethod: string;
  studentIdPattern: string;
  studentIdHint: string;
  defaultPermissions: number;
  archiveDays: number;
  theme: SiteConfigTheme;
  recommendWeights: SiteConfigRecommendWeights;
  /** 各类型基础分（旧配置可能没有，缺省时用内置默认值） */
  recommendTypeBonus?: SiteConfigTypeBonus;
  /** 用户等级名称颜色 */
  nameColors: SiteConfigNameColors;
  /** 学号自动分板块配置 */
  autoBlock?: SiteConfigAutoBlock;
  /** 首页横幅广告位（旧配置可能没有，前端回退内置文案） */
  homeAd?: SiteConfigHomeAd;
  /**
   * 登录墙档位（缺省 = hard）
   *
   * 缺字段也当 hard：老部署升级上来第一件事应该是"至少跟以前一样安全"，
   * 而不是"悄悄变成谁都进得来"。
   */
  loginWall?: LoginWallMode;
  /** 是否已初始化 */
  initialized?: boolean;
}

/** site_config 表中存储整份配置的 key */
const CONFIG_KEY = "site_config";

// ============================================================
//  查询函数
// ============================================================

/**
 * 读取站点配置
 *
 * @returns D1 中无配置或 JSON 损坏时返回 null（调用方回退到静态配置）
 */
export async function getSiteConfig(
  db: D1Database
): Promise<SiteConfig | null> {
  const row = await db
    .prepare("SELECT configValue FROM site_config WHERE configKey = ?")
    .bind(CONFIG_KEY)
    .first<{ configValue: string }>();

  if (!row) return null;

  try {
    return JSON.parse(row.configValue) as SiteConfig;
  } catch {
    // JSON 损坏 → 视为无配置，由调用方回退
    return null;
  }
}

// ============================================================
//  写入函数
// ============================================================

/**
 * 校验配置结构（防止写入损坏的配置导致全站读取失败）
 */
function isValidSiteConfig(config: unknown): config is SiteConfig {
  if (!config || typeof config !== "object") return false;
  const c = config as Record<string, unknown>;
  return (
    typeof c.siteName === "string" &&
    typeof c.authMethod === "string" &&
    typeof c.studentIdPattern === "string" &&
    typeof c.studentIdHint === "string" &&
    typeof c.defaultPermissions === "number" &&
    typeof c.archiveDays === "number" &&
    !!c.theme && typeof c.theme === "object" &&
    !!c.recommendWeights && typeof c.recommendWeights === "object" &&
    !!c.nameColors && typeof c.nameColors === "object" &&
    // 可选字段：写了就必须是对象（内容容错，不让旧前端写坏整份配置）
    (c.homeAd === undefined || (!!c.homeAd && typeof c.homeAd === "object")) &&
    // 可选字段，但写了就必须是三个合法值之一（写错别悄悄按 hard 处理掉）
    (c.loginWall === undefined ||
      c.loginWall === "none" ||
      c.loginWall === "soft" ||
      c.loginWall === "hard")
  );
}

/**
 * 更新站点配置（管理员操作）
 *
 * 需要 edit_database 权限。upsert 到 site_config 表，
 * 操作记录到 admin_log（action = 'update_site_config'）。
 *
 * @returns false 表示无权限或配置结构非法
 */
export async function updateSiteConfig(
  db: D1Database,
  config: SiteConfig,
  adminUser: CurrentUser | null
): Promise<boolean> {
  if (!can(adminUser, PERM_EDIT_DATABASE)) return false;
  if (!adminUser) return false;
  if (!isValidSiteConfig(config)) return false;

  const id = generateUUID();
  const now = nowISO();
  const value = JSON.stringify(config);

  // upsert：configKey 唯一，冲突时更新值与时间戳
  await db
    .prepare(
      `INSERT INTO site_config (id, configKey, configValue, updatedAt)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(configKey) DO UPDATE SET configValue = ?, updatedAt = ?`
    )
    .bind(id, CONFIG_KEY, value, now, value, now)
    .run();

  await writeAdminLog(db, {
    adminId: adminUser.id,
    action: "update_site_config",
    targetType: "site_config",
    targetId: CONFIG_KEY,
    detail: value,
  });

  return true;
}
