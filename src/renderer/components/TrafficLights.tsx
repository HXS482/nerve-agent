import { Glass } from 'glisse'

/**
 * 窗口红绿灯（关闭 / 最小化 / 最大化）。
 *
 * 三颗点包在一枚 glisse 的 <Glass> 胶囊里，材质跟输入面板、模型菜单同一套
 * —— 不覆盖任何令牌，吃组件默认的 clear 档。这样它和界面里其它玻璃浮层
 * 是同一块材质，不会冒出一枚"自己一套"的小玻璃。
 *
 * 图形（× / − / ⤢）只在这个胶囊 hover 时淡入，平时就是三颗纯色点 ——
 * 和 macOS 红绿灯的行为一致，静止时干净，指上去才知道按哪个。
 *
 * 之所以做成组件而不是在两处各写一遍：侧栏顶栏和 stage 顶栏各有一个，
 * 复制一遍就意味着以后「改一处、另一处忘掉」。窗口行为本来就该只有一套。
 */
export function TrafficLights({ style }: { style?: React.CSSProperties }) {
  return (
    <Glass
      variant="clear"
      className="traffic-lights group/tl"
      style={style}
      role="group"
      aria-label="窗口控制"
    >
      <button
        type="button"
        className="traffic-light traffic-light-close"
        title="关闭"
        aria-label="关闭"
        onClick={() => window.claude.windowClose()}
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="#4a0002" strokeWidth="2" strokeLinecap="round">
          <path d="M3 3l6 6M9 3l-6 6" />
        </svg>
      </button>
      <button
        type="button"
        className="traffic-light traffic-light-min"
        title="最小化"
        aria-label="最小化"
        onClick={() => window.claude.windowMinimize()}
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="#5a3e00" strokeWidth="2" strokeLinecap="round">
          <path d="M2 6h8" />
        </svg>
      </button>
      <button
        type="button"
        className="traffic-light traffic-light-max"
        title="最大化 / 还原"
        aria-label="最大化"
        onClick={() => window.claude.windowMaximize()}
      >
        <svg viewBox="0 0 12 12" fill="none" stroke="#003a00" strokeWidth="1.5" strokeLinecap="round">
          <path d="M2 8l4-4 4 4M2 4l4 4 4-4" />
        </svg>
      </button>
    </Glass>
  )
}
