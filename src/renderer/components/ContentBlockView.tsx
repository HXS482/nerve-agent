import React, { useState } from 'react'
import { useImageSrc } from '../hooks/useImageSrc'
import type { ContentBlock } from '../../shared/types'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
/**
 * 图片路径的归一化键：只取文件名，统一小写、正斜杠。
 *
 * 同一张图在这条消息里会以两种形态各出现一次：
 *   1. 正文里的 markdown 链接（模型自己写的 `![](H:\...\x.png)`）
 *   2. 系统追加的 image block（产物图自动入消息）
 * 两条路径的写法可能一个反斜杠一个正斜杠，所以按键比对而不是直接比字符串。
 */
function imageKey(src: string): string {
  const base = src.split(/[\/]/).pop() ?? src
  return base.toLowerCase()
}

const IMAGE_PATH_RE = /(?<!\w)[\w\\/:\-.]+\.(?:png|jpe?g|gif|webp|svg|bmp)\b/gi

function isImageUrl(src: string): boolean {
  return /^https?:\/\//i.test(src)
}

function ImageView({ src }: { src: string }) {
  const [error, setError] = useState(false)
  const label = src.split(/[/\\]/).pop() || src
  const isLocal = !src.startsWith('data:') && !isImageUrl(src)
  const localSrc = useImageSrc(isLocal ? src : null)
  if (error) {
    return (
      <div className="my-2 px-3 py-2 rounded-lg text-xs" style={{ background: 'var(--bg-surface-container)', color: 'var(--text-outline)', border: '1px solid var(--border-subtle)' }}>
        Image not found: {label}
      </div>
    )
  }

  const resolved = isLocal ? (localSrc ?? '') : src

  return (
    <div style={{ marginTop: 6 }}>
      {resolved && (
        <img
          src={resolved}
          alt={label}
          className="rounded-xl max-w-full max-h-[512px] object-contain"
          style={{ border: '1px solid var(--border-subtle)', display: 'block' }}
          onError={() => setError(true)}
        />
      )}
    </div>
  )
}

function extractText(children: React.ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(extractText).join('')
  if (React.isValidElement(children) && (children as any).props.children)
    return extractText((children as any).props.children)
  return ''
}

