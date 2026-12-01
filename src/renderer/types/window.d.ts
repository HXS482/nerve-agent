import type { ClaudeAPI } from '../../preload/index'

declare global {
  interface Window {
    claude: ClaudeAPI
  }
}

export {}
