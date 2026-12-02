import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Hash,
  Home,
  Lock,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react'
import { api } from '../api'
import type {
  DailyBriefingItem,
  PublicBriefingsResponse,
  PublicStreamResponse,
  StreamItem,
} from '../types'

interface ReaderFrontViewProps {
  isAdmin: boolean
  initialTab?: ReaderTab
  onOpenAdmin: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

export type ReaderTab = 'stream' | 'briefing' | 'bookmarks' | 'channels'

const BOOKMARKS_KEY = 'tf_reader_bookmarks_v1'
const THEME_KEY = 'tf_reader_theme_v1'

const AVATAR_TONES = [
  { bg: '#eef2f6', fg: '#334155', darkBg: '#1c2430', darkFg: '#cbd5e1' },
  { bg: '#eef4ff', fg: '#1d4ed8', darkBg: '#17253d', darkFg: '#93c5fd' },
  { bg: '#edf7f2', fg: '#047857', darkBg: '#132a22', darkFg: '#6ee7b7' },
  { bg: '#f4f1fa', fg: '#6d28d9', darkBg: '#231b35', darkFg: '#c4b5fd' },
  { bg: '#fdf2f4', fg: '#be123c', darkBg: '#2e1820', darkFg: '#fda4af' },
  { bg: '#fef6ec', fg: '#b45309', darkBg: '#2c2115', darkFg: '#fcd34d' },
]

function hashTone(name: string) {
  let h = 0
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0
  }
  return AVATAR_TONES[h % AVATAR_TONES.length]
}

function getInitials(name: string): string {
  const clean = (name || '?').trim()
  if (!clean) return '?'
  const first = Array.from(clean)[0]
  return first.toUpperCase()
}

