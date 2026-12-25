import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowLeft02Icon,
  BlackHoleIcon,
  Moon02Icon,
  Settings02Icon,
  Sun03Icon,
  UserAccountIcon,
} from '@hugeicons/core-free-icons'
import { Glass } from 'glisse'
import { useChatStore } from '../../stores/chatStore'
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
  GlassMenuTrigger,
} from '@/components/liquid-glass/glass-menu'

interface Props {
  inResultSpace: boolean
  onToggleSpace: () => void
  onOpenSettings: () => void
  onOpenAccount: () => void
}

// Stage 顶栏账号头像：点击弹二级菜单（切换空间 / 账号 / 主题切换 / 设置）。
// 菜单用 Liquid Glass 的 GlassMenu，玻璃从头像按钮直接长出。
export function StageAvatar({ inResultSpace, onToggleSpace, onOpenSettings, onOpenAccount }: Props) {
  const theme = useChatStore((s) => s.theme)
  const setTheme = useChatStore((s) => s.setTheme)
  const profileName = useChatStore((s) => s.profileName)
  const profileAvatar = useChatStore((s) => s.profileAvatar)
  const isLight = theme === 'light'
  // 胶囊文案：未设昵称时回退 Admin；头像未设时回退内置默认图
  const displayName = profileName.trim() || 'Admin'

  return (
    <div className="stage-avatar-root">
      <GlassMenu>
        <GlassMenuTrigger className="stage-avatar-btn" aria-label="账号">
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
        </GlassMenuTrigger>
        <GlassMenuContent
          align="end"
          className="stage-avatar-menu-content"
          style={{
            ['--spacing' as string]: '0.225rem',
            ['--radius-2xl' as string]: '0.9rem',
            ['--radius-3xl' as string]: '1.35rem',
            ['--font-weight-medium' as string]: '400',
            fontSize: '13px',
          }}
        >
          <GlassMenuItem onSelect={onToggleSpace}>
            <HugeiconsIcon icon={inResultSpace ? ArrowLeft02Icon : BlackHoleIcon} />
            {inResultSpace ? '返回画布' : '事件世界'}
          </GlassMenuItem>
          <GlassMenuSeparator className="stage-avatar-menu-separator" />
          <GlassMenuItem onSelect={onOpenAccount}>
            <HugeiconsIcon icon={UserAccountIcon} />
            账号
          </GlassMenuItem>
          <GlassMenuItem onSelect={() => setTheme(isLight ? 'dark' : 'light')}>
            <HugeiconsIcon icon={isLight ? Sun03Icon : Moon02Icon} />
            主题：{isLight ? 'Light' : 'Dark'}
          </GlassMenuItem>
          <GlassMenuItem onSelect={onOpenSettings}>
            <HugeiconsIcon icon={Settings02Icon} />
            设置
          </GlassMenuItem>
        </GlassMenuContent>
      </GlassMenu>
    </div>
  )
}
