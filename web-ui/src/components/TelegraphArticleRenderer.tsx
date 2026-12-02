import React, { useState } from 'react'
import { X, ZoomIn } from 'lucide-react'
import type { TelegraphArticle, TelegraphNode } from '../types'

// Shared in-memory session cache across side drawer & standalone page
export const ARTICLE_MEM_CACHE = new Map<string, TelegraphArticle>()

const ArticleImage: React.FC<{
  src: string
  alt?: string
  onZoom?: (src: string, alt?: string) => void
}> = ({ src, alt, onZoom }) => {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)

  if (failed) return null

  return (
    <div
      onClick={() => loaded && onZoom?.(src, alt)}
      className={`group/img relative overflow-hidden rounded-2xl ${
        loaded && onZoom ? 'cursor-zoom-in' : ''
      }`}
      style={{
        backgroundColor: 'var(--g-subtle)',
        border: '1px solid var(--g-rule)',
      }}
    >
      {!loaded && (
        <div
          className="w-full h-56 animate-pulse"
          style={{ backgroundColor: 'var(--g-subtle)' }}
        />
      )}
      <img
        src={src}
        alt={alt || ''}
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className={`w-full h-auto max-h-[560px] object-contain mx-auto transition-opacity duration-300 ${
          loaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
        }`}
      />
      {loaded && onZoom && (
        <span
          className="absolute bottom-3 right-3 p-1.5 rounded-full opacity-0 group-hover/img:opacity-90 gallery-transition pointer-events-none"
          style={{ backgroundColor: 'rgba(20, 20, 18, 0.72)', color: '#fff' }}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </span>
      )}
    </div>
  )
}

export const ImageLightbox: React.FC<{
  src: string
  alt?: string
  onClose: () => void
}> = ({ src, alt, onClose }) => (
  <div
    className="fixed inset-0 z-[70] flex items-center justify-center p-4 sm:p-8 bg-black/85 backdrop-blur-sm cursor-zoom-out"
    onClick={onClose}
  >
    <button
      type="button"
      onClick={onClose}
      className="absolute top-4 right-4 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition"
      aria-label="关闭大图预览"
    >
      <X className="w-5 h-5" />
    </button>
    <img
      src={src}
      alt={alt || ''}
      onClick={(e) => e.stopPropagation()}
      className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl cursor-default"
    />
  </div>
)

export function renderTelegraphNodeList(
  nodes: TelegraphNode[] | undefined,
  keyPrefix: string,
  comfortable: boolean,
  isTopLevel = false,
  onZoom?: (src: string, alt?: string) => void,
): React.ReactNode[] {
  if (!nodes || nodes.length === 0) return []

  const bodyTextCls = comfortable
    ? 'text-[17.5px] leading-[1.96]'
    : 'text-[16px] leading-[1.88]'

  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`

    if (typeof node === 'string') {
      const trimmed = node.trim()
      if (isTopLevel) {
        if (!trimmed) return null
        if (idx === 0 && trimmed.length < 140) {
          return (
            <p
              key={key}
              className="text-[13px] tracking-[0.01em] pb-1"
              style={{ color: 'var(--g-muted)' }}
            >
              {trimmed}
            </p>
          )
        }
        return (
          <p key={key} className={`${bodyTextCls} max-w-[68ch]`}>
            {node}
          </p>
        )
      }
      return <React.Fragment key={key}>{node}</React.Fragment>
    }

    const tag = (node.tag || '').toLowerCase()
    const attrs = node.attrs || {}
    const children = renderTelegraphNodeList(node.children, key, comfortable, false, onZoom)

    switch (tag) {
      case 'p': {
        if (children.length === 0) return null
        return (
          <p key={key} className={`${bodyTextCls} max-w-[68ch]`}>
            {children}
          </p>
        )
      }
      case 'h3':
        return (
          <h3
            key={key}
            className="font-editorial text-[22px] sm:text-[25px] font-semibold tracking-[-0.02em] leading-[1.32] pt-4"
            style={{ color: 'var(--g-ink)' }}
          >
            {children}
          </h3>
        )
      case 'h4':
        return (
          <h4
            key={key}
            className="font-editorial text-[18px] sm:text-[20px] font-semibold tracking-[-0.015em] leading-[1.38] pt-3"
            style={{ color: 'var(--g-ink)' }}
          >
            {children}
          </h4>
        )
      case 'blockquote':
      case 'aside':
        return (
          <blockquote
            key={key}
            className={`my-2 pl-4 sm:pl-5 py-1.5 space-y-2 ${bodyTextCls}`}
            style={{
              borderLeft: '2.5px solid var(--g-accent)',
              color: 'var(--g-muted)',
            }}
          >
            {children}
          </blockquote>
        )
      case 'figure':
        return (
          <figure key={key} className="my-6 space-y-2.5">
            {children}
          </figure>
        )
      case 'figcaption':
        return (
          <figcaption
            key={key}
            className="text-[13px] leading-[1.65] text-center px-2 max-w-[60ch] mx-auto"
            style={{ color: 'var(--g-muted)' }}
          >
            {children}
          </figcaption>
        )
      case 'img':
        if (!attrs.src) return null
        return <ArticleImage key={key} src={attrs.src} alt={attrs.alt} onZoom={onZoom} />
      case 'ul':
        return (
          <ul key={key} className={`list-disc pl-5 space-y-2.5 ${bodyTextCls} max-w-[68ch]`}>
            {children}
          </ul>
        )
      case 'ol':
        return (
          <ol key={key} className={`list-decimal pl-5 space-y-2.5 ${bodyTextCls} max-w-[68ch]`}>
            {children}
          </ol>
        )
      case 'li':
        return (
          <li key={key} className="pl-1">
            {children}
          </li>
        )
      case 'a':
        if (!attrs.href) return <React.Fragment key={key}>{children}</React.Fragment>
        return (
          <a
            key={key}
            href={attrs.href}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-1 underline-offset-[3px] hover:opacity-75 gallery-transition"
            style={{ color: 'var(--g-accent)' }}
          >
            {children}
          </a>
        )
      case 'strong':
      case 'b':
        return (
          <strong key={key} className="font-semibold" style={{ color: 'var(--g-ink)' }}>
            {children}
          </strong>
        )
      case 'em':
      case 'i':
        return (
          <em key={key} className="italic">
            {children}
          </em>
        )
      case 'u':
        return (
          <span key={key} className="underline underline-offset-2">
            {children}
          </span>
        )
      case 's':
        return (
          <del key={key} className="line-through opacity-75">
            {children}
          </del>
        )
      case 'code':
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 rounded-md text-[0.88em] font-mono"
            style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-ink)' }}
          >
            {children}
          </code>
        )
      case 'pre':
        return (
          <pre
            key={key}
            className="my-3 p-4 rounded-xl overflow-x-auto text-[13px] leading-[1.6] font-mono"
            style={{
              backgroundColor: 'var(--g-subtle)',
              border: '1px solid var(--g-rule)',
              color: 'var(--g-ink)',
            }}
          >
            {children}
          </pre>
        )
      case 'hr':
        return (
          <hr
            key={key}
            className="my-6 border-0 h-px max-w-[160px] mx-auto"
            style={{ backgroundColor: 'var(--g-rule)' }}
          />
        )
      case 'br':
        return <br key={key} />
      default:
        return <React.Fragment key={key}>{children}</React.Fragment>
    }
  })
}