function CodeBlock({ language, codeText, children }: {
  language?: string; codeText?: string; children: React.ReactNode
}) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    if (!codeText) return
    navigator.clipboard.writeText(codeText).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }).catch(() => {})
  }
  const hasHeader = !!language || !!codeText
  const lines = codeText?.split('\n') || []
  const showLineNumbers = !!language && lines.length > 3

  return (
    <div className="group/code" style={{ borderRadius: '8px', overflow: 'hidden', marginBlock: '0.75rem', border: '1px solid var(--border-subtle)', fontFamily: "'JetBrains Mono', 'Fira Code', var(--font-mono)" }}>
      {hasHeader && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 10px', background: 'var(--bg-surface-container)' }}>
          {language ? (
            <span style={{ fontSize: '10px', color: 'var(--text-outline-variant)', fontFamily: 'var(--font-mono)' }}>
              {language}
            </span>
          ) : <span />}
          {codeText && (
            <button
              onClick={handleCopy}
              className="flex items-center gap-1 opacity-0 group-hover/code:opacity-100 transition-opacity"
              style={{ fontSize: '10px', color: copied ? '#34d399' : 'var(--text-outline-variant)', background: 'transparent', border: 'none', cursor: 'pointer', padding: '2px 4px', borderRadius: 'var(--radius-sm)' }}
            >
              {copied ? (
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 8l3.5 3.5L13 5" />
                </svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="5" y="5" width="8" height="8" rx="1.5" />
                  <path d="M3 11V3.5A.5.5 0 013.5 3H11" />
                </svg>
              )}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          )}
        </div>
      )}
      <div style={{ display: 'flex', background: 'var(--bg-surface-container-lowest)', overflowX: 'auto' }}>
        {showLineNumbers && (
          <div
            style={{
              padding: '8px 0',
              paddingRight: '8px',
              paddingLeft: '10px',
              textAlign: 'right',
              userSelect: 'none',
              color: 'var(--text-outline-variant)',
              fontSize: '11px',
              lineHeight: '1.65',
              flexShrink: 0,
              minWidth: '32px',
              opacity: 0.5,
            }}
          >
            {lines.map((_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
        )}
        <pre style={{ margin: 0, border: 'none', borderRadius: 0, background: 'transparent', overflowX: 'auto', flex: 1 }}>
          {children}
        </pre>
      </div>
    </div>
  )
}

const MARKDOWN_COMPONENTS = {
  h1: ({ children }: any) => (
    <h1 className="font-bold" style={{ color: 'var(--text-on-surface)', fontSize: 'clamp(18px, calc(18px + 0.3vw), 22px)', lineHeight: 1.3, marginTop: '2em', marginBottom: '0.75em', paddingBottom: '0.5em', borderBottom: '1px solid var(--border-subtle)' }}>
      {children}
    </h1>
  ),
  h2: ({ children }: any) => (
    <h2 className="font-semibold" style={{ color: 'var(--text-on-surface)', fontSize: 'var(--fs-lg)', marginTop: '1.6em', marginBottom: '0.6em', paddingBottom: '0.4em', borderBottom: '1px solid var(--border-subtle)' }}>
      {children}
    </h2>
  ),
  h3: ({ children }: any) => (
    <h3 className="font-semibold" style={{ color: 'var(--text-on-surface)', fontSize: 'var(--fs-md)', marginTop: '1.3em', marginBottom: '0.5em' }}>
      {children}
    </h3>
  ),
  h4: ({ children }: any) => (
    <h4 className="font-bold" style={{ color: 'var(--text-on-surface)', fontSize: 'var(--fs-base)', lineHeight: 1.4, marginTop: '1.1em', marginBottom: '0.4em' }}>
      {children}
    </h4>
  ),
  h5: ({ children }: any) => (
    <h5 className="font-medium" style={{ color: 'var(--text-on-surface-variant)', fontSize: 'var(--fs-sm)', lineHeight: 1.4, marginTop: '1em', marginBottom: '0.3em' }}>
      {children}
    </h5>
  ),
  h6: ({ children }: any) => (
    <h6 className="font-medium" style={{ color: 'var(--text-outline)', fontSize: 'var(--fs-xs)', textTransform: 'uppercase', letterSpacing: '0.04em', lineHeight: 1.4, marginTop: '1em', marginBottom: '0.3em' }}>
      {children}
    </h6>
  ),
  p: ({ children }: any) => (
    <p className="my-4" style={{ color: 'var(--text-on-surface)', lineHeight: '1.7' }}>
      {children}
    </p>
  ),
  code: ({ className, children, node, ...props }: any) => {
    const isInPre = node?.parent?.tagName === 'pre'
    if (!className && !isInPre) {
      return <code style={{ color: '#60a5fa', fontFamily: 'var(--font-mono)' }} {...props}>{children}</code>
    }
    return <code className={className} {...props}>{children}</code>
  },
  pre: ({ children }: any) => {
    let language: string | undefined
    let codeText: string | undefined
    React.Children.forEach(children, (child) => {
      if (React.isValidElement(child) && child.type === 'code') {
        const match = ((child as any).props.className || '').match(/language-(\w+)/)
        if (match) language = match[1]
        codeText = extractText((child as any).props.children)
      }
    })
    return <CodeBlock language={language} codeText={codeText}>{children}</CodeBlock>
  },
  a: ({ children, href }: any) => (
    <a
      href={href}
      className="no-underline hover:underline"
      style={{ color: 'var(--accent-primary)', borderBottom: '1px solid transparent', transition: 'border-color 0.15s' }}
      onMouseEnter={(e) => { e.currentTarget.style.borderBottomColor = 'var(--accent-primary)' }}
      onMouseLeave={(e) => { e.currentTarget.style.borderBottomColor = 'transparent' }}
      onClick={(e) => { e.preventDefault(); window.claude?.openInBrowser?.('url', href) }}
    >
      {children}
    </a>
  ),
  strong: ({ children }: any) => (
    <strong className="font-bold" style={{ color: 'var(--text-on-surface)' }}>
      {children}
    </strong>
  ),
  em: ({ children }: any) => (
    <em className="italic" style={{ color: 'var(--text-on-surface-variant)' }}>
      {children}
    </em>
  ),
  ol: ({ children }: any) => (
    <ol className="my-3" style={{ paddingLeft: '1.5em' }}>
      {children}
    </ol>
  ),
  ul: ({ children }: any) => (
    <ul className="my-3" style={{ paddingLeft: '1.5em' }}>
      {children}
    </ul>
  ),
  li: ({ children }: any) => (
    <li className="leading-relaxed mb-1" style={{ color: 'var(--text-on-surface)', fontSize: '12.5px' }}>
      {children}
    </li>
  ),
  blockquote: ({ children }: any) => (
    <blockquote
      className="border-l-[3px] pl-4 my-3"
      style={{
        borderColor: 'var(--accent-primary)',
        color: 'var(--text-on-surface-variant)',
        background: 'rgba(173, 198, 255, 0.04)',
        borderRadius: '0 var(--radius-sm) var(--radius-sm) 0',
        padding: '8px 14px',
      }}
    >
      {children}
    </blockquote>
  ),
  hr: () => (
    <hr className="my-8" style={{ border: 'none', height: 1, background: 'linear-gradient(90deg, transparent, var(--border-default), transparent)' }} />
  ),
  table: ({ children }: any) => (
    <div className="my-3 overflow-x-auto" style={{ borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
      <table className="w-full" style={{ borderCollapse: 'collapse', fontSize: 'var(--fs-sm)' }}>
        {children}
      </table>
    </div>
  ),
  th: ({ children }: any) => (
    <th
      className="text-left py-2.5 px-3 font-medium text-[11px]"
      style={{
        color: 'var(--text-outline)',
        borderBottom: '2px solid var(--border-default)',
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        background: 'var(--bg-surface-container)',
      }}
    >
      {children}
    </th>
  ),
  td: ({ children }: any) => (
    <td
      className="py-2 px-3"
      style={{
        color: 'var(--text-on-surface)',
        borderBottom: '1px solid var(--border-subtle)',
      }}
    >
      {children}
    </td>
  ),
  img: ({ src, alt }: any) => {
    if (src && IMAGE_PATH_RE.test(src)) {
      return <ImageView src={src} />
    }
    return <img src={src} alt={alt} className="rounded-xl max-w-full max-h-[512px] object-contain my-2" style={{ border: '1px solid var(--border-subtle)' }} />
  },
}

export function ContentBlockView({ block, skipImages }: { block: ContentBlock; skipImages?: Set<string> }) {
  if (block.type === 'image' && block.src) {
    return <ImageView src={block.src} />
  }

  if (block.type === 'text' && block.text) {
    /*
     * 先摘掉「已经有 image block」的 markdown 图片引用。
     *
     * 只在这一处摘：正文里的 ![](x.png)、裸路径 x.png、`x.png` 三种写法
     * 最终都会走到同一个路径，从源头删掉引用比在三个渲染点各拦一次可靠。
     */
    const mdImageRe = /!\[[^\]]*\]\(([^)]+)\)/g
    let text = block.text.replace(mdImageRe, (whole: string, src: string) => {
      const clean = src.trim()
      // 已经有 image block 的：整段删掉（否则同一张图会画两遍）
      if (skipImages?.has(imageKey(clean))) return ''
      // 没有 image block 的：退化成裸路径，交给下面的 split 渲染。
      // 不能原样保留 markdown 语法 —— split(IMAGE_PATH_RE) 会把 "![alt](" 和 ")" 当普通文本留下，
      // 屏幕上就会出现 "![晨报](" 这种残句。
      return clean
    })
    /*
     * 模型自己的引用标记：`[已生成图片: xxx.png]`。
     *
     * 无条件删掉，不比对文件名。原因：
     *   - 这个标记是人写给**历史回放**看的（让模型知道生成过什么），不是给
     *     界面看的；真正的图片由 image block 渲染，标记在任何情况下都是重复。
     *   - 按文件名比对会漏：标记里可能只有一个裸文件名，而 image block 存的是
     *     绝对路径，两边不一定对得上（曾经就是这样漏掉一行断头话）。
     *   - 它必须排在下面那条「裸路径」规则**之前**。后者只认文件名，会把标记
     *     里的路径抹掉却把 `[已生成图片: ` 留在屏幕上。
     */
    text = text.replace(/\[\s*已生成图片[:：][^\]]*\]/g, '')

    // 裸路径 / 反引号路径：按 token 逐个判断，命中就整段抹掉
    text = text.replace(/`?[\w\/:\-.]+\.(?:png|jpe?g|gif|webp|svg|bmp)`?/gi,
      (m: string) => (skipImages?.has(imageKey(m.replace(/`/g, ''))) ? '' : m),
    )
    if (!text.trim()) return null

    // Strip backticks from potential image paths before matching
    const cleaned = text.replace(/`([^`]+\.(?:png|jpe?g|gif|webp|svg|bmp))`/gi, '$1')
    // Split text by image file paths, render images inline
    const parts = cleaned.split(IMAGE_PATH_RE)
    const matches = cleaned.match(IMAGE_PATH_RE) || []
    /*
     * 去重：这条消息已经有 image block 的图，正文里就别再画一遍。
     * 两处都画是「同一张晨报出现两次」的直接原因。
     */
    const already = (src: string) => skipImages?.has(imageKey(src)) ?? false
    if (matches.some((m) => !already(m))) {
      return (
        <div style={{ color: 'var(--text-on-surface)', fontSize: '12.5px', lineHeight: 1.6 }}>
          {parts.map((part, i) => (
            <span key={i}>
              {part && (
                <span className="prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={MARKDOWN_COMPONENTS}>
                    {part}
                  </ReactMarkdown>
                </span>
              )}
              {matches[i] && !already(matches[i]) && <ImageView src={matches[i]} />}
            </span>
          ))}
        </div>
      )
    }
    return (
      <div
        className="prose"
        data-slot="message-bubble-content"
        style={{
          color: 'var(--text-on-surface)',
          fontSize: '12.5px',
          lineHeight: 1.6,
        }}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeHighlight, { detect: false }]]}
          components={MARKDOWN_COMPONENTS}
        >
          {text}
        </ReactMarkdown>
      </div>
    )
  }

  return null
}

