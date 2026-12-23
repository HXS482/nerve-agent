import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Glass } from 'glisse'
import { useChatStore } from '../../stores/chatStore'

interface Props {
  inResultSpace: boolean
  onToggleSpace: () => void
  onOpenSettings: () => void
  onOpenAccount: () => void
}

// Stage 顶栏账号头像：点击弹二级菜单（切换空间 / 账号 / 主题切换 / 设置）
// 关闭走 document mousedown 而不是全屏遮罩：顶栏是 z-30 层，遮罩被压在里面，
// 点会话 FAB（z-55）、时间轴（z-35）这些更上面的层就关不掉菜单
export function StageAvatar({ inResultSpace, onToggleSpace, onOpenSettings, onOpenAccount }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null)
  const theme = useChatStore((s) => s.theme)
  const setTheme = useChatStore((s) => s.setTheme)
  const profileName = useChatStore((s) => s.profileName)
  const profileAvatar = useChatStore((s) => s.profileAvatar)
  const isLight = theme === 'light'
  // 胶囊文案：未设昵称时回退 Admin；头像未设时回退内置默认图
  const displayName = profileName.trim() || 'Admin'

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null)
      return
    }
    const anchor = ref.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    setMenuPos({ top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) })
  }, [open])

  // 通知弹层和头像菜单都走浏览器 popover 顶层；菜单打开得晚，因此会压在通知之上。
  useEffect(() => {
    if (!open) return
    const menu = menuRef.current
    if (!menu || typeof menu.showPopover !== 'function') return
    try {
      if (!menu.matches(':popover-open')) menu.showPopover()
    } catch {
      // 非 Chromium 环境没有顶层 popover 时退回普通绝对定位。
    }
    return () => {
      try {
        if (menu.matches(':popover-open')) menu.hidePopover()
      } catch {
        // 元素卸载时浏览器会自动把 popover 移出顶层。
      }
    }
  }, [open])

  return (
    <div className="stage-avatar-root" ref={ref}>
      {open && (
        <Glass
          ref={menuRef}
          popover="manual"
          variant="clear"
          className="stage-avatar-menu"
          style={{
            ['--lg-blur' as string]: '2px',
            ...(menuPos ? { position: 'fixed', top: menuPos.top, right: menuPos.right } : null),
          }}
        >
          <button
            className="fab-menu-item"
            onClick={() => { setOpen(false); onToggleSpace() }}
          >
            {inResultSpace ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M11 18l-6-6 6-6" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12h18" />
                <circle cx="7.5" cy="12" r="2" />
                <circle cx="15.5" cy="12" r="2" />
              </svg>
            )}
            {inResultSpace ? '返回画布' : '结果空间'}
          </button>
          <div className="stage-avatar-menu-divider" />
          {/* 账号面板：独立毛玻璃浮层（AccountPanel，挂 StageShell 根层级） */}
          <button className="fab-menu-item" onClick={() => { setOpen(false); onOpenAccount() }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21v-1a7 7 0 0114 0v1" />
            </svg>
            账号
          </button>
          {/* 主题切换：dark ↔ light 二态循环 */}
          <button
            className="fab-menu-item"
            onClick={() => setTheme(isLight ? 'dark' : 'light')}
          >
            {isLight ? (
              // 太阳（当前 light，点击去 dark）
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
              </svg>
            ) : (
              // 月亮（当前 dark/其他，点击去 light）
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
              </svg>
            )}
            主题：{isLight ? 'Light' : 'Dark'}
          </button>
          <button className="fab-menu-item" onClick={() => { setOpen(false); onOpenSettings() }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82.33l.06.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.32 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
            </svg>
            设置
          </button>
        </Glass>
      )}
      <Glass
        variant="clear"
        interactive
        role="button"
        tabIndex={0}
        className="stage-avatar-btn"
        style={{ ['--lg-blur' as string]: '2px' }}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e: React.KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          setOpen((v) => !v)
        }}
        aria-label="账号"
      >
        <img
          src={profileAvatar || '/assets/avatar.jpg'}
          alt={displayName}
          className="stage-avatar-img"
          draggable={false}
        />
        {/* 悬浮名字胶囊：hover 从头像下方浮现（账号体系未接，昵称在设置面板配置）。
            它也是 Glass —— 但立在玻璃按钮里，会被打上 data-within（组件自己认出来的
            「我在另一块玻璃里」），底色改用内层令牌，不会叠成两层白。 */}
        <Glass variant="clear" className="stage-avatar-name" aria-hidden>{displayName}</Glass>
      </Glass>
    </div>
  )
}
