/**
 * 公历 → 农历（1900-2100）
 *
 * 纯查表实现（无依赖、约 3KB），数据为通行的 1900-2100 农历年信息表：
 * 每年一个整数，低 4 位 = 闰月月份（0 表示无闰月），
 * 中间 12 位 = 十二个月的大小（1 大 30 天 / 0 小 29 天），
 * 第 17 位 = 闰月是否 30 天。
 *
 * 只用于首页「每日一签」展示日期的农历，精度到日即可。
 */

/** 1900-2100 每年农历信息 */
const LUNAR_INFO: readonly number[] = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090
  0x0d520, // 2100
];

/** 农历基准日：1900-01-31 即 1900 年正月初一 */
const BASE_YEAR = 1900;
const BASE_DATE = Date.UTC(1900, 0, 31);

const MONTH_NAMES = [
  "正月",
  "二月",
  "三月",
  "四月",
  "五月",
  "六月",
  "七月",
  "八月",
  "九月",
  "十月",
  "冬月",
  "腊月",
] as const;

const DAY_NAMES = [
  "初一",
  "初二",
  "初三",
  "初四",
  "初五",
  "初六",
  "初七",
  "初八",
  "初九",
  "初十",
  "十一",
  "十二",
  "十三",
  "十四",
  "十五",
  "十六",
  "十七",
  "十八",
  "十九",
  "二十",
  "廿一",
  "廿二",
  "廿三",
  "廿四",
  "廿五",
  "廿六",
  "廿七",
  "廿八",
  "廿九",
  "三十",
] as const;

const GAN = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"] as const;
const ZHI = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"] as const;
const ZODIAC = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"] as const;

/** 农历 year 年闰几月（0 = 无闰月） */
function leapMonth(year: number): number {
  return LUNAR_INFO[year - BASE_YEAR] & 0xf;
}

/** 农历 year 年闰月天数（无闰月为 0） */
function leapDays(year: number): number {
  if (!leapMonth(year)) return 0;
  const info = LUNAR_INFO[year - BASE_YEAR];
  return info & 0x10000 ? 30 : 29;
}

/** 农历 year 年 month 月（非闰）天数 */
function monthDays(year: number, month: number): number {
  const info = LUNAR_INFO[year - BASE_YEAR];
  return info & (0x10000 >> month) ? 30 : 29;
}

/** 农历 year 年总天数 */
function yearDays(year: number): number {
  let sum = 348; // 12 个月 × 29 天
  const info = LUNAR_INFO[year - BASE_YEAR];
  for (let mask = 0x8000; mask > 0x8; mask >>= 1) {
    if (info & mask) sum += 1;
  }
  return sum + leapDays(year);
}

/** 农历日期 */
export interface LunarDate {
  /** 农历年（如 2026） */
  year: number;
  /** 农历月 1-12 */
  month: number;
  /** 农历日 1-30 */
  day: number;
  /** 是否闰月 */
  isLeap: boolean;
  /** 干支年（如「丙午」） */
  ganZhi: string;
  /** 生肖（如「马」） */
  zodiac: string;
  /** 月名（如「十月」「闰六月」） */
  monthName: string;
  /** 日名（如「廿一」） */
  dayName: string;
  /** 月+日（如「十月廿一」） */
  text: string;
}

/**
 * 公历日期转农历
 *
 * @param date 任意 Date（按本地时区的年月日取值）
 */
export function toLunar(date: Date): LunarDate {
  // 以本地 0 点为基准，避免跨时区把日期算偏一天
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());

  let offset = Math.floor((utc - BASE_DATE) / 86400000);
  if (offset < 0) offset = 0;

  // 逐年扣减，定位农历年
  let year = BASE_YEAR;
  while (year < BASE_YEAR + LUNAR_INFO.length && offset >= yearDays(year)) {
    offset -= yearDays(year);
    year += 1;
  }

  // 逐月扣减，定位农历月（含闰月）
  const leap = leapMonth(year);
  let month = 1;
  let isLeap = false;
  while (month <= 12) {
    const days = isLeap ? leapDays(year) : monthDays(year, month);
    if (offset < days) break;

    offset -= days;

    // 闰月在当月之后插入
    if (leap === month && !isLeap) {
      isLeap = true;
    } else {
      if (isLeap) isLeap = false;
      month += 1;
    }
  }

  const day = offset + 1;
  const ganZhi = GAN[(year - 4) % 10] + ZHI[(year - 4) % 12];
  const zodiac = ZODIAC[(year - 4) % 12];
  const monthName = (isLeap ? "闰" : "") + MONTH_NAMES[month - 1];
  const dayName = DAY_NAMES[day - 1];

  return {
    year,
    month,
    day,
    isLeap,
    ganZhi,
    zodiac,
    monthName,
    dayName,
    text: `${monthName}${dayName}`,
  };
}

/** 星期（一 / 二 … 日） */
const WEEK_NAMES = ["日", "一", "二", "三", "四", "五", "六"] as const;

/** 日历风格的日期信息（首页打卡框直接用） */
export interface CalendarInfo {
  /** 公历日，如 29 */
  day: number;
  /** 公历月，如 11 */
  month: number;
  /** 「11/29」 */
  shortDate: string;
  /** 「2026年11月29日」 */
  fullDate: string;
  /** 「周六」 */
  week: string;
  /** 农历，如「十月廿一」 */
  lunarText: string;
  /** 干支年 + 生肖，如「丙午马年」 */
  lunarYear: string;
}

/** 生成日历信息 */
export function toCalendar(date: Date): CalendarInfo {
  const lunar = toLunar(date);
  return {
    day: date.getDate(),
    month: date.getMonth() + 1,
    shortDate: `${date.getMonth() + 1}/${date.getDate()}`,
    fullDate: `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`,
    week: `周${WEEK_NAMES[date.getDay()]}`,
    lunarText: lunar.text,
    lunarYear: `${lunar.ganZhi}${lunar.zodiac}年`,
  };
}
