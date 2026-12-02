import { useRoutineStore } from '../../stores/routineStore'
import { BotAvatar } from '../BotList'
import type { StageReceipt } from '../../adapters/stageAdapter'

/**
 * 目标 Bot 窗口里的派工回执。
 *
 * 这一屏本来就该是空的 —— B 只是被派去干活，没跟用户说话。强行给它一段正文
 * 反而会让人以为 B 在自言自语。所以只放一张窄卡：谁派的、做完了。
 */
export function StageReceipts({ receipts }: { receipts: StageReceipt[] }) {
  const bots = useRoutineStore((s) => s.bots)

  return (
    <div className="stage-receipts">
      {receipts.map((r) => {
        const from = bots.find((b) => b.id === r.fromBotId)
        const label = r.fromName || from?.name || r.fromBotId || 'Bot'
        return (
          <div key={`${r.fromBotId}:${r.at}`} className="stage-receipt" title={r.task ? `委派内容：${r.task}` : undefined}>
            <span className="stage-receipt-ico" aria-hidden>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            </span>
            {from ? <BotAvatar bot={from} size={18} animate={false} /> : null}
            <span className="stage-receipt-text">
              已完成来自 <b>{label}</b> 的委派
            </span>
          </div>
        )
      })}
    </div>
  )
}
