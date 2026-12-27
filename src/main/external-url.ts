/**
 * 交给系统浏览器打开的链接只放行 http(s)。
 *
 * 链接来源包括模型输出的 Markdown、页面 window.open 和 MCP 服务端给的
 * OAuth 授权地址——这些都不是可信输入。file://、自定义协议之类一旦
 * 交给 shell.openExternal，等于让外部内容决定本机打开什么程序。
 * 本地文件走 shell.openPath 的显式路径，不经过这里。
 */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}
