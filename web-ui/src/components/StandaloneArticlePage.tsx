import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  Clock,
  Columns2,
  Copy,
  FileText,
  RefreshCw,
  Share2,
  SunMoon,
} from 'lucide-react'
import { api } from '../api'
import type { AuthStatus, StreamItem, TelegraphArticle } from '../types'
import {
  extractPrimaryCitation,
  extractTelegraphUrl,
  renderTelegramMarkdown,
} from '../utils/telegramMarkdown'
import { useGalleryTheme } from '../utils/useGalleryTheme'
import { BrandLogo } from './BrandLogo'
import { ShareSheetModal, type GalleryTheme } from './ShareSheetModal'
import {
  ARTICLE_MEM_CACHE,
  ImageLightbox,
  PostMediaGallery,
  renderTelegraphNodeList,
} from './TelegraphArticleRenderer'

interface StandaloneArticlePageProps {
  articleId: string
  auth: AuthStatus | null
  onBackToHome: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

const COMFORT_KEY = 'tf_gallery_comfort_v1'
const BOOKMARKS_KEY = 'tf_reader_bookmarks_v1'

const THEME_SWATCHES: Array<{ id: GalleryTheme; label: string; color: string; ring: string }> = [
  { id: 'porcelain', label: '纸白', color: '#f8f8f6', ring: '#c8c6be' },
  { id: 'parchment', label: '暖宣', color: '#eadfcd', ring: '#bfa98a' },
  { id: 'obsidian', label: '墨黑', color: '#17191e', ring: '#5c606d' },
]

export const StandaloneArticlePage: React.FC<StandaloneArticlePageProps> = ({
  articleId,
  auth,
  onBackToHome,
  notify,
}) => {
  const { themePref, theme, setThemePref } = useGalleryTheme()
  const [comfortable, setComfortable] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMFORT_KEY) === '1'
    } catch {
      return false
    }
  })
  const [wideColumn, setWideColumn] = useState(false)

  const [siteTitle, setSiteTitle] = useState('Signal')
  const [item, setItem] = useState<StreamItem | null>(null)
  const [loadingItem, setLoadingItem] = useState(true)
  const [itemError, setItemError] = useState('')

  const [article, setArticle] = useState<TelegraphArticle | null>(null)
  const [loadingArticle, setLoadingArticle] = useState(false)
  const [articleError, setArticleError] = useState('')
  const [viewMode, setViewMode] = useState<'article' | 'push'>('article')

  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [lightbox, setLightbox] = useState<{
    src: string
    alt?: string
    gallery?: string[]
    index?: number
  } | null>(null)
  const [scrollProgress, setScrollProgress] = useState(0)
  const [showStickyTitle, setShowStickyTitle] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem(COMFORT_KEY, comfortable ? '1' : '0')
    } catch {
      // ignore
    }
  }, [comfortable])

  useEffect(() => {
    const onScroll = () => {
      const top = window.scrollY || 0
      const docHeight = document.documentElement.scrollHeight - window.innerHeight
      setScrollProgress(docHeight > 40 ? Math.min(100, Math.max(0, (top / docHeight) * 100)) : 0)
      setShowStickyTitle(top > 180)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightbox) setLightbox(null)
        else if (shareOpen) setShareOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox, shareOpen])

  // Load stream item
  useEffect(() => {
    let active = true
    setLoadingItem(true)
    setItemError('')
    api
      .getPublicStreamItem(articleId)
      .then((res) => {
        if (!active) return
        setSiteTitle(res.site?.title || 'Signal')
        setItem(res.item)
      })
      .catch((err) => {
        if (!active) return
        setItemError(err instanceof Error ? err.message : '未找到该篇文章或无权限访问')
      })
      .finally(() => {
        if (active) setLoadingItem(false)
      })
    return () => {
      active = false
    }
  }, [articleId])

  const telegraphUrl = useMemo(() => {
    if (!item) return null
    return extractTelegraphUrl(item.content) || extractTelegraphUrl(item.original_text || '')
  }, [item])

  const primaryCitation = useMemo(
    () => (item ? extractPrimaryCitation(item.content) : null),
    [item],
  )

  const loadTelegraph = useCallback(async (url: string, refresh = false) => {
    if (!refresh && ARTICLE_MEM_CACHE.has(url)) {
      setArticle(ARTICLE_MEM_CACHE.get(url)!)
      setLoadingArticle(false)
      setArticleError('')
      return
    }
    setLoadingArticle(true)
    setArticleError('')
    try {
      const res = await api.getTelegraphArticle(url, refresh)
      ARTICLE_MEM_CACHE.set(url, res.article)
      setArticle(res.article)
      if (res.article.title) {
        document.title = `${res.article.title} · ${siteTitle}`
      }
    } catch (err) {
      setArticleError(err instanceof Error ? err.message : '抓取 Telegraph 全文失败')
    } finally {
      setLoadingArticle(false)
    }
  }, [siteTitle])

  useEffect(() => {
    if (!item) return
    if (telegraphUrl) {
      setViewMode('article')
      loadTelegraph(telegraphUrl, false)
    } else {
      setViewMode('push')
      document.title = `${item.source_channel} · ${siteTitle}`
    }
  }, [item, telegraphUrl, loadTelegraph, siteTitle])

  // Hydrate bookmark state (cloud when logged in, else localStorage)
  useEffect(() => {
    if (!item) return
    if (auth?.authenticated) {
      api
        .listBookmarks()
        .then((res) => setSaved(res.items.some((b) => b.id === item.id)))
        .catch(() => {})
    } else {
      try {
        const raw = localStorage.getItem(BOOKMARKS_KEY)
        const parsed = raw ? JSON.parse(raw) : []
        if (Array.isArray(parsed)) {
          setSaved(parsed.some((b: StreamItem) => b.id === item.id))
        }
      } catch {
        // ignore
      }
    }
  }, [item, auth?.authenticated])

  const handleToggleBookmark = async () => {
    if (!item) return
    const nextSaved = !saved
    setSaved(nextSaved)
    if (auth?.authenticated) {
      try {
        if (nextSaved) await api.saveBookmark(item)
        else await api.deleteBookmark(item.id)
        notify(nextSaved ? '已同步至云端收藏夹' : '已移出云端收藏夹')
      } catch (err) {
        setSaved(!nextSaved)
        notify(err instanceof Error ? err.message : '同步收藏失败', 'error')
      }
      return
    }
    try {
      const raw = localStorage.getItem(BOOKMARKS_KEY)
      const parsed: StreamItem[] = raw ? JSON.parse(raw) : []
      const updated = nextSaved
        ? [item, ...parsed.filter((b) => b.id !== item.id)].slice(0, 200)
        : parsed.filter((b) => b.id !== item.id)
      localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(updated))
      notify(nextSaved ? '已加入收藏夹' : '已移出收藏夹')
    } catch {
      // ignore
    }
  }

  const handleCopy = async () => {
    if (!item) return
    const text = viewMode === 'article' && article?.plain_text ? article.plain_text : item.content
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      notify(viewMode === 'article' && article ? '已复制完整文章正文' : '已复制动态正文')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      notify('复制失败，请检查剪贴板权限', 'error')
    }
  }

  return (
    <div className="gallery-surface min-h-screen pb-24" data-theme={theme}>
      {/* Top 2px Reading Progress Hairline */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 h-[2px] z-50 pointer-events-none"
        style={{
          width: `${scrollProgress}%`,
          backgroundColor: 'var(--g-accent)',
          opacity: scrollProgress > 1 ? 0.9 : 0,
        }}
      />

      {/* Distraction-Free Sticky Top Bar */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md gallery-transition"
        style={{
          backgroundColor: 'var(--g-glass)',
          borderBottom: '1px solid var(--g-rule)',
        }}
      >
        <div className="max-w-[1040px] mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                  e.preventDefault()
                  onBackToHome()
                }
              }}
              className="inline-flex items-center gap-2 shrink-0 gallery-transition hover:opacity-80"
              style={{ color: 'var(--g-ink)' }}
            >
              <BrandLogo size={26} variant={theme} />
              <span className="inline-flex items-center gap-1 text-[13.5px] font-medium">
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{siteTitle}</span>
              </span>
            </a>

            {showStickyTitle && (article?.title || item?.source_channel) && (
              <span
                className="hidden md:inline font-editorial text-[15px] font-medium truncate pl-3"
                style={{ color: 'var(--g-ink)', borderLeft: '1px solid var(--g-rule)' }}
              >
                {article?.title || item?.source_channel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {telegraphUrl && (
              <div
                className="inline-flex items-center p-0.5 rounded-full text-[12px]"
                style={{ backgroundColor: 'var(--g-subtle)' }}
              >
                <button
                  type="button"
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
              onClick={() => setComfortable((c) => !c)}
              className="px-2.5 py-1.5 rounded-full text-[12px] font-medium gallery-transition"
              style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
              title="切换阅读字号"
            >
              {comfortable ? 'A+' : 'A'}
            </button>

            <button
              type="button"
              onClick={() => setWideColumn((w) => !w)}
              className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] font-medium gallery-transition"
              style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
              title="切换文章栏宽"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>{wideColumn ? '宽栏' : '标准'}</span>
            </button>

            <div
              className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-full"
              style={{ backgroundColor: 'var(--g-subtle)' }}
              role="group"
              aria-label="切换材质与日夜主题"
            >
              <button
                type="button"
                onClick={() => setThemePref('auto')}
                title={`自动日夜模式（当前：${theme === 'obsidian' ? '夜间墨黑' : '日间纸白'}）`}
                aria-label="自动日夜主题"
                className="w-4.5 h-4.5 rounded-full flex items-center justify-center gallery-transition"
                style={{
                  backgroundColor: themePref === 'auto' ? 'var(--g-ink)' : 'transparent',
                  color: themePref === 'auto' ? 'var(--g-paper)' : 'var(--g-muted)',
                }}
              >
                <SunMoon className="w-3 h-3" />
              </button>
              <span className="w-px h-3" style={{ backgroundColor: 'var(--g-rule)' }} aria-hidden="true" />
              {THEME_SWATCHES.map((sw) => {
                const active = themePref === sw.id
                return (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => setThemePref(sw.id)}
                    title={`${sw.label}主题`}
                    aria-label={`${sw.label}主题`}
                    className="w-3.5 h-3.5 rounded-full gallery-transition"
                    style={{
                      backgroundColor: sw.color,
                      boxShadow: active
                        ? '0 0 0 1.5px var(--g-subtle), 0 0 0 3px var(--g-ink)'
                        : `inset 0 0 0 1px ${sw.ring}`,
                    }}
                  />
                )
              })}
            </div>

            {telegraphUrl && viewMode === 'article' && (
              <button
                type="button"
                disabled={loadingArticle}
                onClick={() => loadTelegraph(telegraphUrl, true)}
                className="p-2 rounded-full gallery-transition disabled:opacity-50"
                style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
                title="重新抓取全文"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingArticle ? 'animate-spin' : ''}`} />
              </button>
            )}

            {item && (
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[12.5px] font-medium gallery-transition"
                style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">分享</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Centered Gallery Reading Sheet */}
      <main
        className={`mx-auto px-4 sm:px-6 pt-8 sm:pt-12 transition-[max-width] duration-200 ${
          wideColumn ? 'max-w-[860px]' : 'max-w-[740px]'
        }`}
      >
        {loadingItem ? (
          <div className="py-24 text-center text-[14px]" style={{ color: 'var(--g-muted)' }}>
            正在展开沉浸阅读视图...
          </div>
        ) : itemError || !item ? (
          <div
            className="rounded-3xl p-10 text-center space-y-4"
            style={{
              backgroundColor: 'var(--g-paper)',
              border: '1px solid var(--g-rule)',
              boxShadow: 'var(--g-shadow)',
            }}
          >
            <AlertCircle className="w-8 h-8 mx-auto" style={{ color: 'var(--g-accent)' }} />
            <h1 className="font-editorial text-2xl font-semibold">无法打开该篇文章</h1>
            <p className="text-[14px]" style={{ color: 'var(--g-muted)' }}>
              {itemError || '该条动态可能已被清理或当前站点设为私密可见。'}
            </p>
            <button
              type="button"
              onClick={onBackToHome}
              className="px-5 py-2.5 rounded-full text-[14px] font-medium"
              style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
            >
              返回首页信息流
            </button>
          </div>
        ) : (
          <article
            className="rounded-[26px] px-6 sm:px-12 py-8 sm:py-12 space-y-8"
            style={{
              backgroundColor: 'var(--g-paper)',
              border: '1px solid var(--g-rule)',
              boxShadow: 'var(--g-shadow)',
            }}
          >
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

            {telegraphUrl && viewMode === 'article' ? (
              loadingArticle && !article ? (
                <div className="space-y-6 py-4">
                  <div className="flex items-center gap-2 text-[13.5px]" style={{ color: 'var(--g-muted)' }}>
                    <RefreshCw className="w-4 h-4 animate-spin" style={{ color: 'var(--g-accent)' }} />
                    <span>正在抓取 Telegraph 全文并排印图文…</span>
                  </div>
                  <div className="space-y-3 animate-pulse">
                    <div className="h-9 rounded-lg w-11/12" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="h-9 rounded-lg w-3/4" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="h-64 rounded-2xl w-full mt-6" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    <div className="space-y-2.5 pt-4">
                      <div className="h-4 rounded w-full" style={{ backgroundColor: 'var(--g-subtle)' }} />
                      <div className="h-4 rounded w-full" style={{ backgroundColor: 'var(--g-subtle)' }} />
                      <div className="h-4 rounded w-5/6" style={{ backgroundColor: 'var(--g-subtle)' }} />
                    </div>
                  </div>
                </div>
              ) : articleError && !article ? (
                <div className="space-y-6">
                  <div
                    className="rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--g-subtle)', border: '1px solid var(--g-rule)' }}
                  >
                    <div className="text-[13.5px]" style={{ color: 'var(--g-muted)' }}>
                      <strong style={{ color: 'var(--g-ink)' }}>暂未能拉取 Telegraph 全文：</strong>
                      {articleError}
                    </div>
                    <button
                      type="button"
                      onClick={() => loadTelegraph(telegraphUrl, true)}
                      className="px-3.5 py-1.5 rounded-full text-[12.5px] font-medium shrink-0"
                      style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                    >
                      重试抓取
                    </button>
                  </div>
                  <div className="text-[16.5px] leading-[1.9] break-words">
                    {renderTelegramMarkdown(item.content)}
                  </div>
                </div>
              ) : article ? (
                <>
                  <header
                    className="space-y-4 pb-7"
                    style={{ borderBottom: '1px solid var(--g-rule)' }}
                  >
                    <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-medium"
                        style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-accent)' }}
                      >
                        <BookOpen className="w-3 h-3" />
                        沉浸全文精排
                      </span>
                      <span style={{ color: 'var(--g-muted)' }}>{item.source_channel}</span>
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

                    <h1 className="font-editorial text-[28px] sm:text-[38px] leading-[1.22] tracking-[-0.025em] font-semibold">
                      {article.title || item.source_channel}
                    </h1>

                    <div className="flex flex-wrap items-center gap-2 text-[13.5px]" style={{ color: 'var(--g-muted)' }}>
                      {article.author_name && (
                        <span className="font-medium" style={{ color: 'var(--g-ink)' }}>
                          {article.author_name}
                        </span>
                      )}
                      {article.author_name && <span>·</span>}
                      <span className="tabular-nums">{item.created_display}</span>
                      {item.target_channel && <span>· 同步至 {item.target_channel}</span>}
                    </div>
                  </header>

                  <div className="space-y-5">
                    {renderTelegraphNodeList(
                      article.content,
                      'standalone-tg',
                      comfortable,
                      true,
                      (src, alt) => setLightbox({ src, alt }),
                    )}
                  </div>

                  <div className="pt-4 flex items-center justify-center gap-4">
                    <span className="w-14 h-px" style={{ backgroundColor: 'var(--g-rule)' }} />
                    <span
                      className="font-editorial text-[12px] tracking-[0.22em]"
                      style={{ color: 'var(--g-faint)' }}
                    >
                      全文完
                    </span>
                    <span className="w-14 h-px" style={{ backgroundColor: 'var(--g-rule)' }} />
                  </div>
                </>
              ) : null
            ) : (
              <>
                <header
                  className="space-y-2 pb-5"
                  style={{ borderBottom: '1px solid var(--g-rule)' }}
                >
                  <div className="font-editorial text-[24px] sm:text-[28px] font-semibold tracking-[-0.02em]">
                    {item.source_channel}
                  </div>
                  <div className="text-[13.5px] tabular-nums" style={{ color: 'var(--g-muted)' }}>
                    {item.created_display}
                    {item.target_channel ? ` · 同步至 ${item.target_channel}` : ''}
                  </div>
                </header>

                {item.media_urls && item.media_urls.length > 0 && (
                  <PostMediaGallery
                    urls={item.media_urls}
                    onZoom={(src, index, allUrls) => setLightbox({ src, gallery: allUrls, index })}
                  />
                )}

                {item.content && (
                  <div
                    className={`break-words ${
                      comfortable ? 'text-[17.5px] leading-[1.96]' : 'text-[16px] leading-[1.88]'
                    }`}
                  >
                    {renderTelegramMarkdown(item.content)}
                  </div>
                )}
              </>
            )}

            {/* End-of-Article Action Colophon */}
            <footer
              className="pt-6 flex flex-wrap items-center justify-between gap-4 text-[13.5px]"
              style={{ borderTop: '1px solid var(--g-rule)' }}
            >
              <div className="flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  onClick={handleToggleBookmark}
                  className="inline-flex items-center gap-1.5 font-medium gallery-transition"
                  style={{ color: saved ? 'var(--g-accent)' : 'var(--g-ink)' }}
                >
                  <Bookmark className={`w-4 h-4 ${saved ? 'fill-current' : ''}`} />
                  <span>{saved ? '已收藏' : '收藏'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="inline-flex items-center gap-1.5 font-medium gallery-transition"
                  style={{ color: 'var(--g-accent)' }}
                >
                  <Share2 className="w-4 h-4" />
                  <span>分享卡片</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 font-medium gallery-transition"
                  style={{ color: 'var(--g-ink)' }}
                >
                  {copied ? (
                    <Check className="w-4 h-4" style={{ color: 'var(--g-accent)' }} />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copied ? '已复制' : viewMode === 'article' && article ? '复制全文' : '复制正文'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[13px]">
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
            </footer>
          </article>
        )}
      </main>

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          gallery={lightbox.gallery}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}

      {shareOpen && item && (
        <ShareSheetModal
          target={{ kind: 'post', item }}
          siteTitle={siteTitle}
          initialTheme={theme}
          onClose={() => setShareOpen(false)}
          notify={notify}
        />
      )}
    </div>
  )
}
