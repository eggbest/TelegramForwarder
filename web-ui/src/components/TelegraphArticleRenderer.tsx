import React, { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageOff, RefreshCw, X, ZoomIn } from 'lucide-react'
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
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    setFailed(false)
    setLoaded(false)
    setRetryTick(0)
  }, [src])

  const effectiveSrc = retryTick > 0 ? `${src}${src.includes('?') ? '&' : '?'}r=${retryTick}` : src

  if (failed) {
    return (
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl text-[12.5px]"
        style={{
          backgroundColor: 'var(--g-subtle)',
          border: '1px solid var(--g-rule)',
          color: 'var(--g-muted)',
        }}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <ImageOff className="w-4 h-4 shrink-0 opacity-70" />
          <span className="truncate">图片暂不可用或已过期清理</span>
        </span>
        <button
          type="button"
          onClick={() => {
            setFailed(false)
            setLoaded(false)
            setRetryTick((t) => t + 1)
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-medium shrink-0 hover:opacity-80 gallery-transition"
          style={{ backgroundColor: 'var(--g-paper)', color: 'var(--g-ink)' }}
        >
          <RefreshCw className="w-3 h-3" />
          <span>重试</span>
        </button>
      </div>
    )
  }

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
        src={effectiveSrc}
        alt={alt || ''}
        loading="lazy"
        decoding="async"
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

export const PostMediaGallery: React.FC<{
  urls?: string[]
  compact?: boolean
  onZoom?: (src: string, index: number, allUrls: string[]) => void
}> = ({ urls, compact = false, onZoom }) => {
  const validUrls = (urls || []).filter((u) => typeof u === 'string' && u.trim().length > 0)
  const [failedMap, setFailedMap] = useState<Record<string, boolean>>({})
  const [loadedMap, setLoadedMap] = useState<Record<string, boolean>>({})

  useEffect(() => {
    setFailedMap({})
    setLoadedMap({})
  }, [validUrls.join('|')])

  if (validUrls.length === 0) return null

  const visibleUrls = compact ? validUrls.slice(0, 4) : validUrls
  const extraCount = compact && validUrls.length > 4 ? validUrls.length - 4 : 0
  const isSingle = visibleUrls.length === 1
  const gridCls = isSingle
    ? 'grid-cols-1'
    : visibleUrls.length === 2
      ? 'grid-cols-2'
      : visibleUrls.length === 3
        ? 'grid-cols-2'
        : 'grid-cols-2'

  return (
    <div
      className={`grid gap-2 ${gridCls}`}
      onClick={(e) => e.stopPropagation()}
    >
      {visibleUrls.map((url, idx) => {
        const failed = Boolean(failedMap[url])
        const loaded = Boolean(loadedMap[url])
        const spanFull = visibleUrls.length === 3 && idx === 0

        if (failed) {
          return (
            <div
              key={`${url}-${idx}`}
              className={`flex items-center justify-center gap-2 rounded-xl px-3 py-5 text-[12px] ${
                spanFull ? 'col-span-2' : ''
              }`}
              style={{
                backgroundColor: 'var(--g-subtle)',
                border: '1px solid var(--g-rule)',
                color: 'var(--g-muted)',
              }}
            >
              <ImageOff className="w-3.5 h-3.5 opacity-70" />
              <span>图片暂不可用</span>
            </div>
          )
        }

        return (
          <button
            key={`${url}-${idx}`}
            type="button"
            onClick={() => onZoom?.(url, idx, validUrls)}
            className={`group/photo relative block w-full overflow-hidden rounded-xl text-left cursor-zoom-in ${
              spanFull ? 'col-span-2' : ''
            }`}
            style={{
              backgroundColor: 'var(--g-subtle)',
              border: '1px solid var(--g-rule)',
            }}
            aria-label={`查看大图 ${idx + 1}/${validUrls.length}`}
          >
            {!loaded && (
              <div
                className={`w-full animate-pulse ${isSingle ? 'h-56' : 'h-44'}`}
                style={{ backgroundColor: 'var(--g-subtle)' }}
              />
            )}
            <img
              src={url}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={() => setLoadedMap((prev) => ({ ...prev, [url]: true }))}
              onError={() => setFailedMap((prev) => ({ ...prev, [url]: true }))}
              className={`w-full transition-opacity duration-300 ${
                isSingle
                  ? compact
                    ? 'max-h-[400px] object-contain mx-auto'
                    : 'max-h-[560px] object-contain mx-auto'
                  : compact
                    ? 'h-44 sm:h-52 object-cover'
                    : 'max-h-[420px] object-cover'
              } ${loaded ? 'opacity-100' : 'opacity-0 absolute inset-0'}`}
            />
            {extraCount > 0 && idx === visibleUrls.length - 1 ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white font-semibold text-lg tracking-wide">
                +{extraCount}
              </span>
            ) : (
              loaded && (
                <span
                  className="absolute bottom-2.5 right-2.5 p-1.5 rounded-full opacity-0 group-hover/photo:opacity-90 gallery-transition pointer-events-none"
                  style={{ backgroundColor: 'rgba(20, 20, 18, 0.72)', color: '#fff' }}
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </span>
              )
            )}
          </button>
        )
      })}
    </div>
  )
}

export const ImageLightbox: React.FC<{
  src: string
  alt?: string
  gallery?: string[]
  initialIndex?: number
  onClose: () => void
}> = ({ src, alt, gallery, initialIndex = 0, onClose }) => {
  const images = gallery && gallery.length > 0 ? gallery : [src]
  const [idx, setIdx] = useState(() => {
    if (gallery && gallery.length > 0) {
      return Math.min(Math.max(0, initialIndex), gallery.length - 1)
    }
    return 0
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && images.length > 1) {
        setIdx((i) => (i - 1 + images.length) % images.length)
      } else if (e.key === 'ArrowRight' && images.length > 1) {
        setIdx((i) => (i + 1) % images.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [images.length])

  const activeSrc = images[idx] || src

  return (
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

      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setIdx((i) => (i - 1 + images.length) % images.length)
            }}
            className="absolute left-3 sm:left-6 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition"
            aria-label="上一张"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setIdx((i) => (i + 1) % images.length)
            }}
            className="absolute right-3 sm:right-6 p-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition"
            aria-label="下一张"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/60 text-white/90 text-[12px] tabular-nums">
            {idx + 1} / {images.length}
          </div>
        </>
      )}

      <img
        src={activeSrc}
        alt={alt || ''}
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl cursor-default"
      />
    </div>
  )
}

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
