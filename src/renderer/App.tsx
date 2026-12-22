import { useClaude } from './hooks/useClaude'
import { useChatStore } from './stores/chatStore'
import { StageShell } from './components/Stage/StageShell'
import { isVideoBg, isHtmlBg } from './components/Stage/StageBgMedia'
import { useStageStore } from './stores/stageStore'
import { SettingsPanel } from './components/SettingsPanel'
import { ProjectPalette } from './components/ProjectPalette'
import { AskUserCard } from './components/AskUserCard'
import { ResizeBorder } from './components/ResizeBorder'
import { useState, useEffect } from 'react'

export default function App() {
  const claude = useClaude()
  const theme = useChatStore((s) => s.theme)
  const stageBg = useChatStore((s) => s.stageBg)
  const stageBgBlur = useChatStore((s) => s.stageBgBlur)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  useEffect(() => {
    const apply = (maximized: boolean) => {
      document.documentElement.setAttribute('data-window-maximized', maximized ? 'true' : 'false')
    }
    void window.claude.windowIsMaximized?.().then(apply).catch(() => {})
    const off = window.claude.onMaximizedChanged?.(apply)
    return () => off?.()
  }, [])

  return (
    <div
      className="app-shell-root h-screen w-screen flex overflow-hidden"
      style={{
        background: 'transparent',
        borderRadius: 'var(--app-window-radius)',
        clipPath: 'inset(0 round var(--app-window-radius))',
        border: '1.5px solid var(--stage-window-border)',
      }}
    >
      <div
        className="stage-frame-bg"
        style={{
          ['--stage-bg-blur' as string]: `${stageBgBlur}px`,
          ...(stageBg && !isHtmlBg(stageBg)
            ? isVideoBg(stageBg)
              ? { background: 'var(--stage-frame)' }
              : { backgroundImage: `url("${stageBg}")` }
            : stageBg && isHtmlBg(stageBg)
              ? { background: 'var(--stage-frame)' }
              : { display: 'none' }),
        } as React.CSSProperties}
      />
      <StageShell claude={claude} onOpenSettings={() => setSettingsOpen(true)} />
      <div className="stage-frame-frost" />
      <div className="stage-frame-ring" />

      {settingsOpen && (
        <SettingsPanel
          config={claude.config}
          onUpdateConfig={claude.updateConfig}
          onOpenProjectPicker={() => useStageStore.getState().setProjectPickerOpen(true)}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <ProjectPalette onSelect={claude.selectProject} />
      <AskUserCard />
      <ResizeBorder />
    </div>
  )
}
