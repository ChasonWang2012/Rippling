/**
 * 数据访问层 — 统一导出
 *
 * 所有数据库查询函数的单一入口。
 * 路由层只需 import from "@/db" 即可访问全部 DAL 函数。
 */

// 帖子 / 评论
export {
  getPostById,
  listPostsByParent,
  listUserPosts,
  listUserComments,
  listBlockPosts,
  createPost,
  createPostWithVisibility,
  updatePostContent,
  softDeletePost,
  pinPost,
} from "./post";

// 用户资料
export {
  getUserProfileById,
  getUserProfileByUsername,
  getUserPublicProfile,
  userExists,
  updateUsername,
  countRecentUsernameChanges,
  updateAvatar,
  updatePermissions,
  deactivateUser,
  reactivateUser,
  incrementViolationCount,
  resetViolationCount,
  getUserViolationCount,
  setUserPermissionsDirect,
  getUserPermissions,
  updateUserNameColor,
  getAdminUserInfo,
  listUsersForAdmin,
  setUserPermissions,
  banUser,
  unbanUser,
  resetUserViolations,
  listUserDevices,
  deleteUserDevice,
  setMainUserDevice,
} from "./user";
export type { AdminUserInfo, UserPublicProfile, UserDeviceInfo } from "./user";

// 管理日志
export { writeAdminLog, listAdminLogs } from "./adminLog";
export type { WriteAdminLogData, AdminLogInfo, AdminLogFilters } from "./adminLog";

// 站点配置
export { getSiteConfig, updateSiteConfig } from "./siteConfig";
export type {
  SiteConfig,
  SiteConfigTheme,
  SiteConfigRecommendWeights,
  SiteConfigNameColors,
  SiteConfigAutoBlock,
} from "./siteConfig";

// 归档查看器
export { listArchiveFiles, getArchiveFileContent } from "./archiveViewer";
export type { ArchiveFileInfo } from "./archiveViewer";

// 帖子 / 评论展示信息附加
export {
  enrichPosts,
  enrichPost,
  getPostAuthorBrief,
  getTargetLikeCount,
  getChildCommentCount,
} from "./enrichment";
export type { EnrichedPost, PostAuthorBrief } from "./enrichment";

// 点赞
export { toggleLike, getLikeCount, getUserLiked } from "./likes";

// 表白墙
export {
  getConfessionById,
  listConfessions,
  createConfession,
  softDeleteConfession,
} from "./confession";

// 大事记
export {
  listTimelineEvents,
  getTimelineEventById,
  submitTimeline,
  reviewTimeline,
  listUserTimelines,
  getTimelineReviewInfo,
  createTimelineComment,
  createTimelineFromTicket,
} from "./timeline";

// 投票
export {
  listVotes,
  createVote,
  getVoteById,
  castVote,
  closeVote,
} from "./vote";

// 关注
export {
  followUser,
  unfollowUser,
  isFollowing,
  listFollowers,
  listFollowing,
} from "./follow";

// 提问箱
export {
  getQuestionBox,
  setQuestionBoxEnabled,
  createQuestion,
  answerQuestion,
  listQuestions,
  softDeleteQuestion,
} from "./question";

// 工单
export {
  createTicket,
  listTickets,
  listTicketsByType,
  getMyTickets,
  getMyVerificationTicket,
  getRecentTickets,
  getTicketById,
  updateTicketStatus,
  listReportQueue,
  countOpenReports,
} from "./ticket";
export type { TicketInfo, ReportQueueItem } from "./ticket";

// 板块
export {
  createBlock,
  getBlockById,
  listBlocks,
  joinRequest,
  approveJoin,
  updateMemberPermissions,
  lockBlock,
  unlockBlock,
  deleteBlock,
  listBlockMembers,
  removeBlockMember,
  addToBlockBlacklist,
  removeFromBlockBlacklist,
  listBlockBlacklist,
  listMyBlocks,
  listMyPendingJoinRequests,
  transferBlockOwnership,
  leaveBlock,
  getBlockJoinRequests,
  rejectJoinRequest,
  BLOCK_OWNER_PERMISSIONS,
  BLOCK_DEFAULT_MEMBER_PERMISSIONS,
} from "./block";
export type { BlockBlacklistInfo } from "./block";

// 推荐流
export { listRecommendations, listHotPosts } from "./recommend";

// 收藏夹
export {
  toggleFavorite,
  isFavorited,
  listFavoritedKeys,
  listFavoritePosts,
  FAVORITE_TARGET_TYPES,
} from "./favorite";
export type { FavoriteItem } from "./favorite";

// 置顶
export { pinItem, unpinItem, listActivePinned, listPinnedRefs } from "./pinned";

// 搜索
export {
  searchPosts,
  searchComments,
  searchUsers,
  searchBlocks,
  searchTimeline,
  searchConfessions,
  searchAll,
} from "./search";

// 通知
export {
  createNotification,
  listUserNotifications,
  getUnreadCount,
  deleteNotification,
} from "./notification";

// @ 提醒
export { notifyMentions, resolveMentionTargets } from "./mention";
export type { MentionTarget } from "./mention";

// 活跃度与名字颜色档位
export {
  ACTIVITY_POINTS,
  addActivityPoints,
  touchDailyLogin,
  getActivityInfo,
  purchaseColorTier,
  todayInChina,
  type ActivityInfo,
  type PurchaseCode,
  type PurchaseResult,
} from "./activity";

// 每日打卡（每日一签）
export {
  CHECKIN_POINTS,
  getCheckinState,
  performCheckin,
  getCheckinLeaderboard,
  type CheckinState,
  type CheckinResult,
  type LeaderboardEntry,
  type LeaderboardRange,
  type LeaderboardResult,
} from "./checkin";

// 分类信息（失物招领 / 二手市场）
export {
  setPostMeta,
  getPostMeta,
  updatePostMetaState,
  listClassified,
  countClassified,
  getClassifiedAuthor,
  CLASSIFIED_STATES,
  CLASSIFIED_DEFAULT_STATE,
  MARKET_CONDITIONS,
} from "./classified";

// 犇犇（短动态）
export {
  BENBEN_KIND,
  BENBEN_STATE,
  markBenben,
  extractBenbenImages,
  composeBenbenContent,
  listBenben,
  countFollowing,
  getPostKind,
} from "./benben";
export type { BenbenPost, BenbenScope } from "./benben";
export type {
  ClassifiedKind,
  ClassifiedMeta,
  ClassifiedItem,
  ClassifiedData,
  ClassifiedMetaInput,
  LostFoundData,
  LostFoundSub,
  LostFoundState,
  MarketData,
  MarketState,
  MarketCondition,
} from "./classified";
