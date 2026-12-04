import type { StageCanvasSection } from '../../adapters/stageAdapter'

/**
 * 段落的折叠策略。
 *
 * 问题：几只 Bot 同时交付时，统一画布会一路长下去 —— 每段都是「头像 + 一句提问 +
 * 长篇正文 + 若干产物」，屏幕被塞满，反而分不清哪一段跟自己有关。
 *
 * 折中不是「全部收起」也不是「全部展开」，而是一份**目录**：
 *   - 最新的几段展开（那是你刚在看的东西）；
 *   - 更早的段收起成一行胶囊（谁、什么时候、一句摘要）；
 *   - 正在干活的那段永远展开（要看得见它在做什么）；
 *   - 用户点过的段按用户的意思来，不再被自动策略改回去。
 *
 * 纯函数，方便钉住规则：自动与手动的优先级是最容易悄悄写反的地方。
 */

/** 默认自动展开的段数：再多就滚出屏幕了 */
export const AUTO_EXPAND_LAST = 2

export interface CollapseOptions {
  /** 自动展开最后几段 */
  expandLast?: number
  /** 是否始终展开正在产出的段（默认 true） */
  keepStreamingOpen?: boolean
}

/**
 * 算出每段是否折叠。
 *
 * manual 里显式写过的段一律以它为准 —— 哪怕那是「最新一段」，
 * 用户既然收起了它，就说明他现在想看别处。
 */
export function resolveCollapsed(
  sections: readonly StageCanvasSection[],
  manual: Readonly<Record<string, boolean>>,
  opts: CollapseOptions = {},
): Map<string, boolean> {
  const expandLast = opts.expandLast ?? AUTO_EXPAND_LAST
  const keepStreamingOpen = opts.keepStreamingOpen ?? true
  const out = new Map<string, boolean>()
  const autoFrom = Math.max(0, sections.length - expandLast)

  sections.forEach((section, index) => {
    const explicit = manual[section.id]
    if (explicit !== undefined) {
      out.set(section.id, explicit)
      return
    }
    if (keepStreamingOpen && (section.streaming || section.awaiting)) {
      out.set(section.id, false)
      return
    }
    out.set(section.id, index < autoFrom)
  })
  return out
}

/**
 * 折叠态下那一行写什么。
 *
 * 收起不是隐藏，是换一种读法：每行要说清「大概说了什么」，让用户扫一眼就能
 * 决定要不要展开。所以正文第一行截断 + 产物数量，而不是一句「已折叠」。
 */
export function sectionSummary(section: StageCanvasSection, max = 64): string {
  const firstLine = section.text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  const clip = firstLine.length > max ? `${firstLine.slice(0, max)}…` : firstLine
  const cards = section.cards.length
  if (clip && cards > 0) return `${clip} · ${cards} 件产物`
  if (clip) return clip
  if (cards > 0) return `${cards} 件产物`
  return section.awaiting ? '正在处理…' : '（无正文）'
}

/** 「全部收起 / 全部展开」按当前多数状态翻转：一半以上收起时就去展开 */
export function bulkTarget(collapsedFlags: ReadonlyMap<string, boolean>): boolean {
  let collapsed = 0
  for (const flag of collapsedFlags.values()) if (flag) collapsed++
  return collapsed * 2 <= collapsedFlags.size
}
