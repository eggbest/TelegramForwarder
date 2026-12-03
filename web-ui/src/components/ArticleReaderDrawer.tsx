import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react'
import { api } from '../api'
import type { StreamItem, TelegraphArticle } from '../types'
import {
  extractPrimaryCitation,
  extractTelegraphUrl,
  renderTelegramMarkdown,
} from '../utils/telegramMarkdown'
import {
  ARTICLE_MEM_CACHE,
  ImageLightbox,
  PostMediaGallery,
  renderTelegraphNodeList,
} from './TelegraphArticleRenderer'

interface ArticleReaderDrawerProps {
  item: StreamItem
  saved: boolean
  comfortable: boolean
  onToggleComfortable: () => void
  onToggleBookmark: (item: StreamItem) => void
  onShare: (item: StreamItem) => void
  onCopy: (id: string, text: string, label?: string) => void
  onClose: () => void
}

export const ArticleReaderDrawer: React.FC<ArticleReaderDrawerProps> = ({
  item,
  saved,
  comfortable,
  onToggleComfortable,
  onToggleBookmark,
  onShare,
  onCopy,
  onClose,
}) => {
  const telegraphUrl = useMemo(
    () => extractTelegraphUrl(item.content) || extractTelegraphUrl(item.original_text || ''),
    [item.content, item.original_text],
  )
  const primaryCitation = useMemo(() => extractPrimaryCitation(item.content), [item.content])

  const [viewMode, setViewMode] = useState<'article' | 'push'>(telegraphUrl ? 'article' : 'push')
  const [article, setArticle] = useState<TelegraphArticle | null>(() =>
    telegraphUrl ? ARTICLE_MEM_CACHE.get(telegraphUrl) || null : null,
  )
  const [loading, setLoading] = useState<boolean>(Boolean(telegraphUrl && !ARTICLE_MEM_CACHE.has(telegraphUrl)))
  const [error, setError] = useState<string>('')
  const [copiedFull, setCopiedFull] = useState(false)
  const [readProgress, setReadProgress] = useState(0)
  const [showCompactTitle, setShowCompactTitle] = useState(false)
  const [lightbox, setLightbox] = useState<{
    src: string
    alt?: string
    gallery?: string[]
    index?: number
  } | null>(null)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  const loadArticle = useCallback(
    async (targetUrl: string, forceRefresh = false) => {
      if (!forceRefresh && ARTICLE_MEM_CACHE.has(targetUrl)) {
        setArticle(ARTICLE_MEM_CACHE.get(targetUrl)!)
        setLoading(false)
        setError('')
        return
      }
      setLoading(true)
      setError('')
      try {
        const res = await api.getTelegraphArticle(targetUrl, forceRefresh)
        ARTICLE_MEM_CACHE.set(targetUrl, res.article)
        setArticle(res.article)
      } catch (err) {
        setError(err instanceof Error ? err.message : '抓取 Telegraph 全文失败')
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    setReadProgress(0)
    setShowCompactTitle(false)
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
    if (telegraphUrl) {
      setViewMode('article')
      loadArticle(telegraphUrl, false)
    } else {
      setViewMode('push')
      setArticle(null)
      setLoading(false)
      setError('')
    }
  }, [item.id, telegraphUrl, loadArticle])

  const handleScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const top = el.scrollTop
    const maxScroll = el.scrollHeight - el.clientHeight
    setReadProgress(maxScroll > 30 ? Math.min(100, Math.max(0, (top / maxScroll) * 100)) : 0)
    setShowCompactTitle(top > 130)
  }

  const handleCopyFull = () => {
    const textToCopy =
      viewMode === 'article' && article?.plain_text ? article.plain_text : item.content
    const label =
      viewMode === 'article' && article?.plain_text ? '已复制 Telegraph 全文' : '已复制正文'
    onCopy(item.id, textToCopy, label)
    setCopiedFull(true)
    window.setTimeout(() => setCopiedFull(false), 1800)
  }

  const isWideReader = Boolean(telegraphUrl && viewMode === 'article')

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={article?.title || item.source_channel}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full h-full flex flex-col shadow-2xl transition-[max-width] duration-200 ${
          isWideReader ? 'max-w-[780px]' : 'max-w-[580px]'
        }`}
        style={{ backgroundColor: 'var(--g-paper)', color: 'var(--g-ink)' }}
      >
        {/* Top 2px Article Reading Progress Hairline */}
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 h-[2px] z-30 pointer-events-none"
          style={{
            width: `${readProgress}%`,
            backgroundColor: 'var(--g-accent)',
            opacity: readProgress > 1 ? 0.9 : 0,
          }}
        />

        {/* Sticky Reader Chrome */}
        <div
          className="shrink-0 px-5 sm:px-8 h-16 flex items-center justify-between gap-3 backdrop-blur-md z-20"
          style={{
            backgroundColor: 'var(--g-paper)',
            borderBottom: '1px solid var(--g-rule)',
          }}
        >
          <div className="min-w-0 flex-1">
            {showCompactTitle && article?.title && viewMode === 'article' ? (
              <div className="font-editorial text-[16px] font-semibold truncate">
                {article.title}
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-editorial text-[17px] font-semibold truncate">
                  {item.source_channel}
                </span>
                <span
                  className="hidden sm:inline text-[12.5px] tabular-nums shrink-0"
                  style={{ color: 'var(--g-faint)' }}
                >
                  · {item.created_display}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {telegraphUrl && (
              <div
                className="inline-flex items-center p-0.5 rounded-full text-[12px]"
                style={{ backgroundColor: 'var(--g-subtle)' }}
                role="tablist"
                aria-label="切换阅读模式"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'article'}
                  onClick={() => setViewMode('article')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium gallery-transition"
                  style={{
                    backgroundColor: viewMode === 'article' ? 'var(--g-paper)' : 'transparent',
                    color: viewMode === 'article' ? 'var(--g-ink)' : 'var(--g-muted)',
                  }}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>全文</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'push'}
                  onClick={() => setViewMode('push')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium gallery-transition"
                  style={{
                    backgroundColor: viewMode === 'push' ? 'var(--g-paper)' : 'transparent',
                    color: viewMode === 'push' ? 'var(--g-ink)' : 'var(--g-muted)',
                  }}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>推送</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleComfortable}
              className="hidden sm:inline-flex items-center px-2.5 py-1.5 rounded-full text-[12px] font-medium gallery-transition"
              style={{
                backgroundColor: 'var(--g-subtle)',
                color: 'var(--g-muted)',
              }}
              title="切换正文阅读字号"
            >
              {comfortable ? 'A+' : 'A'}
            </button>

            {telegraphUrl && viewMode === 'article' && (
              <button
                type="button"
                disabled={loading}
                onClick={() => loadArticle(telegraphUrl, true)}
                className="p-2 rounded-full gallery-transition disabled:opacity-50"
                style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
                title="重新抓取 Telegraph 全文"
                aria-label="重新抓取 Telegraph 全文"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}

            <a
              href={`/article/${encodeURIComponent(item.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] font-medium gallery-transition hover:opacity-85 whitespace-nowrap"
              style={{
                backgroundColor: 'var(--g-subtle)',
                color: 'var(--g-accent)',
              }}
              title="在新标签页中沉浸浏览全文"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">新标签页沉浸读</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full gallery-transition"
              style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
              aria-label="关闭阅读抽屉"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Editorial Reading Stage */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-5 sm:px-10 py-7 sm:py-9"
        >
          <div className="max-w-[660px] mx-auto space-y-6">
            {item.edited && (
              <div
                className="px-4 py-3 rounded-xl text-[13.5px] leading-relaxed"
                style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
              >
                源频道消息已于{' '}
                <span className="tabular-nums font-medium" style={{ color: 'var(--g-ink)' }}>
                  {item.last_edited_at || '24 小时内'}
                </span>{' '}
                自动同步修订（累计 {item.edit_count} 次）。
              </div>
            )}

            {/* ==================== FULL TELEGRAPH ARTICLE MODE ==================== */}
            {telegraphUrl && viewMode === 'article' ? (
              loading && !article ? (
                <div className="space-y-6 py-2">
                  <div className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--g-muted)' }}>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--g-accent)' }} />
                    <span>正在抓取 Telegraph 全文并排印图文…</span>
                  </div>
                  <div className="space-y-3 animate-pulse">
                    <div className="h-8 rounded-lg w-11/12" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="h-8 rounded-lg w-3/4" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="h-4 rounded w-1/3 mt-3" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="h-56 rounded-2xl w-full mt-5" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="space-y-2.5 pt-4">
                      <div className="h-4 rounded w-full" style={{ backgroundColor: 'var(--g-subtle)' }} />
                      <div className="h-4 rounded w-full" style={{ backgroundColor: 'var(--g-subtle)' }} />
                      <div className="h-4 rounded w-5/6" style={{ backgroundColor: 'var(--g-subtle)' }} />
                      <div className="h-4 rounded w-4/5" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    </div>
                  </div>
                </div>
              ) : error && !article ? (
                <div className="space-y-6">
                  <div
                    className="rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--g-subtle)',
                      border: '1px solid var(--g-rule)',
                    }}
                  >
                    <div className="flex items-start gap-2.5 text-[13.5px]">
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--g-accent)' }} />
                      <div className="space-y-0.5">
                        <div className="font-medium" style={{ color: 'var(--g-ink)' }}>
                          暂未能拉取 Telegraph 全文
                        </div>
                        <div style={{ color: 'var(--g-muted)' }}>{error}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => loadArticle(telegraphUrl, true)}
                      className="px-3.5 py-1.5 rounded-full text-[12.5px] font-medium shrink-0"
                      style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                    >
                      重试抓取
                    </button>
                  </div>

                  {/* Graceful fallback to original push prose */}
                  <div className="text-[16px] leading-[1.86] break-words">
                    {renderTelegramMarkdown(item.content)}
                  </div>
                </div>
              ) : article ? (
                <article className="space-y-7">
                  {/* Magazine Masthead */}
                  <header
                    className="space-y-4 pb-6"
                    style={{ borderBottom: '1px solid var(--g-rule)' }}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-medium"
                        style={{
                          backgroundColor: 'var(--g-subtle)',
                          color: 'var(--g-accent)',
                        }}
                      >
                        <BookOpen className="w-3 h-3" />
                        Telegraph 全文精排
                      </span>
                      <span
                        className="inline-flex items-center gap-1 tabular-nums"
                        style={{ color: 'var(--g-muted)' }}
                      >
                        <Clock className="w-3 h-3" />
                        约 {article.reading_minutes} 分钟 · {article.word_count.toLocaleString()} 字
                      </span>
                      {article.views > 0 && (
                        <span className="tabular-nums" style={{ color: 'var(--g-faint)' }}>
                          · {article.views.toLocaleString()} 次阅读
                        </span>
                      )}
                    </div>

                    <h1 className="font-editorial text-[26px] sm:text-[33px] leading-[1.24] tracking-[-0.025em] font-semibold">
                      {article.title || item.source_channel}
                    </h1>

                    <div
                      className="flex flex-wrap items-center justify-between gap-2 text-[13px]"
                      style={{ color: 'var(--g-muted)' }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {article.author_name && (
                          <span className="font-medium" style={{ color: 'var(--g-ink)' }}>
                            {article.author_name}
                          </span>
                        )}
                        {article.author_name && <span>·</span>}
                        <span className="tabular-nums">{item.created_display}</span>
                        {item.target_channel && <span>· 同步至 {item.target_channel}</span>}
                      </div>
                    </div>
                  </header>

                  {/* Full Sanitized Telegraph Content Body */}
                  <div className="space-y-5">
                    {renderTelegraphNodeList(
                      article.content,
                      'tg-body',
                      comfortable,
                      true,
                      (src, alt) => setLightbox({ src, alt }),
                    )}
                  </div>

                  {/* Subtle Editorial End Mark */}
                  <div className="pt-4 flex items-center justify-center gap-4">
                    <span className="w-12 h-px" style={{ backgroundColor: 'var(--g-rule)' }} />
                    <span
                      className="font-editorial text-[12px] tracking-[0.2em]"
                      style={{ color: 'var(--g-faint)' }}
                    >
                      全文完
                    </span>
                    <span className="w-12 h-px" style={{ backgroundColor: 'var(--g-rule)' }} />
                  </div>
                </article>
              ) : null
            ) : (
              /* ==================== STANDARD TELEGRAM PUSH MODE ==================== */
              <div className="space-y-6">
                <div className="text-[13px] tabular-nums" style={{ color: 'var(--g-muted)' }}>
                  {item.created_display}
                  {item.target_channel ? ` · 同步至 ${item.target_channel}` : ''}
                </div>

                {item.media_urls && item.media_urls.length > 0 && (
                  <PostMediaGallery
                    urls={item.media_urls}
                    onZoom={(src, index, allUrls) => setLightbox({ src, gallery: allUrls, index })}
                  />
                )}

                {item.content && (
                  <div
                    className={`break-words ${
                      comfortable ? 'text-[17px] leading-[1.92]' : 'text-[16px] leading-[1.86]'
                    }`}
                  >
                    {renderTelegramMarkdown(item.content)}
                  </div>
                )}

                {item.original_text && item.original_text.trim() !== item.content.trim() && (
                  <div className="pt-5 space-y-2" style={{ borderTop: '1px solid var(--g-rule)' }}>
                    <div className="text-[13px] font-medium" style={{ color: 'var(--g-muted)' }}>
                      原始消息原文
                    </div>
                    <div
                      className="text-[14px] leading-[1.74] break-words"
                      style={{ color: 'var(--g-muted)' }}
                    >
                      {renderTelegramMarkdown(item.original_text)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Editorial Action Dock */}
        <div
          className="shrink-0 px-5 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3 text-[13.5px]"
          style={{
            backgroundColor: 'var(--g-paper)',
            borderTop: '1px solid var(--g-rule)',
          }}
        >
          <div className="flex flex-wrap items-center gap-4 sm:gap-5">
            <button
              type="button"
              onClick={() => onToggleBookmark(item)}
              className="inline-flex items-center gap-1.5 font-medium gallery-transition"
              style={{ color: saved ? 'var(--g-accent)' : 'var(--g-ink)' }}
            >
              <Bookmark className={`w-4 h-4 ${saved ? 'fill-current' : ''}`} />
              <span>{saved ? '已收藏' : '收藏'}</span>
            </button>
            <button
              type="button"
              onClick={() => onShare(item)}
              className="inline-flex items-center gap-1.5 font-medium gallery-transition"
              style={{ color: 'var(--g-accent)' }}
            >
              <Share2 className="w-4 h-4" />
              <span>分享卡片</span>
            </button>
            <button
              type="button"
              onClick={handleCopyFull}
              className="inline-flex items-center gap-1.5 font-medium gallery-transition"
              style={{ color: 'var(--g-ink)' }}
            >
              {copiedFull ? (
                <Check className="w-4 h-4" style={{ color: 'var(--g-accent)' }} />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>
                {copiedFull
                  ? '已复制'
                  : viewMode === 'article' && article
                    ? '复制全文'
                    : '复制正文'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3.5 text-[13px]">
            {primaryCitation && primaryCitation.url !== telegraphUrl && (
              <a
                href={primaryCitation.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium hover:underline"
                style={{ color: 'var(--g-accent)' }}
              >
                <span>{primaryCitation.label || '原文链接'}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            )}
            {telegraphUrl && (
              <a
                href={telegraphUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:underline"
                style={{ color: 'var(--g-muted)' }}
              >
                <span>Telegraph 原页</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            )}
            {item.source_link && (
              <a
                href={item.source_link}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 hover:underline"
                style={{ color: 'var(--g-muted)' }}
              >
                <span>Telegram 原帖</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          gallery={lightbox.gallery}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