function formatRelativeTime(isoStr: string, fallbackDisplay: string): string {
  const ts = Date.parse(isoStr)
  if (Number.isNaN(ts)) return fallbackDisplay
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 45) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`
  return fallbackDisplay.slice(5)
}

function formatEditorialDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr
  const [y, m, d] = parts
  const dt = new Date(y, m - 1, d)
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return `${y} 年 ${m} 月 ${d} 日 · ${weekdays[dt.getDay()]}`
}

function renderInlineLinks(text: string): React.ReactNode[] {
  const urlRe = /(https?:\/\/[^\s<>()[\]"']+)/g
  const segments = text.split(urlRe)
  return segments.map((seg, i) => {
    if (seg.startsWith('http://') || seg.startsWith('https://')) {
      const display = seg.length > 52 ? `${seg.slice(0, 48)}…` : seg
      return (
        <a
          key={i}
          href={seg}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="underline decoration-1 underline-offset-2 hover:opacity-80 break-all"
          style={{ color: 'var(--r-accent)' }}
        >
          {display}
        </a>
      )
    }
    return <React.Fragment key={i}>{seg}</React.Fragment>
  })
}

function renderBoldAndLinks(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold" style={{ color: 'var(--r-ink)' }}>
          {part.slice(2, -2)}
        </strong>
      )
    }
    return <React.Fragment key={idx}>{renderInlineLinks(part)}</React.Fragment>
  })
}

const BriefingMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => {
    const lines = (content || '').split(/\r?\n/)
    const out: Array<{ type: 'h2' | 'h3' | 'ul' | 'p'; text?: string; items?: string[] }> = []
    let currentList: string[] = []

    const flushList = () => {
      if (currentList.length > 0) {
        out.push({ type: 'ul', items: currentList })
        currentList = []
      }
    }

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) {
        flushList()
        continue
      }
      if (line.startsWith('### ')) {
        flushList()
        out.push({ type: 'h3', text: line.slice(4).trim() })
      } else if (line.startsWith('## ')) {
        flushList()
        out.push({ type: 'h2', text: line.slice(3).trim() })
      } else if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
        currentList.push(line.slice(2).trim())
      } else {
        flushList()
        out.push({ type: 'p', text: line })
      }
    }
    flushList()
    return out
  }, [content])

  return (
    <div className="space-y-5 text-[15px] leading-[1.78]" style={{ color: 'var(--r-ink)' }}>
      {blocks.map((b, i) => {
        if (b.type === 'h2' || b.type === 'h3') {
          return (
            <h3
              key={i}
              className="font-editorial text-[19px] font-semibold tracking-[-0.01em] pt-2"
              style={{ color: 'var(--r-ink)' }}
            >
              {b.text}
            </h3>
          )
        }
        if (b.type === 'ul' && b.items) {
          return (
            <ul key={i} className="space-y-2.5 pl-4">
              {b.items.map((item, j) => (
                <li
                  key={j}
                  className="list-disc marker:text-slate-400 pl-1"
                  style={{ color: 'var(--r-ink)' }}
                >
                  {renderBoldAndLinks(item)}
                </li>
              ))}
            </ul>
          )
        }
        return (
          <p key={i} className="max-w-[65ch]">
            {renderBoldAndLinks(b.text || '')}
          </p>
        )
      })}
    </div>
  )
}

export const ReaderFrontView: React.FC<ReaderFrontViewProps> = ({
  isAdmin,
  initialTab = 'stream',
  onOpenAdmin,
  notify,
}) => {
  const [tab, setTab] = useState<ReaderTab>(initialTab)
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark'
    } catch {
      return false
    }
  })

  // Stream state
  const [scope, setScope] = useState<'all' | 'today' | 'edited' | 'media'>('all')
  const [selectedChannel, setSelectedChannel] = useState<string>('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [streamData, setStreamData] = useState<PublicStreamResponse | null>(null)
  const [items, setItems] = useState<StreamItem[]>([])
  const [page, setPage] = useState(1)
  const [loadingStream, setLoadingStream] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [privateLocked, setPrivateLocked] = useState(false)

  // Briefings state
  const [briefingData, setBriefingData] = useState<PublicBriefingsResponse | null>(null)
  const [selectedDate, setSelectedDate] = useState<string>('')
  const [loadingBriefing, setLoadingBriefing] = useState(false)
  const [generatingBriefing, setGeneratingBriefing] = useState(false)

  // Reading UX state
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [revisionOpenIds, setRevisionOpenIds] = useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [drawerItem, setDrawerItem] = useState<StreamItem | null>(null)
  const [bookmarks, setBookmarks] = useState<StreamItem[]>(() => {
    try {
      const raw = localStorage.getItem(BOOKMARKS_KEY)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const searchInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light')
    } catch {
      // ignore storage errors
    }
  }, [dark])

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 260)
    return () => window.clearTimeout(t)
  }, [query])

  // Keyboard shortcut `/` to focus search, `Escape` to close drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drawerItem) setDrawerItem(null)
        return
      }
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerItem])

  const loadStream = useCallback(
    async (targetPage = 1, append = false) => {
      if (append) setLoadingMore(true)
      else setLoadingStream(true)
      try {
        const res = await api.getPublicStream({
          q: debouncedQuery || undefined,
          channel: selectedChannel || undefined,
          scope,
          page: targetPage,
          page_size: 25,
        })
        setPrivateLocked(false)
        setStreamData(res)
        setPage(targetPage)
        setItems((prev) => (append ? [...prev, ...res.items] : res.items))
      } catch (err) {
        const msg = err instanceof Error ? err.message : ''
        if (msg.includes('401') || msg.includes('仅管理员可见')) {
          setPrivateLocked(true)
        } else {
          notify(msg || '加载信息流失败', 'error')
        }
      } finally {
        setLoadingStream(false)
        setLoadingMore(false)
      }
    },
    [debouncedQuery, selectedChannel, scope, notify],
  )

  const loadBriefings = useCallback(
    async (date?: string) => {
      setLoadingBriefing(true)
      try {
        const res = await api.getPublicBriefings(date)
        setPrivateLocked(false)
        setBriefingData(res)
        setSelectedDate(res.selected_date)
      } catch (err) {
        const msg = err instanceof Error ? err.message : ''
        if (msg.includes('401') || msg.includes('仅管理员可见')) {
          setPrivateLocked(true)
        }
      } finally {
        setLoadingBriefing(false)
      }
    },
    [],
  )

  useEffect(() => {
    loadStream(1, false)
  }, [loadStream])

  useEffect(() => {
    loadBriefings(selectedDate || undefined)
  }, [loadBriefings, selectedDate])

  const siteTitle = streamData?.site?.title || briefingData?.site?.title || 'Signal'
  const siteSubtitle =
    streamData?.site?.subtitle || briefingData?.site?.subtitle || '克制、实时的频道信息流与每日情报简报'

  const bookmarkSet = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks])

  const toggleBookmark = (item: StreamItem) => {
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.id === item.id)
      const next = exists ? prev.filter((b) => b.id !== item.id) : [item, ...prev]
      try {
        localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next.slice(0, 200)))
      } catch {
        // ignore quota errors
      }
      notify(exists ? '已移出收藏夹' : '已加入收藏夹')
      return next
    })
  }

  const copyContent = (id: string, text: string, label = '已复制正文') => {
    navigator.clipboard?.writeText(text)
    setCopiedId(id)
    notify(label)
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev))
    }, 1800)
  }

  const handleGenerateBriefing = async () => {
    if (!isAdmin) {
      notify('请先登录管理后台后再生成 AI 每日简报', 'error')
      onOpenAdmin()
      return
    }
    setGeneratingBriefing(true)
    try {
      const res = await api.generateDailyBriefing({ date: selectedDate || undefined })
      notify('每日简报已生成并存档')
      await loadBriefings(res.briefing.briefing_date)
    } catch (err) {
      notify(err instanceof Error ? err.message : '生成简报失败', 'error')
    } finally {
      setGeneratingBriefing(false)
    }
  }

  const switchTab = (next: ReaderTab) => {
    setTab(next)
    const pathMap: Record<ReaderTab, string> = {
      stream: '/',
      briefing: '/briefing',
      bookmarks: '/bookmarks',
      channels: '/channels',
    }
    try {
      window.history.replaceState(null, '', pathMap[next])
    } catch {
      // ignore history errors
    }
  }

  const stepBriefingDate = (delta: number) => {
    const dates = briefingData?.dates || []
    if (!dates.length) return
    const idx = dates.indexOf(selectedDate)
    if (idx === -1) return
    // dates is descending; delta -1 means older (idx + 1), delta +1 means newer (idx - 1)
    const nextIdx = idx - delta
    if (nextIdx >= 0 && nextIdx < dates.length) {
      setSelectedDate(dates[nextIdx])
    }
  }

  const currentBriefing: DailyBriefingItem | null = briefingData?.current || null
  const dateIdx = (briefingData?.dates || []).indexOf(selectedDate)
  const canGoOlder = dateIdx >= 0 && dateIdx < (briefingData?.dates?.length || 0) - 1
  const canGoNewer = dateIdx > 0

  if (privateLocked) {
    return (
      <div className={`reader-surface ${dark ? 'reader-dark' : ''} min-h-screen flex items-center justify-center p-6`}>
        <div className="max-w-sm w-full text-center space-y-5">
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
            style={{ backgroundColor: 'var(--r-subtle)', border: '1px solid var(--r-border)' }}
          >
            <Lock className="w-5 h-5" style={{ color: 'var(--r-ink)' }} />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-editorial text-2xl font-semibold tracking-[-0.02em]">{siteTitle}</h1>
            <p className="text-[14px] leading-relaxed" style={{ color: 'var(--r-muted)' }}>
              当前信息流已设为私密访问，仅管理员登录后可见。
            </p>
          </div>
          <button
            onClick={onOpenAdmin}
            className="px-5 py-2.5 rounded-full text-[14px] font-medium text-white reader-transition"
            style={{ backgroundColor: 'var(--r-ink)', color: 'var(--r-bg)' }}
          >
            登录管理后台
          </button>
        </div>
      </div>
    )
  }

  const renderPostRow = (item: StreamItem) => {
    const tone = hashTone(item.source_channel)
    const isLong = item.content.length > 380
    const expanded = Boolean(expandedIds[item.id])
    const displayBody = isLong && !expanded ? `${item.content.slice(0, 360)}…` : item.content
    const saved = bookmarkSet.has(item.id)
    const revOpen = Boolean(revisionOpenIds[item.id])

    return (
      <article
        key={item.id}
        className="px-5 sm:px-6 py-5 reader-transition"
        style={{ borderBottom: '1px solid var(--r-border)' }}
      >
        <div className="flex gap-3.5">
          {/* Quiet Monogram Avatar */}
          <button
            type="button"
            onClick={() => {
              setSelectedChannel(item.source_channel)
              switchTab('stream')
            }}
            className="w-[38px] h-[38px] rounded-full shrink-0 flex items-center justify-center text-[14px] font-semibold select-none reader-transition hover:opacity-85 mt-0.5"
            style={{
              backgroundColor: dark ? tone.darkBg : tone.bg,
              color: dark ? tone.darkFg : tone.fg,
            }}
            title={`仅看 ${item.source_channel}`}
          >
            {getInitials(item.source_channel)}
          </button>

          {/* Content Column */}
          <div className="min-w-0 flex-1 space-y-2">
            {/* Typographic Metadata Line */}
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[14px]">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannel(item.source_channel)
                  switchTab('stream')
                }}
                className="font-semibold hover:underline underline-offset-2 truncate max-w-[260px]"
                style={{ color: 'var(--r-ink)' }}
              >
                {item.source_channel}
              </button>
              <span className="text-[13px] tabular-nums" style={{ color: 'var(--r-muted)' }}>
                · {formatRelativeTime(item.created_at, item.created_display)}
              </span>
              {item.edited && (
                <button
                  type="button"
                  onClick={() =>
                    setRevisionOpenIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                  }
                  className="text-[13px] hover:underline underline-offset-2 reader-transition"
                  style={{ color: 'var(--r-accent)' }}
                  title="原消息 24h 内已编辑并同步更新"
                >
                  · 已同步修订{item.edit_count > 1 ? ` (${item.edit_count})` : ''}
                </button>
              )}
              {item.is_media && (
                <span className="text-[13px]" style={{ color: 'var(--r-faint)' }}>
                  · 含媒体
                </span>
              )}
            </div>

            {/* Inline Revision Detail (when clicked) */}
            {revOpen && item.edited && (
              <div
                className="px-3.5 py-2.5 rounded-xl text-[13px] leading-relaxed space-y-1"
                style={{ backgroundColor: 'var(--r-subtle)', color: 'var(--r-muted)' }}
              >
                <div>
                  最近同步修订于 <span className="tabular-nums font-medium">{item.last_edited_at || '24h 内'}</span>
                  （共同步 {item.edit_count} 次，目标频道已自动更新）
                </div>
              </div>
            )}

            {/* Prose Body */}
            <div
              onClick={() => setDrawerItem(item)}
              className="text-[15px] leading-[1.72] whitespace-pre-wrap break-words max-w-[62ch] cursor-pointer"
              style={{ color: 'var(--r-ink)' }}
            >
              {renderInlineLinks(displayBody)}
            </div>

            {isLong && (
              <button
                type="button"
                onClick={() => setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                className="text-[13px] font-medium hover:underline underline-offset-2"
                style={{ color: 'var(--r-accent)' }}
              >
                {expanded ? '收起正文' : '展开全文'}
              </button>
            )}

            {/* Quiet Action Bar */}
            <div className="pt-1.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-5 text-[13px]" style={{ color: 'var(--r-muted)' }}>
                <button
                  type="button"
                  onClick={() => setDrawerItem(item)}
                  className="inline-flex items-center gap-1.5 hover:opacity-100 opacity-80 reader-transition"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>阅读</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleBookmark(item)}
                  className="inline-flex items-center gap-1.5 reader-transition"
                  style={{ color: saved ? 'var(--r-accent)' : 'var(--r-muted)' }}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`} />
                  <span>{saved ? '已收藏' : '收藏'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyContent(item.id, item.content)}
                  className="inline-flex items-center gap-1.5 hover:opacity-100 opacity-80 reader-transition"
                >
                  {copiedId === item.id ? (
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--r-accent)' }} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedId === item.id ? '已复制' : '复制'}</span>
                </button>
                {item.source_link && (
                  <a
                    href={item.source_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:opacity-100 opacity-80 reader-transition"
                  >
                    <span>原帖</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {item.target_channel && (
                <span
                  className="hidden sm:inline text-[12px] truncate max-w-[140px]"
                  style={{ color: 'var(--r-faint)' }}
                  title={`同步至 ${item.target_channel}`}
                >
                  → {item.target_channel}
                </span>
              )}
            </div>
          </div>
        </div>
      </article>
    )
  }

  return (
    <div className={`reader-surface ${dark ? 'reader-dark' : ''} min-h-screen`}>
      <div className="max-w-[1220px] mx-auto flex min-h-screen">
        {/* ==================== LEFT RAIL (DESKTOP) ==================== */}
        <aside className="hidden md:flex md:flex-col w-[224px] shrink-0 sticky top-0 h-screen px-4 py-6 justify-between">
          <div className="space-y-8">
            {/* Architectural Wordmark */}
            <button
              type="button"
              onClick={() => {
                setSelectedChannel('')
                switchTab('stream')
              }}
              className="flex items-center gap-2.5 px-2.5 text-left group"
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 28 28"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect
                  x="2"
                  y="2"
                  width="24"
                  height="24"
                  rx="7"
                  fill={dark ? '#f1f4f8' : '#0f1419'}
                />
                <path
                  d="M7.5 15.5L11.2 15.5L13.3 9.5L15.8 18.5L17.9 13.5L20.5 13.5"
                  stroke={dark ? '#0b0d10' : '#ffffff'}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="text-[19px] font-bold tracking-[-0.03em] truncate">{siteTitle}</span>
            </button>

            {/* Quiet Navigation */}
            <nav className="space-y-1">
              {(
                [
                  ['stream', '信息流', Home, null],
                  ['briefing', '每日简报', FileText, null],
                  ['bookmarks', '收藏夹', Bookmark, bookmarks.length || null],
                  ['channels', '频道索引', Hash, streamData?.channels?.length || null],
                ] as const
              ).map(([key, label, Icon, count]) => {
                const active = tab === key
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => switchTab(key)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-[15px] reader-transition"
                    style={{
                      backgroundColor: active ? 'var(--r-subtle)' : 'transparent',
                      color: active ? 'var(--r-ink)' : 'var(--r-muted)',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.2 : 1.75} />
                      <span>{label}</span>
                    </span>
                    {count !== null && count > 0 && (
                      <span className="text-[13px] tabular-nums" style={{ color: 'var(--r-faint)' }}>
                        {count}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Bottom Controls */}
          <div className="space-y-1 pt-4" style={{ borderTop: '1px solid var(--r-border)' }}>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-[14px] reader-transition"
              style={{ color: 'var(--r-muted)' }}
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{dark ? '浅色纸面' : '深色墨韵'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[14px] reader-transition"
              style={{ color: 'var(--r-muted)' }}
            >
              <span className="flex items-center gap-3">
                <Settings className="w-4 h-4" />
                <span>管理后台</span>
              </span>
              <ArrowUpRight className="w-3.5 h-3.5" style={{ color: 'var(--r-faint)' }} />
            </button>
          </div>
        </aside>

        {/* ==================== CENTER READING COLUMN ==================== */}
        <main
          className="flex-1 min-w-0 max-w-[660px] pb-20 md:pb-12"
          style={{
            borderLeft: '1px solid var(--r-border)',
            borderRight: '1px solid var(--r-border)',
          }}
        >
          {/* Sticky Frosted Header */}
          <header
            className="sticky top-0 z-20 backdrop-blur-md"
            style={{
              backgroundColor: 'var(--r-glass)',
              borderBottom: '1px solid var(--r-border)',
            }}
          >
            <div className="px-5 sm:px-6 h-14 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="md:hidden text-[17px] font-bold tracking-[-0.03em] truncate">
                  {siteTitle}
                </span>
                <span className="md:hidden text-[13px]" style={{ color: 'var(--r-faint)' }}>
                  /
                </span>
                <h1 className="text-[16px] sm:text-[17px] font-semibold tracking-[-0.015em] truncate">
                  {tab === 'stream' && (selectedChannel || '信息流')}
                  {tab === 'briefing' && '每日简报'}
                  {tab === 'bookmarks' && '收藏夹'}
                  {tab === 'channels' && '频道索引'}
                </h1>
                {tab === 'stream' && selectedChannel && (
                  <button
                    type="button"
                    onClick={() => setSelectedChannel('')}
                    className="inline-flex items-center gap-1 text-[13px] hover:underline"
                    style={{ color: 'var(--r-accent)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                    全部
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {tab === 'stream' && (
                  <button
                    type="button"
                    onClick={() => loadStream(1, false)}
                    className="p-2 rounded-full reader-transition"
                    style={{ color: 'var(--r-muted)' }}
                    title="刷新信息流"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingStream ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDark((d) => !d)}
                  className="md:hidden p-2 rounded-full reader-transition"
                  style={{ color: 'var(--r-muted)' }}
                  aria-label="切换主题"
                >
                  {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="md:hidden p-2 rounded-full reader-transition"
                  style={{ color: 'var(--r-muted)' }}
                  aria-label="进入管理后台"
                  title="管理后台"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Stream Segmented Underline Tabs */}
            {tab === 'stream' && (
              <div className="px-5 sm:px-6 flex items-center gap-6 text-[14px]">
                {(
                  [
                    ['all', '全部'],
                    ['today', '今日'],
                    ['edited', '已同步修订'],
                    ['media', '媒体'],
                  ] as const
                ).map(([k, label]) => {
                  const active = scope === k
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setScope(k)}
                      className="relative py-2.5 font-medium reader-transition whitespace-nowrap"
                      style={{ color: active ? 'var(--r-ink)' : 'var(--r-muted)' }}
                    >
                      {label}
                      {active && (
                        <span
                          className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full"
                          style={{ backgroundColor: 'var(--r-ink)' }}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Mobile inline search bar for Stream */}
            {tab === 'stream' && (
              <div className="xl:hidden px-5 sm:px-6 pb-3 pt-1">
                <div className="relative">
                  <Search
                    className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--r-faint)' }}
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索信息流、频道或关键词..."
                    className="w-full pl-9 pr-8 py-2 rounded-full text-[14px] focus:outline-none"
                    style={{
                      backgroundColor: 'var(--r-subtle)',
                      color: 'var(--r-ink)',
                    }}
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--r-faint)' }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </header>

          {/* ==================== VIEW: STREAM ==================== */}
          {tab === 'stream' && (
            <div>
              {loadingStream && items.length === 0 ? (
                <div className="py-20 text-center text-[14px]" style={{ color: 'var(--r-muted)' }}>
                  正在载入最新信息流...
                </div>
              ) : items.length === 0 ? (
                <div className="px-6 py-20 text-center space-y-3">
                  <p className="font-editorial text-[20px] font-medium">暂时还没有符合条件的动态</p>
                  <p className="text-[14px] max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--r-muted)' }}>
                    {selectedChannel || debouncedQuery || scope !== 'all'
                      ? '可清除筛选条件查看全部信息流，或等待频道发布新消息。'
                      : '当 Telegram 转发规则开始同步频道消息（或在后台沙盒测试写入日志）后，内容会实时呈现于此。'}
                  </p>
                  {(selectedChannel || debouncedQuery || scope !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChannel('')
                        setQuery('')
                        setScope('all')
                      }}
                      className="text-[14px] font-medium hover:underline"
                      style={{ color: 'var(--r-accent)' }}
                    >
                      重置筛选
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {items.map(renderPostRow)}
                  {streamData?.has_more && (
                    <div className="py-6 text-center">
                      <button
                        type="button"
                        disabled={loadingMore}
                        onClick={() => loadStream(page + 1, true)}
                        className="px-5 py-2 rounded-full text-[14px] font-medium reader-transition"
                        style={{
                          backgroundColor: 'var(--r-subtle)',
                          color: 'var(--r-ink)',
                        }}
                      >
                        {loadingMore ? '加载中...' : '加载更早动态'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ==================== VIEW: EDITORIAL DAILY BRIEFING ==================== */}
          {tab === 'briefing' && (
            <div className="px-5 sm:px-9 py-7 space-y-7">
              {/* Date Stepper + Single Primary Action */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canGoOlder}
                    onClick={() => stepBriefingDate(-1)}
                    className="p-1.5 rounded-lg disabled:opacity-30 reader-transition"
                    style={{ color: 'var(--r-muted)' }}
                    title="前一天"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    aria-label="选择简报日期"
                    className="px-2.5 py-1.5 rounded-lg text-[14px] font-medium tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: 'var(--r-subtle)',
                      color: 'var(--r-ink)',
                    }}
                  >
                    {(briefingData?.dates || [selectedDate].filter(Boolean)).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!canGoNewer}
                    onClick={() => stepBriefingDate(1)}
                    className="p-1.5 rounded-lg disabled:opacity-30 reader-transition"
                    style={{ color: 'var(--r-muted)' }}
                    title="后一天"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={generatingBriefing}
                  onClick={handleGenerateBriefing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-medium reader-transition disabled:opacity-60"
                  style={{ backgroundColor: 'var(--r-ink)', color: 'var(--r-bg)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {generatingBriefing ? '正在撰稿...' : '生成 AI 简报'}
                </button>
              </div>

              {loadingBriefing && !currentBriefing ? (
                <div className="py-16 text-center text-[14px]" style={{ color: 'var(--r-muted)' }}>
                  正在排印每日简报...
                </div>
              ) : currentBriefing ? (
                <article className="space-y-7">
                  {/* Editorial Broadsheet Masthead */}
                  <header className="space-y-3.5 pb-6" style={{ borderBottom: '1px solid var(--r-border)' }}>
                    <div className="font-editorial text-[14px] tabular-nums" style={{ color: 'var(--r-muted)' }}>
                      {formatEditorialDate(currentBriefing.briefing_date)}
                    </div>
                    <h2 className="font-editorial text-[28px] sm:text-[32px] leading-[1.24] tracking-[-0.02em] font-semibold">
                      {currentBriefing.title}
                    </h2>
                    {currentBriefing.lead && (
                      <p
                        className="text-[15px] leading-[1.75] max-w-[62ch]"
                        style={{ color: 'var(--r-muted)' }}
                      >
                        {currentBriefing.lead}
                      </p>
                    )}
                    <div
                      className="pt-1 flex flex-wrap items-center justify-between gap-3 text-[13px] tabular-nums"
                      style={{ color: 'var(--r-faint)' }}
                    >
                      <span>
                        涵盖 {currentBriefing.source_count} 个频道 · 收录 {currentBriefing.message_count} 条动态
                        {currentBriefing.model_used ? ` · ${currentBriefing.model_used}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyContent(
                            `briefing-${currentBriefing.briefing_date}`,
                            `# ${currentBriefing.title}\n\n${currentBriefing.lead}\n\n${currentBriefing.content}`,
                            '已复制简报 Markdown',
                          )
                        }
                        className="inline-flex items-center gap-1 hover:underline"
                        style={{ color: 'var(--r-accent)' }}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        复制 Markdown
                      </button>
                    </div>
                  </header>

                  {/* Key Takeaways */}
                  {currentBriefing.highlights && currentBriefing.highlights.length > 0 && (
                    <section className="space-y-4 pb-6" style={{ borderBottom: '1px solid var(--r-border)' }}>
                      <h3 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: 'var(--r-ink)' }}>
                        核心要闻
                      </h3>
                      <ol className="space-y-4">
                        {currentBriefing.highlights.map((h, i) => (
                          <li key={i} className="flex gap-3.5 text-[15px] leading-[1.7]">
                            <span
                              className="font-editorial text-[16px] font-semibold tabular-nums shrink-0 w-5 pt-0.5"
                              style={{ color: 'var(--r-faint)' }}
                            >
                              {i + 1}.
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold">{h.topic}</span>
                              {h.topic && h.summary ? '：' : ''}
                              <span>{h.summary}</span>
                              {h.channel && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedChannel(h.channel)
                                    switchTab('stream')
                                  }}
                                  className="ml-2 text-[13px] hover:underline"
                                  style={{ color: 'var(--r-faint)' }}
                                >
                                  {h.channel}
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}

                  {/* Full Structured Sections */}
                  <section>
                    <BriefingMarkdown content={currentBriefing.content} />
                  </section>
                </article>
              ) : null}
            </div>
          )}

          {/* ==================== VIEW: BOOKMARKS ==================== */}
          {tab === 'bookmarks' && (
            <div>
              {bookmarks.length === 0 ? (
                <div className="px-6 py-20 text-center space-y-2">
                  <p className="font-editorial text-[20px] font-medium">收藏夹还是空的</p>
                  <p className="text-[14px]" style={{ color: 'var(--r-muted)' }}>
                    在信息流中点击「收藏」，值得反复回味的内容会保存在本机浏览器。
                  </p>
                </div>
              ) : (
                bookmarks.map(renderPostRow)
              )}
            </div>
          )}

          {/* ==================== VIEW: CHANNELS DIRECTORY ==================== */}
          {tab === 'channels' && (
            <div>
              {!streamData?.channels?.length ? (
                <div className="px-6 py-20 text-center space-y-2">
                  <p className="font-editorial text-[20px] font-medium">暂无已接入频道</p>
                  <p className="text-[14px]" style={{ color: 'var(--r-muted)' }}>
                    前往管理后台添加转发规则后，源频道将自动汇集于此。
                  </p>
                </div>
              ) : (
                <div>
                  {streamData.channels.map((ch) => {
                    const tone = hashTone(ch.name)
                    return (
                      <button
                        key={ch.name}
                        type="button"
                        onClick={() => {
                          setSelectedChannel(ch.name)
                          switchTab('stream')
                        }}
                        className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left reader-transition hover:opacity-90"
                        style={{ borderBottom: '1px solid var(--r-border)' }}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <span
                            className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center text-[14px] font-semibold"
                            style={{
                              backgroundColor: dark ? tone.darkBg : tone.bg,
                              color: dark ? tone.darkFg : tone.fg,
                            }}
                          >
                            {getInitials(ch.name)}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[15px] font-semibold truncate">{ch.name}</div>
                            <div className="text-[13px] mt-0.5" style={{ color: 'var(--r-muted)' }}>
                              {ch.sync_edit_enabled ? '已开启 24h 原消息编辑同步' : '实时转发频道'}
                            </div>
                          </div>
                        </div>
                        <span className="text-[14px] tabular-nums shrink-0" style={{ color: 'var(--r-muted)' }}>
                          {ch.count} 条
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </main>

        {/* ==================== RIGHT RAIL (DESKTOP XL+) ==================== */}
        <aside className="hidden xl:block w-[320px] shrink-0 sticky top-0 h-screen overflow-y-auto px-6 py-5 space-y-6">
          {/* Search Input */}
          <div className="relative">
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--r-faint)' }}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                if (tab !== 'stream') switchTab('stream')
              }}
              placeholder="搜索信息流或频道  /"
              className="w-full pl-9 pr-8 py-2.5 rounded-full text-[14px] focus:outline-none reader-transition"
              style={{
                backgroundColor: 'var(--r-subtle)',
                color: 'var(--r-ink)',
              }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--r-faint)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Today's Briefing Preview */}
          <section
            className="rounded-2xl p-5 space-y-3.5"
            style={{ backgroundColor: 'var(--r-subtle)' }}
          >
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-editorial text-[17px] font-semibold">每日简报</h2>
              <span className="text-[12px] tabular-nums" style={{ color: 'var(--r-faint)' }}>
                {briefingData?.today || selectedDate}
              </span>
            </div>

            {currentBriefing && currentBriefing.highlights.length > 0 ? (
              <ul className="space-y-2.5 text-[13.5px] leading-[1.6]">
                {currentBriefing.highlights.slice(0, 3).map((h, i) => (
                  <li key={i} style={{ color: 'var(--r-ink)' }}>
                    <span className="font-medium">{h.topic}</span>
                    {h.summary && (
                      <span style={{ color: 'var(--r-muted)' }}>：{h.summary.slice(0, 48)}</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--r-muted)' }}>
                {currentBriefing?.lead || siteSubtitle}
              </p>
            )}

            <button
              type="button"
              onClick={() => switchTab('briefing')}
              className="text-[13px] font-medium hover:underline underline-offset-2"
              style={{ color: 'var(--r-accent)' }}
            >
              阅读完整简报 →
            </button>
          </section>

          {/* Active Channels */}
          <section
            className="rounded-2xl p-5 space-y-3"
            style={{ backgroundColor: 'var(--r-subtle)' }}
          >
            <div className="flex items-baseline justify-between">
              <h2 className="text-[14px] font-semibold">频道来源</h2>
              {streamData && (
                <span className="text-[12px] tabular-nums" style={{ color: 'var(--r-faint)' }}>
                  今日 {streamData.stats.today_count} 条
                </span>
              )}
            </div>

            {!streamData?.channels?.length ? (
              <p className="text-[13px]" style={{ color: 'var(--r-muted)' }}>
                暂无活跃频道
              </p>
            ) : (
              <div className="space-y-1">
                {streamData.channels.slice(0, 8).map((ch) => {
                  const active = selectedChannel === ch.name && tab === 'stream'
                  return (
                    <button
                      key={ch.name}
                      type="button"
                      onClick={() => {
                        setSelectedChannel(active ? '' : ch.name)
                        switchTab('stream')
                      }}
                      className="w-full flex items-center justify-between py-1.5 px-2 -mx-2 rounded-lg text-[14px] reader-transition"
                      style={{
                        backgroundColor: active ? 'var(--r-accent-soft)' : 'transparent',
                        color: active ? 'var(--r-accent)' : 'var(--r-ink)',
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <span className="truncate">{ch.name}</span>
                      <span
                        className="text-[13px] tabular-nums shrink-0 ml-2"
                        style={{ color: active ? 'var(--r-accent)' : 'var(--r-faint)' }}
                      >
                        {ch.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* ==================== MOBILE BOTTOM BAR ==================== */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 backdrop-blur-md grid grid-cols-4"
        style={{
          backgroundColor: 'var(--r-glass)',
          borderTop: '1px solid var(--r-border)',
        }}
      >
        {(
          [
            ['stream', '信息流', Home],
            ['briefing', '简报', FileText],
            ['bookmarks', '收藏', Bookmark],
            ['channels', '频道', Hash],
          ] as const
        ).map(([key, label, Icon]) => {
          const active = tab === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => switchTab(key)}
              className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
              style={{ color: active ? 'var(--r-ink)' : 'var(--r-muted)' }}
            >
              <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.2 : 1.75} />
              <span>{label}</span>
            </button>
          )
        })}
      </nav>

      {/* ==================== READING DETAIL DRAWER ==================== */}
      {drawerItem && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]"
          onClick={() => setDrawerItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[540px] h-full overflow-y-auto px-6 sm:px-8 py-6 space-y-6 shadow-2xl"
            style={{ backgroundColor: 'var(--r-bg)', color: 'var(--r-ink)' }}
          >
            <div
              className="flex items-center justify-between pb-4"
              style={{ borderBottom: '1px solid var(--r-border)' }}
            >
              <div className="min-w-0">
                <div className="text-[16px] font-semibold truncate">{drawerItem.source_channel}</div>
                <div className="text-[13px] tabular-nums mt-0.5" style={{ color: 'var(--r-muted)' }}>
                  {drawerItem.created_display}
                  {drawerItem.target_channel ? ` · 同步至 ${drawerItem.target_channel}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerItem(null)}
                className="p-2 rounded-full reader-transition"
                style={{ color: 'var(--r-muted)' }}
                aria-label="关闭阅读抽屉"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerItem.edited && (
              <div
                className="px-4 py-3 rounded-xl text-[13px] leading-relaxed"
                style={{ backgroundColor: 'var(--r-subtle)', color: 'var(--r-muted)' }}
              >
                此消息在源频道更新后已于{' '}
                <span className="tabular-nums font-medium">{drawerItem.last_edited_at || '24h 内'}</span>{' '}
                自动同步修订（累计 {drawerItem.edit_count} 次）。
              </div>
            )}

            <div className="text-[15.5px] leading-[1.82] whitespace-pre-wrap break-words">
              {renderInlineLinks(drawerItem.content)}
            </div>

            {drawerItem.original_text &&
              drawerItem.original_text.trim() !== drawerItem.content.trim() && (
                <div
                  className="pt-5 space-y-2"
                  style={{ borderTop: '1px solid var(--r-border)' }}
                >
                  <div className="text-[13px] font-medium" style={{ color: 'var(--r-muted)' }}>
                    原始消息原文
                  </div>
                  <div
                    className="text-[14px] leading-[1.7] whitespace-pre-wrap break-words"
                    style={{ color: 'var(--r-muted)' }}
                  >
                    {drawerItem.original_text}
                  </div>
                </div>
              )}

            <div
              className="pt-4 flex flex-wrap items-center gap-4 text-[14px]"
              style={{ borderTop: '1px solid var(--r-border)' }}
            >
              <button
                type="button"
                onClick={() => toggleBookmark(drawerItem)}
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: bookmarkSet.has(drawerItem.id) ? 'var(--r-accent)' : 'var(--r-ink)' }}
              >
                <Bookmark
                  className={`w-4 h-4 ${bookmarkSet.has(drawerItem.id) ? 'fill-current' : ''}`}
                />
                {bookmarkSet.has(drawerItem.id) ? '已收藏' : '收藏'}
              </button>
              <button
                type="button"
                onClick={() => copyContent(drawerItem.id, drawerItem.content)}
                className="inline-flex items-center gap-1.5 font-medium"
                style={{ color: 'var(--r-ink)' }}
              >
                <Copy className="w-4 h-4" />
                复制全文
              </button>
              {drawerItem.source_link && (
                <a
                  href={drawerItem.source_link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium hover:underline"
                  style={{ color: 'var(--r-accent)' }}
                >
                  查看 Telegram 原帖
                  <ArrowUpRight className="w-4 h-4" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
