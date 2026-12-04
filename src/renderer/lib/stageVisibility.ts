import type { StageCanvasSection } from '../adapters/stageAdapter'

/**
 * Stage 画布的「看谁」规则。
 *
 * ## 为什么需要这个
 *
 * 统一画布（`buildStageCanvas`）把所有 Bot 最近那一轮都排在同一屏上。它的初衷是
 * 「一眼看清谁交了什么」，但日常用法是**跟当前这只 Bot 对话** —— 屏幕上却铺着
 * chovey 的天气、nerve 的榜单、gaode 的晨报，反而看不清自己在跟谁聊。
 *
 * 同时又不能一刀切只留当前 Bot：用户让主 Bot 派活给别的 Bot 时，
 * 必须看得见它们真的在跑、以及回来了没有。
 *
 * 所以规则是一条**带例外的默认**：
 *   默认只看当前会话那一段；
 *   被派出去干活的 Bot 自动放出（它们在跑，用户要看进度）；
 *   用户手动切「全部」就全看。
 *
 * ## 为什么按 sessionId 判，不按 botId
 *
 * 交接答复（`relayed`）是用**被派工那只 Bot** 的落款写进**发起方会话**的。
 * 如果按 botId 过滤，这类段落会被自己的 botId 判成「不是当前 Bot」而整段消失 ——
 * 而它恰恰是这个会话里最重要的话。按 sessionId 判的话它天然命中。
 */

export type CanvasScope = 'current' | 'all'

export interface VisibilityInput {
  /** 锚点：当前打开的会话。null = 还没有会话，此时不隐藏任何段 */
  anchorSessionId: string | null
  /** 'current' = 只看当前对话；'all' = 全看 */
  scope: CanvasScope
  /** 用户或系统手动放出的 Bot（botId） */
  revealedBots: Readonly<Record<string, true>>
}

/**
 * 一段是否可见。
 *
 * 三条放行条件，任一成立即可：
 *   1. 用户切了「全部」—— 手动选择永远压过默认；
 *   2. 这段属于当前会话 —— 包括交接答复（它也落在当前会话里）；
 *   3. 这只 Bot 被显式放出 —— 派工中，或用户刚点过它。
 *
 * `anchorSessionId` 为空时全放：还没有会话的时候隐藏任何东西都是错的，
 * 用户会面对一块空白却不知道为什么。
 */
export function isSectionVisible(
  section: StageCanvasSection,
  input: VisibilityInput,
): boolean {
  if (input.scope === 'all') return true
  if (!input.anchorSessionId) return true
  if (section.sessionId === input.anchorSessionId) return true
  if (section.botId && input.revealedBots[section.botId]) return true
  return false
}

export function filterVisible<S extends StageCanvasSection>(
  sections: readonly S[],
  input: VisibilityInput,
): S[] {
  return sections.filter((s) => isSectionVisible(s, input))
}

/**
 * 这次派工该放出哪些 Bot。
 *
 * `workingBots` 的 value 是**发起方会话 id**（threadId），不是被派工者自己的会话。
 * 所以判据是「这只 Bot 正在为当前会话干活」—— 别的会话发起的派工不该冒出来。
 *
 * 只增不减：跑完之后仍然留着（见 stageStore 的 `revealedBots` 注释，
 * 「跑完就立刻消失」会让刚回来的答复闪一下就不见了）。
 */
export function botsToReveal(
  workingBots: Readonly<Record<string, string>>,
  anchorSessionId: string | null,
): string[] {
  if (!anchorSessionId) return []
  return Object.entries(workingBots)
    .filter(([, threadId]) => threadId === anchorSessionId)
    .map(([botId]) => botId)
}

/**
 * 有没有被藏起来的段。
 *
 * 用来决定「全部 N 段」那个开关要不要出现。**只要藏了东西就必须显示入口** ——
 * 把入口藏起来等于让用户永远不知道还有别的 Bot 在说话。
 */
export function hiddenSectionCount(
  allSections: readonly StageCanvasSection[],
  visibleSections: readonly StageCanvasSection[],
): number {
  return Math.max(0, allSections.length - visibleSections.length)
}
