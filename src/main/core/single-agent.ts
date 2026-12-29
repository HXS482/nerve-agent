/**
 * The product has one personal agent. Legacy bots/*.json records remain as
 * identity storage so existing appearance/settings can be migrated without
 * destroying data, but every runtime path must resolve through this adapter.
 */
import type { BotInfo, BotRegistry } from './bot-registry'

export async function resolveSingleAgent(registry: Pick<BotRegistry, 'list' | 'getDefault'>): Promise<BotInfo> {
  // getDefault() is the single reconciler (including clearing duplicate
  // isDefault flags from older or hand-edited files).
  return registry.getDefault()
}
