import type { NerveAPI } from '../../preload/index'

declare global {
  interface Window {
    nerve: NerveAPI
  }
}

export {}
