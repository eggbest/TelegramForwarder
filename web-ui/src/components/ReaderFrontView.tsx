import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Hash,
  Home,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Sparkles,
  Sun,
  SunMoon,
  User as UserIcon,
  X,
} from 'lucide-react'
import { api } from '../api'
import type {
  AuthStatus,
  BriefingEdition,
  DailyBriefingItem,
  PublicBriefingsResponse,
  PublicStreamResponse,
  StreamItem,
} from '../types'
import { ArticleReaderDrawer } from './ArticleReaderDrawer'
import { BrandLogo } from './BrandLogo'
import { EmailAuthModal } from './EmailAuthModal'
import { ShareSheetModal, type ShareTarget } from './ShareSheetModal'
import { ImageLightbox, PostMediaGallery } from './TelegraphArticleRenderer'
import {
  extractPrimaryCitation,
  extractTelegraphUrl,
  renderTelegramMarkdown,
  stripTelegramMarkdown,
  truncateTelegramMarkdown,
} from '../utils/telegramMarkdown'
import { useGalleryTheme } from '../utils/useGalleryTheme'

interface ReaderFrontViewProps {
  auth: AuthStatus | null
  isAdmin: boolean
  initialTab?: ReaderTab
  onAuthUpdated: (next: AuthStatus) => void
  onLogout: () => Promise<void>
  onOpenAdmin: () => void
  notify: (msg: string, type?: 'success' | 'error') => void
}

export type ReaderTab = 'stream' | 'briefing' | 'bookmarks' | 'channels'

const BOOKMARKS_KEY = 'tf_reader_bookmarks_v1'
const COMFORT_KEY = 'tf_gallery_comfort_v1'

const SEAL_TONES = [
  { bg: '#ecebe6', fg: '#2b2a26', border: '#dedcd5', darkBg: '#202229', darkFg: '#d8d6cf', darkBorder: '#2e313b' },
  { bg: '#e8eef8', fg: '#1e3a8a', border: '#d4e0f4', darkBg: '#192234', darkFg: '#93c5fd', darkBorder: '#263552' },
  { bg: '#e7f2ec', fg: '#115e59', border: '#cfe4d9', darkBg: '#152722', darkFg: '#6ee7b7', darkBorder: '#213f36' },
  { bg: '#f4ebe6', fg: '#9a3412', border: '#e7d5ca', darkBg: '#2b1e19', darkFg: '#fdba74', darkBorder: '#432d25' },
  { bg: '#efeaf6', fg: '#5b21b6', border: '#ded4ee', darkBg: '#221c30', darkFg: '#c4b5fd', darkBorder: '#352b4a' },
  { bg: '#f5eaee', fg: '#9f1239', border: '#e9d3dc', darkBg: '#2c1a22', darkFg: '#fda4af', darkBorder: '#452835' },
]

function hashSeal(name: string) {
  let h = 0
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0
  }
  return SEAL_TONES[h % SEAL_TONES.length]
}

function getInitials(name: string): string {
  const clean = (name || '?').trim()
  if (!clean) return '?'
  return Array.from(clean)[0].toUpperCase()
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

function formatChapterDate(dateStr: string, todayStr: string): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr
  const [y, m, d] = parts
  const dt = new Date(y, m - 1, d)
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  if (dateStr === todayStr) return `今天 · ${m} 月 ${d} 日 ${weekdays[dt.getDay()]}`
  // Check yesterday
  const tParts = todayStr.split('-').map(Number)
  if (tParts.length === 3) {
    const tDate = new Date(tParts[0], tParts[1] - 1, tParts[2])
    const diffDays = Math.round((tDate.getTime() - dt.getTime()) / 86400000)
    if (diffDays === 1) return `昨天 · ${m} 月 ${d} 日 ${weekdays[dt.getDay()]}`
  }
  return `${m} 月 ${d} 日 · ${weekdays[dt.getDay()]}`
}

function formatTopImprint(): string {
  const now = new Date()
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${m}月${d}日 · ${weekdays[now.getDay()]}`
}

const BriefingMarkdown: React.FC<{ content: string; comfortable?: boolean }> = ({
  content,
  comfortable = false,
}) => {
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
    <div
      className={`space-y-5 ${comfortable ? 'text-[16px] leading-[1.88]' : 'text-[15px] leading-[1.8]'}`}
      style={{ color: 'var(--g-ink)' }}
    >
      {blocks.map((b, i) => {
        if (b.type === 'h2' || b.type === 'h3') {
          return (
            <h3
              key={i}
              className="font-editorial text-[20px] font-semibold tracking-[-0.015em] pt-3"
              style={{ color: 'var(--g-ink)' }}
            >
              {b.text}
            </h3>
          )
        }
        if (b.type === 'ul' && b.items) {
          return (
            <ul key={i} className="space-y-3 pl-4">
              {b.items.map((item, j) => (
                <li key={j} className="list-disc pl-1.5" style={{ color: 'var(--g-ink)' }}>
                  {renderTelegramMarkdown(item)}
                </li>
              ))}
            </ul>
          )
        }
        return (
          <p key={i} className="max-w-[65ch]">
            {renderTelegramMarkdown(b.text || '')}
          </p>
        )
      })}
    </div>
  )
}

export const ReaderFrontView: React.FC<ReaderFrontViewProps> = ({
  auth,
  isAdmin,
  initialTab = 'stream',
  onAuthUpdated,
  onLogout,
  onOpenAdmin,
  notify,
}) => {
  const [tab, setTab] = useState<ReaderTab>(initialTab)
  const { themePref, theme, setThemePref } = useGalleryTheme()
  const [comfortable, setComfortable] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMFORT_KEY) === '1'
    } catch {
      return false
    }
  })

  // Scroll progress & sticky header elevation
  const [scrollProgress, setScrollProgress] = useState(0)
  const [scrolled, setScrolled] = useState(false)

  // Edition masthead collapse state on stream view
  const [editionCollapsed, setEditionCollapsed] = useState(false)

  // Command search palette
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const cmdInputRef = useRef<HTMLInputElement | null>(null)

  // Stream state
  const [scope, setScope] = useState<'all' | 'today' | 'edited' | 'media'>('all')
  const [selectedChannel, setSelectedChannel] = useState<string>('')
  const [streamData, setStreamData] = useState<PublicStreamResponse | null>(null)
  const [items, setItems] = useState<StreamItem[]>([])
  const [page, setPage] = useState(1)
  const [loadingStream, setLoadingStream] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [privateLocked, setPrivateLocked] = useState(false)

  // Briefings state
  const [briefingData, setBriefingData] = useState<PublicBriefingsResponse | null>(null)
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      return (sp.get('date') || '').trim()
    } catch {
      return ''
    }
  })
  const [selectedEdition, setSelectedEdition] = useState<BriefingEdition | ''>(() => {
    try {
      const ed = (new URLSearchParams(window.location.search).get('edition') || '').trim().toLowerCase()
      return ed === 'morning' || ed === 'evening' ? ed : ''
    } catch {
      return ''
    }
  })
  const [loadingBriefing, setLoadingBriefing] = useState(false)
  const [generatingBriefing, setGeneratingBriefing] = useState(false)

  // Reading UX & Share Sheet state
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [revisionOpenIds, setRevisionOpenIds] = useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [drawerItem, setDrawerItem] = useState<StreamItem | null>(null)
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null)
  const [lightbox, setLightbox] = useState<{ src: string; gallery?: string[]; index?: number } | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [bookmarks, setBookmarks] = useState<StreamItem[]>(() => {
    try {
      const raw = localStorage.getItem(BOOKMARKS_KEY)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })

  const isDark = theme === 'obsidian'

  useEffect(() => {
    try {
      localStorage.setItem(COMFORT_KEY, comfortable ? '1' : '0')
    } catch {
      // ignore
    }
  }, [comfortable])

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 220)
    return () => window.clearTimeout(t)
  }, [query])

  // Reading progress hairline
  useEffect(() => {
    const onScroll = () => {
      const top = window.scrollY || 0
      setScrolled(top > 8)
      const docHeight = document.documentElement.scrollHeight - window.innerHeight
      if (docHeight > 40) {
        setScrollProgress(Math.min(100, Math.max(0, (top / docHeight) * 100)))
      } else {
        setScrollProgress(0)
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Keyboard shortcuts: Cmd/Ctrl+K or / opens Command Search, Escape closes overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightbox) setLightbox(null)
        else if (shareTarget) setShareTarget(null)
        else if (searchOpen) setSearchOpen(false)
        else if (drawerItem) closeDrawer()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(true)
        return
      }
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightbox, searchOpen, drawerItem, shareTarget])

  // Deep-link hydration: /?post=<id> opens that exact post in the Immersive Reading Drawer
  useEffect(() => {
    let active = true
    try {
      const postId = new URLSearchParams(window.location.search).get('post')
      if (postId && postId.trim()) {
        api
          .getPublicStreamItem(postId.trim())
          .then((res) => {
            if (active && res?.item) {
              setDrawerItem(res.item)
            }
          })
          .catch(() => {
            // Silently ignore expired/unknown post IDs
          })
      }
    } catch {
      // ignore
    }
    return () => {
      active = false
    }
  }, [])

  const openDrawer = useCallback((item: StreamItem) => {
    setDrawerItem(item)
    try {
      const url = new URL(window.location.href)
      url.searchParams.set('post', item.id)
      window.history.replaceState(null, '', `${url.pathname}${url.search}`)
    } catch {
      // ignore
    }
  }, [])

  const closeDrawer = useCallback(() => {
    setDrawerItem(null)
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has('post')) {
        url.searchParams.delete('post')
        const qs = url.searchParams.toString()
        window.history.replaceState(null, '', `${url.pathname}${qs ? `?${qs}` : ''}`)
      }
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => cmdInputRef.current?.focus(), 30)
    }
  }, [searchOpen])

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

  const loadBriefings = useCallback(async (date?: string, edition?: BriefingEdition) => {
    setLoadingBriefing(true)
    try {
      const res = await api.getPublicBriefings(date, edition)
      setPrivateLocked(false)
      setBriefingData(res)
      setSelectedDate(res.selected_date)
      setSelectedEdition(res.selected_edition)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('401') || msg.includes('仅管理员可见')) {
        setPrivateLocked(true)
      }
    } finally {
      setLoadingBriefing(false)
    }
  }, [])

  useEffect(() => {
    loadStream(1, false)
  }, [loadStream])

  useEffect(() => {
    loadBriefings(selectedDate || undefined, selectedEdition || undefined)
  }, [loadBriefings, selectedDate, selectedEdition])

  const siteTitle = streamData?.site?.title || briefingData?.site?.title || 'Signal'
  const siteSubtitle =
    streamData?.site?.subtitle || briefingData?.site?.subtitle || '克制、实时的频道信息流与每日情报简报'
  const todayStr = briefingData?.today || new Date().toISOString().slice(0, 10)

  const bookmarkSet = useMemo(() => new Set(bookmarks.map((b) => b.id)), [bookmarks])

  // Group chronological stream items by date for editorial chapter headers
  const groupedItems = useMemo(() => {
    const groups: Array<{ date: string; items: StreamItem[] }> = []
    for (const item of items) {
      const d = item.created_date || todayStr
      const last = groups[groups.length - 1]
      if (last && last.date === d) {
        last.items.push(item)
      } else {
        groups.push({ date: d, items: [item] })
      }
    }
    return groups
  }, [items, todayStr])

  // Sync bookmarks with cloud when authenticated
  useEffect(() => {
    if (!auth?.authenticated) return
    let active = true
    api
      .listBookmarks()
      .then((res) => {
        if (!active || !Array.isArray(res.items)) return
        setBookmarks((prev) => {
          const seen = new Set(res.items.map((b) => b.id))
          const merged = [...res.items, ...prev.filter((b) => !seen.has(b.id))].slice(0, 200)
          try {
            localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(merged))
          } catch {
            // ignore
          }
          return merged
        })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [auth?.authenticated])

  const toggleBookmark = (item: StreamItem) => {
    const exists = bookmarkSet.has(item.id)
    setBookmarks((prev) => {
      const next = exists ? prev.filter((b) => b.id !== item.id) : [item, ...prev]
      try {
        localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next.slice(0, 200)))
      } catch {
        // ignore
      }
      return next
    })

    if (auth?.authenticated) {
      const op = exists ? api.deleteBookmark(item.id) : api.saveBookmark(item)
      op.then(() => {
        notify(exists ? '已移出云端收藏夹' : '已同步至云端收藏夹')
      }).catch(() => {
        notify(exists ? '已移出本地收藏夹' : '已加入本地收藏夹')
      })
    } else {
      notify(exists ? '已移出收藏夹' : '已加入收藏夹')
    }
  }

  const copyContent = (id: string, text: string, label = '已复制正文') => {
    navigator.clipboard?.writeText(text)
    setCopiedId(id)
    notify(label)
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev))
    }, 1800)
  }

  const handleGenerateBriefing = async (editionOverride?: BriefingEdition) => {
    if (!isAdmin) {
      notify('请先登录管理后台后再生成 AI 早晚报', 'error')
      onOpenAdmin()
      return
    }
    const targetEd: BriefingEdition = editionOverride || selectedEdition || 'evening'
    setGeneratingBriefing(true)
    try {
      const res = await api.generateDailyBriefing({
        date: selectedDate || undefined,
        edition: targetEd,
      })
      notify(`${targetEd === 'morning' ? '每日早报' : '每日晚报'}已生成并存档`)
      await loadBriefings(res.briefing.briefing_date, targetEd)
    } catch (err) {
      notify(err instanceof Error ? err.message : '生成简报失败', 'error')
    } finally {
      setGeneratingBriefing(false)
    }
  }

  const switchTab = (next: ReaderTab) => {
    setTab(next)
    const edQs = selectedEdition ? `&edition=${encodeURIComponent(selectedEdition)}` : ''
    const pathMap: Record<ReaderTab, string> = {
      stream: '/',
      briefing: selectedDate
        ? `/briefing?date=${encodeURIComponent(selectedDate)}${edQs}`
        : selectedEdition
          ? `/briefing?edition=${encodeURIComponent(selectedEdition)}`
          : '/briefing',
      bookmarks: '/bookmarks',
      channels: '/channels',
    }
    try {
      window.history.replaceState(null, '', pathMap[next])
    } catch {
      // ignore
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const selectBriefingDate = (nextDate: string) => {
    setSelectedDate(nextDate)
    if (tab === 'briefing' && nextDate) {
      const edQs = selectedEdition ? `&edition=${encodeURIComponent(selectedEdition)}` : ''
      try {
        window.history.replaceState(null, '', `/briefing?date=${encodeURIComponent(nextDate)}${edQs}`)
      } catch {
        // ignore
      }
    }
  }

  const selectBriefingEdition = (nextEdition: BriefingEdition) => {
    setSelectedEdition(nextEdition)
    if (tab === 'briefing') {
      const qs = selectedDate
        ? `date=${encodeURIComponent(selectedDate)}&edition=${encodeURIComponent(nextEdition)}`
        : `edition=${encodeURIComponent(nextEdition)}`
      try {
        window.history.replaceState(null, '', `/briefing?${qs}`)
      } catch {
        // ignore
      }
    }
  }

  const stepBriefingDate = (delta: number) => {
    const dates = briefingData?.dates || []
    if (!dates.length) return
    const idx = dates.indexOf(selectedDate)
    if (idx === -1) return
    const nextIdx = idx - delta
    if (nextIdx >= 0 && nextIdx < dates.length) {
      selectBriefingDate(dates[nextIdx])
    }
  }

  const currentBriefing: DailyBriefingItem | null = briefingData?.current || null
  const dateIdx = (briefingData?.dates || []).indexOf(selectedDate)
  const canGoOlder = dateIdx >= 0 && dateIdx < (briefingData?.dates?.length || 0) - 1
  const canGoNewer = dateIdx > 0

  const themeSwatches: Array<{ id: 'porcelain' | 'parchment' | 'obsidian'; label: string; color: string; ring: string }> = [
    { id: 'porcelain', label: '纸白', color: '#f8f8f6', ring: '#c8c6be' },
    { id: 'parchment', label: '暖宣', color: '#eadfcd', ring: '#bfa98a' },
    { id: 'obsidian', label: '墨黑', color: '#17191e', ring: '#5c606d' },
  ]

  // ==================== PRIVATE LOCKED SCREEN ====================
  if (privateLocked) {
    return (
      <div
        className="gallery-surface min-h-screen flex items-center justify-center p-6"
        data-theme={theme}
      >
        <div
          className="max-w-sm w-full rounded-2xl p-8 text-center space-y-5"
          style={{
            backgroundColor: 'var(--g-paper)',
            border: '1px solid var(--g-rule)',
            boxShadow: 'var(--g-shadow)',
          }}
        >
          <div className="flex items-center justify-center gap-2.5">
            <BrandLogo size={42} variant={theme} />
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center"
              style={{ backgroundColor: 'var(--g-subtle)' }}
            >
              <Lock className="w-4 h-4" style={{ color: 'var(--g-ink)' }} />
            </div>
          </div>
          <div className="space-y-1.5">
            <h1 className="font-editorial text-2xl font-semibold tracking-[-0.02em]">{siteTitle}</h1>
            <p className="text-[14px] leading-relaxed" style={{ color: 'var(--g-muted)' }}>
              当前信息流已设为私密阅读，仅管理员登录后可见。
            </p>
          </div>
          <button
            onClick={onOpenAdmin}
            className="px-5 py-2.5 rounded-full text-[14px] font-medium gallery-transition"
            style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
          >
            前往管理后台登录
          </button>
        </div>
      </div>
    )
  }

  // ==================== SINGLE EDITORIAL TIMELINE ENTRY ====================
  const renderTimelineEntry = (item: StreamItem, isLastInGroup: boolean) => {
    const seal = hashSeal(item.source_channel)
    const truncatedPreview = truncateTelegramMarkdown(item.content, 340)
    const isLong = truncatedPreview.truncated
    const expanded = Boolean(expandedIds[item.id])
    const displayBody = isLong && !expanded ? truncatedPreview.content : item.content
    const saved = bookmarkSet.has(item.id)
    const revOpen = Boolean(revisionOpenIds[item.id])
    const primaryUrl = extractPrimaryCitation(item.content)
    const hasTelegraph = Boolean(
      extractTelegraphUrl(item.content) || extractTelegraphUrl(item.original_text || ''),
    )

    return (
      <article
        key={item.id}
        className="group relative pl-6 sm:pl-8 pb-7"
      >
        {/* Subtle Vertical Timeline Hairline */}
        {!isLastInGroup && (
          <span
            aria-hidden="true"
            className="absolute left-[7px] top-[24px] bottom-0 w-px"
            style={{ backgroundColor: 'var(--g-rule)' }}
          />
        )}
        {/* Tactile Node Dot */}
        <span
          aria-hidden="true"
          className="absolute left-[3px] top-[18px] w-[9px] h-[9px] rounded-full gallery-transition"
          style={{
            backgroundColor: item.edited ? 'var(--g-accent)' : 'var(--g-paper)',
            border: `1.5px solid ${item.edited ? 'var(--g-accent)' : 'var(--g-faint)'}`,
          }}
        />

        {/* Elevated Paper Card (Clean single surface, interactive tactile hover) */}
        <div
          className="rounded-2xl px-5 sm:px-6 py-5 gallery-transition hover:-translate-y-[1px] group-hover:shadow-md"
          style={{
            backgroundColor: 'var(--g-paper)',
            border: '1px solid var(--g-rule)',
            boxShadow: 'var(--g-shadow)',
          }}
        >
          {/* Publisher Colophon Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannel(item.source_channel)
                  switchTab('stream')
                }}
                className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center text-[13px] font-semibold select-none gallery-transition hover:opacity-80"
                style={{
                  backgroundColor: isDark ? seal.darkBg : seal.bg,
                  color: isDark ? seal.darkFg : seal.fg,
                  border: `1px solid ${isDark ? seal.darkBorder : seal.border}`,
                }}
                title={`只看 ${item.source_channel}`}
              >
                {getInitials(item.source_channel)}
              </button>

              <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedChannel(item.source_channel)
                    switchTab('stream')
                  }}
                  className="text-[15px] font-semibold tracking-[-0.01em] hover:underline underline-offset-2 truncate max-w-[220px] sm:max-w-[300px]"
                  style={{ color: 'var(--g-ink)' }}
                >
                  {item.source_channel}
                </button>
                <span className="text-[13px] tabular-nums" style={{ color: 'var(--g-faint)' }}>
                  {item.created_time} · {formatRelativeTime(item.created_at, item.created_display)}
                </span>
                {item.edited && (
                  <button
                    type="button"
                    onClick={() =>
                      setRevisionOpenIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    className="text-[13px] font-medium hover:underline underline-offset-2 gallery-transition"
                    style={{ color: 'var(--g-accent)' }}
                    title="源频道 24h 内已修改并自动同步"
                  >
                    · 已同步修订{item.edit_count > 1 ? ` ×${item.edit_count}` : ''}
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hasTelegraph && (
                <button
                  type="button"
                  onClick={() => openDrawer(item)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-medium gallery-transition hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    color: 'var(--g-accent)',
                  }}
                  title="支持内置全文精排阅读"
                >
                  <BookOpen className="w-3 h-3" />
                  <span>全文可读</span>
                </button>
              )}
              {item.is_media && (
                <span className="text-[12px]" style={{ color: 'var(--g-faint)' }}>
                  图文
                </span>
              )}
            </div>
          </div>

          {/* Inline Synced Revision Note */}
          {revOpen && item.edited && (
            <div
              className="mt-3 px-3.5 py-2.5 rounded-xl text-[13px] leading-relaxed"
              style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
            >
              源消息已于{' '}
              <span className="tabular-nums font-medium" style={{ color: 'var(--g-ink)' }}>
                {item.last_edited_at || '24 小时内'}
              </span>{' '}
              自动同步修订（累计 {item.edit_count} 次，目标频道已实时更新）。
            </div>
          )}

          {/* Editorial Body Prose */}
          {displayBody && (
            <div
              onClick={() => openDrawer(item)}
              className={`mt-3.5 break-words max-w-[64ch] cursor-pointer ${
                comfortable ? 'text-[16px] leading-[1.85]' : 'text-[15px] leading-[1.76]'
              }`}
              style={{ color: 'var(--g-ink)' }}
            >
              {renderTelegramMarkdown(displayBody)}
            </div>
          )}

          {isLong && (
            <button
              type="button"
              onClick={() => setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
              className="mt-2 text-[13px] font-medium hover:underline underline-offset-2"
              style={{ color: 'var(--g-accent)' }}
            >
              {expanded ? '收起正文' : '展开全文'}
            </button>
          )}

          {/* Attached Telegram Photos (Cloudflare R2 CDN) */}
          {item.media_urls && item.media_urls.length > 0 && (
            <div className="mt-3.5">
              <PostMediaGallery
                urls={item.media_urls}
                compact
                onZoom={(src, index, allUrls) => setLightbox({ src, gallery: allUrls, index })}
              />
            </div>
          )}

          {/* Extracted Editorial Link Citation */}
          {primaryUrl && (
            <a
              href={primaryUrl.url}
              target="_blank"
              rel="noreferrer"
              className="mt-3.5 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl gallery-transition hover:opacity-90"
              style={{ backgroundColor: 'var(--g-subtle)' }}
            >
              <span className="flex items-center gap-2.5 min-w-0 text-[13px]">
                <Globe className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-faint)' }} />
                {primaryUrl.label && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0"
                    style={{ backgroundColor: 'var(--g-paper)', color: 'var(--g-accent)' }}
                  >
                    {primaryUrl.label}
                  </span>
                )}
                <span className="font-medium shrink-0" style={{ color: 'var(--g-ink)' }}>
                  {primaryUrl.host}
                </span>
                {primaryUrl.path && (
                  <span className="truncate hidden sm:inline" style={{ color: 'var(--g-muted)' }}>
                    {primaryUrl.path}
                  </span>
                )}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--g-faint)' }} />
            </a>
          )}

          {/* Quiet Editorial Footer Actions */}
          <div
            className="mt-4 pt-3 flex items-center justify-between gap-3 text-[13px]"
            style={{ borderTop: '1px solid var(--g-rule)' }}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-5" style={{ color: 'var(--g-muted)' }}>
              <button
                type="button"
                onClick={() => openDrawer(item)}
                className="inline-flex items-center gap-1.5 font-medium opacity-90 group-hover:opacity-100 hover:opacity-100 gallery-transition"
                style={{ color: hasTelegraph ? 'var(--g-accent)' : 'var(--g-ink)' }}
              >
                {hasTelegraph ? (
                  <BookOpen className="w-3.5 h-3.5" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>{hasTelegraph ? '快速预览全文' : '快速预览'}</span>
              </button>
              <a
                href={`/article/${encodeURIComponent(item.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 opacity-85 group-hover:opacity-100 hover:opacity-100 gallery-transition"
                style={{ color: 'var(--g-ink)' }}
                title="在新标签页中打开全屏沉浸阅读界面"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>新标签页沉浸读</span>
              </a>
              <button
                type="button"
                onClick={() => toggleBookmark(item)}
                className="inline-flex items-center gap-1.5 gallery-transition"
                style={{ color: saved ? 'var(--g-accent)' : 'var(--g-muted)' }}
              >
                <Bookmark className={`w-3.5 h-3.5 ${saved ? 'fill-current' : ''}`} />
                <span>{saved ? '已收藏' : '收藏'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShareTarget({ kind: 'post', item })}
                className="inline-flex items-center gap-1.5 opacity-80 group-hover:opacity-100 hover:opacity-100 gallery-transition"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>分享</span>
              </button>
              <button
                type="button"
                onClick={() => copyContent(item.id, item.content)}
                className="inline-flex items-center gap-1.5 opacity-80 group-hover:opacity-100 hover:opacity-100 gallery-transition"
              >
                {copiedId === item.id ? (
                  <Check className="w-3.5 h-3.5" style={{ color: 'var(--g-accent)' }} />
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
                  className="inline-flex items-center gap-1 opacity-80 group-hover:opacity-100 hover:opacity-100 gallery-transition"
                >
                  <span>原帖</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            {item.target_channel && (
              <span
                className="hidden sm:inline text-[12px] truncate max-w-[150px]"
                style={{ color: 'var(--g-faint)' }}
              >
                → {item.target_channel}
              </span>
            )}
          </div>
        </div>
      </article>
    )
  }

  return (
    <div className="gallery-surface min-h-screen pb-20 md:pb-16" data-theme={theme}>
      {/* Top 2px Reading Progress Hairline */}
      <div
        aria-hidden="true"
        className="fixed top-0 left-0 h-[2px] z-50 pointer-events-none"
        style={{
          width: `${scrollProgress}%`,
          backgroundColor: 'var(--g-accent)',
          opacity: scrollProgress > 1 ? 0.85 : 0,
        }}
      />

      {/* ==================== ARCHITECTURAL SINGLE-LINE TOP BAR ==================== */}
      <header
        className="sticky top-0 z-30 backdrop-blur-md gallery-transition"
        style={{
          backgroundColor: 'var(--g-glass)',
          borderBottom: `1px solid ${scrolled ? 'var(--g-rule)' : 'transparent'}`,
        }}
      >
        <div className="max-w-[1080px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Left: Publisher Emblem & Wordmark */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedChannel('')
                switchTab('stream')
              }}
              className="flex items-center gap-2.5 text-left group shrink-0"
            >
              <BrandLogo size={28} variant={theme} />
              <span className="font-editorial text-[21px] font-semibold tracking-[-0.025em]">
                {siteTitle}
              </span>
            </button>
            <span
              className="hidden sm:inline text-[13px] tabular-nums pl-3"
              style={{ color: 'var(--g-faint)', borderLeft: '1px solid var(--g-rule)' }}
            >
              {formatTopImprint()}
            </span>
          </div>

          {/* Center: Connected Minimal Navigation (Desktop) */}
          <nav className="hidden md:flex items-center gap-1 p-1 rounded-full" style={{ backgroundColor: 'var(--g-subtle)' }}>
            {(
              [
                ['stream', '信息流'],
                ['briefing', '每日简报'],
                ['bookmarks', bookmarks.length > 0 ? `收藏 ${bookmarks.length}` : '收藏夹'],
                ['channels', '频道'],
              ] as const
            ).map(([key, label]) => {
              const active = tab === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => switchTab(key)}
                  className="px-4 py-1.5 rounded-full text-[13.5px] font-medium gallery-transition whitespace-nowrap"
                  style={{
                    backgroundColor: active ? 'var(--g-paper)' : 'transparent',
                    color: active ? 'var(--g-ink)' : 'var(--g-muted)',
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  }}
                >
                  {label}
                </button>
              )
            })}
          </nav>

          {/* Right: Command Search + 3-Theme Material Dots + Admin */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-full text-[13px] gallery-transition"
              style={{
                backgroundColor: 'var(--g-subtle)',
                color: 'var(--g-muted)',
              }}
              aria-label="打开搜索"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">搜索</span>
              <span
                className="hidden lg:inline text-[11px] tabular-nums px-1.5 py-0.2 rounded"
                style={{ backgroundColor: 'var(--g-paper)', color: 'var(--g-faint)' }}
              >
                ⌘K
              </span>
            </button>

            {/* Auto Day/Night + 3 Curated Material Swatches: 自动 / 纸白 / 暖宣 / 墨黑 */}
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-full"
              style={{ backgroundColor: 'var(--g-subtle)' }}
              role="group"
              aria-label="切换材质与日夜主题"
            >
              <button
                type="button"
                onClick={() => setThemePref('auto')}
                title={`自动日夜模式（跟随系统或 19:00–07:00 自动切换，当前：${theme === 'obsidian' ? '夜间墨黑' : '日间纸白'}）`}
                aria-label="自动日夜主题"
                className="w-5 h-5 rounded-full flex items-center justify-center gallery-transition"
                style={{
                  backgroundColor: themePref === 'auto' ? 'var(--g-ink)' : 'transparent',
                  color: themePref === 'auto' ? 'var(--g-paper)' : 'var(--g-muted)',
                }}
              >
                <SunMoon className="w-3.5 h-3.5" />
              </button>
              <span className="w-px h-3" style={{ backgroundColor: 'var(--g-rule)' }} aria-hidden="true" />
              {themeSwatches.map((sw) => {
                const active = themePref === sw.id
                return (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => setThemePref(sw.id)}
                    title={`${sw.label}主题`}
                    aria-label={`${sw.label}主题`}
                    className="w-4 h-4 rounded-full gallery-transition"
                    style={{
                      backgroundColor: sw.color,
                      boxShadow: active
                        ? `0 0 0 1.5px var(--g-subtle), 0 0 0 3px var(--g-ink)`
                        : `inset 0 0 0 1px ${sw.ring}`,
                    }}
                  />
                )
              })}
            </div>

            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[13px] font-medium gallery-transition"
              style={{
                backgroundColor: auth?.authenticated ? 'var(--g-subtle)' : 'var(--g-ink)',
                color: auth?.authenticated ? 'var(--g-ink)' : 'var(--g-paper)',
              }}
              title={auth?.authenticated ? '阅读账号与邮箱验证' : '邮箱登录 / 注册'}
            >
              {auth?.authenticated ? (
                <>
                  <span
                    className="w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-semibold shrink-0"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    {getInitials(auth.display_name || auth.username || 'U')}
                  </span>
                  <span className="hidden sm:inline max-w-[84px] truncate">
                    {auth.display_name || auth.username}
                  </span>
                </>
              ) : (
                <>
                  <UserIcon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">登录</span>
                </>
              )}
            </button>

            {(!auth?.authenticated || isAdmin) && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[13px] font-medium gallery-transition"
                style={{
                  color: 'var(--g-muted)',
                  border: '1px solid var(--g-rule)',
                  backgroundColor: 'var(--g-paper)',
                }}
                title="进入管理后台"
              >
                <Settings className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">后台</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* ==================== MAIN CONTENT STAGE ==================== */}
      <div className="max-w-[1080px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7">
        {/* ==================== VIEW 1: STREAM (TOP EDITION MASTHEAD + TIMELINE) ==================== */}
        {tab === 'stream' && (
          <div className="space-y-8">
            {/* Showstopping Featured Daily Briefing Edition Card */}
            {currentBriefing && (
              <section
                className="rounded-[24px] overflow-hidden gallery-transition"
                style={{
                  backgroundColor: 'var(--g-edition-bg)',
                  color: 'var(--g-edition-ink)',
                  border: '1px solid var(--g-edition-rule)',
                  boxShadow: 'var(--g-shadow)',
                }}
              >
                {editionCollapsed ? (
                  <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="font-editorial text-[13px] tabular-nums shrink-0"
                        style={{ color: 'var(--g-edition-accent)' }}
                      >
                        今日简报 · {currentBriefing.briefing_date}
                      </span>
                      <span className="font-editorial text-[16px] font-medium truncate">
                        {currentBriefing.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-[13px]">
                      <button
                        type="button"
                        onClick={() => switchTab('briefing')}
                        className="hover:underline"
                        style={{ color: 'var(--g-edition-accent)' }}
                      >
                        阅读完整简报 →
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditionCollapsed(false)}
                        className="inline-flex items-center gap-1 opacity-75 hover:opacity-100"
                        style={{ color: 'var(--g-edition-muted)' }}
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="px-6 sm:px-9 py-7 sm:py-8 space-y-6">
                    {/* Edition Top Bar */}
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 pb-4"
                      style={{ borderBottom: '1px solid var(--g-edition-rule)' }}
                    >
                      <div className="font-editorial text-[14px] tabular-nums" style={{ color: 'var(--g-edition-accent)' }}>
                        每日简报 · {formatEditorialDate(currentBriefing.briefing_date)}
                      </div>
                      <div className="flex items-center gap-4 text-[13px]" style={{ color: 'var(--g-edition-muted)' }}>
                        <span className="tabular-nums hidden sm:inline">
                          {currentBriefing.source_count} 个频道 · {currentBriefing.message_count} 条动态
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditionCollapsed(true)}
                          className="inline-flex items-center gap-1 hover:opacity-100 opacity-75 gallery-transition"
                        >
                          <span>收起</span>
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Headline + Lead + Primary Action */}
                    <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                      <div className="space-y-3 max-w-[680px]">
                        <h1 className="font-editorial text-[26px] sm:text-[34px] leading-[1.22] tracking-[-0.025em] font-semibold">
                          {currentBriefing.title}
                        </h1>
                        {currentBriefing.lead && (
                          <p
                            className="text-[15px] leading-[1.72] max-w-[60ch]"
                            style={{ color: 'var(--g-edition-muted)' }}
                          >
                            {currentBriefing.lead}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShareTarget({ kind: 'briefing', briefing: currentBriefing })}
                          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-[13.5px] font-medium gallery-transition hover:opacity-90 whitespace-nowrap"
                          style={{
                            border: '1px solid var(--g-edition-rule)',
                            color: 'var(--g-edition-ink)',
                          }}
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>分享简报</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => switchTab('briefing')}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-[13.5px] font-medium gallery-transition hover:opacity-90 whitespace-nowrap"
                          style={{
                            backgroundColor: 'var(--g-edition-btn-bg)',
                            color: 'var(--g-edition-btn-ink)',
                          }}
                        >
                          <span>阅读完整简报</span>
                          <ArrowUpRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* 3-Column Scannable Key Takeaways Strip */}
                    {currentBriefing.highlights && currentBriefing.highlights.length > 0 && (
                      <div
                        className="pt-5 grid grid-cols-1 md:grid-cols-3 gap-5 md:gap-0"
                        style={{ borderTop: '1px solid var(--g-edition-rule)' }}
                      >
                        {currentBriefing.highlights.slice(0, 3).map((h, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              if (h.channel) setSelectedChannel(h.channel)
                              else switchTab('briefing')
                            }}
                            className={`text-left space-y-1.5 group gallery-transition ${
                              idx > 0 ? 'md:pl-6' : ''
                            } ${idx < 2 ? 'md:pr-6' : ''}`}
                            style={{
                              borderLeft: idx > 0 ? '1px solid var(--g-edition-rule)' : undefined,
                            }}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-[14px] font-semibold group-hover:underline underline-offset-2">
                                {h.topic}
                              </span>
                              {h.channel && (
                                <span
                                  className="text-[12px] shrink-0"
                                  style={{ color: 'var(--g-edition-faint)' }}
                                >
                                  {h.channel}
                                </span>
                              )}
                            </div>
                            <p
                              className="text-[13.5px] leading-[1.6] line-clamp-2"
                              style={{ color: 'var(--g-edition-muted)' }}
                            >
                              {h.summary}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Asymmetric 2-Column Reading Stage */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_272px] gap-10 items-start">
              {/* Left/Main: Chronological Timeline Stream */}
              <div className="min-w-0 space-y-6">
                {/* Stream Filter Bar */}
                <div
                  className="flex flex-wrap items-center justify-between gap-3"
                  style={{ borderBottom: '1px solid var(--g-rule)' }}
                >
                  <div className="flex flex-wrap items-center gap-5 text-[14px]">
                    {(
                      [
                        ['all', '全部动态'],
                        ['today', '今日'],
                        ['edited', '已同步修订'],
                        ['media', '图文'],
                      ] as const
                    ).map(([k, label]) => {
                      const active = scope === k
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setScope(k)}
                          className="relative pb-3 font-medium gallery-transition whitespace-nowrap"
                          style={{ color: active ? 'var(--g-ink)' : 'var(--g-muted)' }}
                        >
                          {label}
                          {active && (
                            <span
                              className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full"
                              style={{ backgroundColor: 'var(--g-ink)' }}
                            />
                          )}
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex items-center gap-3 pb-3 text-[13px]" style={{ color: 'var(--g-muted)' }}>
                    <button
                      type="button"
                      onClick={() => setComfortable((c) => !c)}
                      className="hover:opacity-100 opacity-80 gallery-transition whitespace-nowrap"
                      title="切换正文阅读字号"
                    >
                      字号：{comfortable ? '舒展' : '标准'}
                    </button>
                    <button
                      type="button"
                      onClick={() => loadStream(1, false)}
                      className="p-1 rounded-full hover:opacity-100 opacity-80 gallery-transition"
                      title="刷新信息流"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingStream ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Active Channel / Query Filter Indicator */}
                {(selectedChannel || debouncedQuery) && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl text-[13.5px]"
                    style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-muted)' }}
                  >
                    <span>
                      当前筛选：
                      {selectedChannel && (
                        <strong className="font-semibold" style={{ color: 'var(--g-ink)' }}>
                          {selectedChannel}
                        </strong>
                      )}
                      {selectedChannel && debouncedQuery ? ' · ' : ''}
                      {debouncedQuery && (
                        <strong className="font-semibold" style={{ color: 'var(--g-ink)' }}>
                          「{debouncedQuery}」
                        </strong>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChannel('')
                        setQuery('')
                      }}
                      className="font-medium hover:underline"
                      style={{ color: 'var(--g-accent)' }}
                    >
                      清除筛选
                    </button>
                  </div>
                )}

                {/* Timeline Stream Content */}
                {loadingStream && items.length === 0 ? (
                  <div className="py-20 text-center text-[14px]" style={{ color: 'var(--g-muted)' }}>
                    正在排印最新信息流...
                  </div>
                ) : groupedItems.length === 0 ? (
                  <div
                    className="rounded-2xl px-6 py-16 text-center space-y-2.5"
                    style={{
                      backgroundColor: 'var(--g-paper)',
                      border: '1px solid var(--g-rule)',
                    }}
                  >
                    <p className="font-editorial text-[20px] font-medium">暂时没有符合条件的动态</p>
                    <p className="text-[14px] max-w-sm mx-auto leading-relaxed" style={{ color: 'var(--g-muted)' }}>
                      {selectedChannel || debouncedQuery || scope !== 'all'
                        ? '尝试切换筛选维度，或清除关键词查看完整时间轴。'
                        : '当转发引擎开始同步频道动态（或在后台沙盒写入日志）后，消息会按时间轴优雅呈现于此。'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {groupedItems.map((group) => (
                      <section key={group.date} className="space-y-4">
                        {/* Editorial Date Chapter Divider */}
                        <div className="flex items-center gap-4">
                          <h2 className="font-editorial text-[16px] font-semibold tracking-[-0.01em] whitespace-nowrap">
                            {formatChapterDate(group.date, todayStr)}
                          </h2>
                          <span
                            aria-hidden="true"
                            className="flex-1 h-px"
                            style={{ backgroundColor: 'var(--g-rule)' }}
                          />
                          <span className="text-[12px] tabular-nums" style={{ color: 'var(--g-faint)' }}>
                            {group.items.length} 条
                          </span>
                        </div>

                        <div>
                          {group.items.map((item, idx) =>
                            renderTimelineEntry(item, idx === group.items.length - 1),
                          )}
                        </div>
                      </section>
                    ))}

                    {streamData?.has_more && (
                      <div className="pt-2 text-center">
                        <button
                          type="button"
                          disabled={loadingMore}
                          onClick={() => loadStream(page + 1, true)}
                          className="px-6 py-2.5 rounded-full text-[14px] font-medium gallery-transition"
                          style={{
                            backgroundColor: 'var(--g-paper)',
                            border: '1px solid var(--g-rule)',
                            color: 'var(--g-ink)',
                          }}
                        >
                          {loadingMore ? '加载中...' : '加载更早时间轴'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right Editorial Margin (Sticky on lg+) */}
              <aside className="hidden lg:block sticky top-24 space-y-8">
                {/* Typographic Edition Pulse */}
                {streamData && (
                  <div className="space-y-3">
                    <h2 className="text-[13px] font-semibold" style={{ color: 'var(--g-muted)' }}>
                      今日脉搏
                    </h2>
                    <div
                      className="grid grid-cols-3 gap-3 py-3.5"
                      style={{
                        borderTop: '1px solid var(--g-rule)',
                        borderBottom: '1px solid var(--g-rule)',
                      }}
                    >
                      <div>
                        <div className="font-editorial text-[24px] font-semibold tabular-nums leading-none">
                          {streamData.stats.today_count}
                        </div>
                        <div className="text-[12px] mt-1.5" style={{ color: 'var(--g-faint)' }}>
                          今日动态
                        </div>
                      </div>
                      <div>
                        <div className="font-editorial text-[24px] font-semibold tabular-nums leading-none">
                          {streamData.stats.channel_count}
                        </div>
                        <div className="text-[12px] mt-1.5" style={{ color: 'var(--g-faint)' }}>
                          订阅频道
                        </div>
                      </div>
                      <div>
                        <div className="font-editorial text-[24px] font-semibold tabular-nums leading-none">
                          {streamData.stats.edited_count}
                        </div>
                        <div className="text-[12px] mt-1.5" style={{ color: 'var(--g-faint)' }}>
                          修订同步
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Curated Channel Index */}
                <div className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-[13px] font-semibold" style={{ color: 'var(--g-muted)' }}>
                      频道来源
                    </h2>
                    <button
                      type="button"
                      onClick={() => switchTab('channels')}
                      className="text-[12px] hover:underline"
                      style={{ color: 'var(--g-faint)' }}
                    >
                      全部 →
                    </button>
                  </div>

                  {!streamData?.channels?.length ? (
                    <p className="text-[13px]" style={{ color: 'var(--g-faint)' }}>
                      暂无活跃频道
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {streamData.channels.slice(0, 10).map((ch) => {
                        const active = selectedChannel === ch.name
                        const seal = hashSeal(ch.name)
                        return (
                          <button
                            key={ch.name}
                            type="button"
                            onClick={() => setSelectedChannel(active ? '' : ch.name)}
                            className="w-full flex items-center justify-between gap-2.5 py-2 px-2.5 -mx-2.5 rounded-xl text-[14px] gallery-transition"
                            style={{
                              backgroundColor: active ? 'var(--g-accent-soft)' : 'transparent',
                              color: active ? 'var(--g-accent)' : 'var(--g-ink)',
                              fontWeight: active ? 600 : 400,
                            }}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-5 h-5 rounded-md shrink-0 flex items-center justify-center text-[11px] font-semibold"
                                style={{
                                  backgroundColor: isDark ? seal.darkBg : seal.bg,
                                  color: isDark ? seal.darkFg : seal.fg,
                                }}
                              >
                                {getInitials(ch.name)}
                              </span>
                              <span className="truncate">{ch.name}</span>
                            </span>
                            <span
                              className="text-[12.5px] tabular-nums shrink-0"
                              style={{ color: active ? 'var(--g-accent)' : 'var(--g-faint)' }}
                            >
                              {ch.count}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Colophon Footnote */}
                <div
                  className="pt-4 text-[12.5px] leading-relaxed"
                  style={{ borderTop: '1px solid var(--g-rule)', color: 'var(--g-faint)' }}
                >
                  <p>{siteSubtitle}</p>
                  <p className="mt-1.5">按 `/` 或 `⌘K` 随时全局检索</p>
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* ==================== VIEW 2: MUSEUM-GRADE BROADSHEET DAILY BRIEFING ==================== */}
        {tab === 'briefing' && (
          <div className="max-w-[760px] mx-auto space-y-6">
            {/* Archive Date Stepper + Morning/Evening Switcher + Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canGoOlder}
                    onClick={() => stepBriefingDate(-1)}
                    className="p-2 rounded-full disabled:opacity-30 gallery-transition"
                    style={{ backgroundColor: 'var(--g-paper)', border: '1px solid var(--g-rule)', color: 'var(--g-ink)' }}
                    title="前一日"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    value={selectedDate}
                    onChange={(e) => selectBriefingDate(e.target.value)}
                    aria-label="选择简报日期"
                    className="px-3.5 py-2 rounded-full text-[13.5px] font-medium tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: 'var(--g-paper)',
                      border: '1px solid var(--g-rule)',
                      color: 'var(--g-ink)',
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
                    className="p-2 rounded-full disabled:opacity-30 gallery-transition"
                    style={{ backgroundColor: 'var(--g-paper)', border: '1px solid var(--g-rule)', color: 'var(--g-ink)' }}
                    title="后一日"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Morning / Evening Edition Segmented Switcher */}
                <div
                  className="inline-flex items-center p-1 rounded-full text-[13px]"
                  style={{
                    backgroundColor: 'var(--g-subtle)',
                    border: '1px solid var(--g-rule)',
                  }}
                  role="tablist"
                  aria-label="切换早报与晚报"
                >
                  {(
                    [
                      ['morning', '早报 07:00', Sun],
                      ['evening', '晚报 19:00', Moon],
                    ] as const
                  ).map(([ed, label, Icon]) => {
                    const active = (selectedEdition || currentBriefing?.edition || 'evening') === ed
                    const archived = Boolean(briefingData?.editions_available?.[ed])
                    return (
                      <button
                        key={ed}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => selectBriefingEdition(ed)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-medium gallery-transition"
                        style={{
                          backgroundColor: active ? 'var(--g-paper)' : 'transparent',
                          color: active ? 'var(--g-ink)' : 'var(--g-muted)',
                          boxShadow: active ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                        }}
                      >
                        <Icon className="w-3.5 h-3.5" style={{ color: active ? 'var(--g-accent)' : undefined }} />
                        <span>{label}</span>
                        {archived && (
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: 'var(--g-accent)' }}
                            title="已存档 AI 简报"
                          />
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13px] font-medium gallery-transition"
                  style={{
                    backgroundColor: 'var(--g-paper)',
                    border: '1px solid var(--g-rule)',
                    color: 'var(--g-ink)',
                  }}
                  title="管理早报（07:00）与晚报（19:00）邮箱订阅"
                >
                  <Mail className="w-3.5 h-3.5" style={{ color: 'var(--g-accent)' }} />
                  <span>{auth?.authenticated ? '订阅设置' : '邮件订阅'}</span>
                </button>
                {currentBriefing && (
                  <button
                    type="button"
                    onClick={() => setShareTarget({ kind: 'briefing', briefing: currentBriefing })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13px] font-medium gallery-transition"
                    style={{
                      backgroundColor: 'var(--g-paper)',
                      border: '1px solid var(--g-rule)',
                      color: 'var(--g-ink)',
                    }}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    分享
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    disabled={generatingBriefing}
                    onClick={() => handleGenerateBriefing()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-medium gallery-transition disabled:opacity-60"
                    style={{ backgroundColor: 'var(--g-ink)', color: 'var(--g-paper)' }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {generatingBriefing
                      ? '正在撰稿...'
                      : `生成${(selectedEdition || currentBriefing?.edition) === 'morning' ? '早报' : '晚报'}`}
                  </button>
                )}
              </div>
            </div>

            {/* Archival Paper Broadsheet Sheet */}
            {loadingBriefing && !currentBriefing ? (
              <div className="py-20 text-center text-[14px]" style={{ color: 'var(--g-muted)' }}>
                正在排印每日早晚报...
              </div>
            ) : currentBriefing ? (
              <article
                className="rounded-[24px] px-6 sm:px-12 py-9 sm:py-12 space-y-9"
                style={{
                  backgroundColor: 'var(--g-paper)',
                  border: '1px solid var(--g-rule)',
                  boxShadow: 'var(--g-shadow)',
                }}
              >
                {/* Classic Double-Rule Newspaper Masthead */}
                <header className="space-y-4">
                  <div
                    className="pb-3 flex flex-wrap items-center justify-between gap-2 text-[13px] tabular-nums"
                    style={{
                      borderTop: '2px solid var(--g-rule-strong)',
                      borderBottom: '1px solid var(--g-rule)',
                      paddingTop: '12px',
                      color: 'var(--g-muted)',
                    }}
                  >
                    <span className="inline-flex items-center gap-2 font-editorial font-medium" style={{ color: 'var(--g-ink)' }}>
                      <span>{siteTitle} · {currentBriefing.edition_label || '每日情报简报'}</span>
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-sans font-semibold"
                        style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-accent)' }}
                      >
                        {currentBriefing.edition === 'morning' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
                        {currentBriefing.edition === 'morning' ? '07:00 早报' : '19:00 晚报'}
                      </span>
                    </span>
                    <span>{formatEditorialDate(currentBriefing.briefing_date)}</span>
                  </div>

                  <h1 className="font-editorial text-[30px] sm:text-[38px] leading-[1.2] tracking-[-0.025em] font-semibold pt-2">
                    {currentBriefing.title}
                  </h1>

                  {currentBriefing.lead && (
                    <p
                      className="text-[16px] leading-[1.78] max-w-[60ch]"
                      style={{ color: 'var(--g-muted)' }}
                    >
                      {currentBriefing.lead}
                    </p>
                  )}

                  <div
                    className="pt-2 flex flex-wrap items-center justify-between gap-3 text-[13px] tabular-nums"
                    style={{ color: 'var(--g-faint)' }}
                  >
                    <span>
                      {currentBriefing.window_label ? `收录时段 ${currentBriefing.window_label} · ` : ''}
                      涵盖 {currentBriefing.source_count} 个频道 · {currentBriefing.message_count} 条动态
                      {currentBriefing.model_used ? ` · ${currentBriefing.model_used}` : ''}
                      {isAdmin && currentBriefing.emailed_count ? ` · 已邮寄 ${currentBriefing.emailed_count} 人` : ''}
                    </span>
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setShareTarget({ kind: 'briefing', briefing: currentBriefing })}
                        className="inline-flex items-center gap-1.5 font-medium hover:underline"
                        style={{ color: 'var(--g-accent)' }}
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        生成分享卡片
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyContent(
                            `briefing-${currentBriefing.briefing_date}`,
                            `# ${currentBriefing.title}\n\n${currentBriefing.lead}\n\n${currentBriefing.content}`,
                            '已复制简报 Markdown',
                          )
                        }
                        className="inline-flex items-center gap-1.5 font-medium hover:underline"
                        style={{ color: 'var(--g-muted)' }}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        复制 Markdown
                      </button>
                    </div>
                  </div>
                </header>

                {/* Numbered Core Takeaways */}
                {currentBriefing.highlights && currentBriefing.highlights.length > 0 && (
                  <section
                    className="py-7 space-y-5"
                    style={{
                      borderTop: '1px solid var(--g-rule)',
                      borderBottom: '1px solid var(--g-rule)',
                    }}
                  >
                    <h2 className="font-editorial text-[18px] font-semibold tracking-[-0.01em]">
                      核心要闻
                    </h2>
                    <ol className="space-y-4">
                      {currentBriefing.highlights.map((h, i) => (
                        <li key={i} className="flex gap-4 text-[15.5px] leading-[1.74]">
                          <span
                            className="font-editorial text-[19px] font-semibold tabular-nums shrink-0 w-6 leading-snug"
                            style={{ color: 'var(--g-accent)' }}
                          >
                            {i + 1}.
                          </span>
                          <div className="min-w-0 flex-1">
                            {h.tag && (
                              <span
                                className="inline-block px-2 py-0.5 mr-2 rounded-full text-[11px] font-medium align-middle"
                                style={{ backgroundColor: 'var(--g-subtle)', color: 'var(--g-accent)' }}
                              >
                                {h.tag}
                              </span>
                            )}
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
                                style={{ color: 'var(--g-faint)' }}
                              >
                                {h.channel} →
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}

                {/* Full Structured Editorial Sections */}
                <section>
                  <BriefingMarkdown content={currentBriefing.content} comfortable={comfortable} />
                </section>
              </article>
            ) : null}
          </div>
        )}

        {/* ==================== VIEW 3: BOOKMARKS ==================== */}
        {tab === 'bookmarks' && (
          <div className="max-w-[740px] mx-auto space-y-6">
            <div className="flex items-baseline justify-between pb-3" style={{ borderBottom: '1px solid var(--g-rule)' }}>
              <h1 className="font-editorial text-[26px] font-semibold tracking-[-0.02em]">收藏夹</h1>
              <span className="text-[13px] tabular-nums" style={{ color: 'var(--g-faint)' }}>
                共 {bookmarks.length} 条本地收藏
              </span>
            </div>

            {bookmarks.length === 0 ? (
              <div
                className="rounded-2xl px-6 py-16 text-center space-y-2"
                style={{ backgroundColor: 'var(--g-paper)', border: '1px solid var(--g-rule)' }}
              >
                <p className="font-editorial text-[20px] font-medium">收藏夹还是空的</p>
                <p className="text-[14px]" style={{ color: 'var(--g-muted)' }}>
                  在信息流中点击「收藏」，值得反复回味的动态将保存在本机浏览器。
                </p>
              </div>
            ) : (
              <div>
                {bookmarks.map((item, idx) => renderTimelineEntry(item, idx === bookmarks.length - 1))}
              </div>
            )}
          </div>
        )}

        {/* ==================== VIEW 4: CHANNELS DIRECTORY ==================== */}
        {tab === 'channels' && (
          <div className="max-w-[780px] mx-auto space-y-6">
            <div className="flex items-baseline justify-between pb-3" style={{ borderBottom: '1px solid var(--g-rule)' }}>
              <h1 className="font-editorial text-[26px] font-semibold tracking-[-0.02em]">频道索引</h1>
              <span className="text-[13px] tabular-nums" style={{ color: 'var(--g-faint)' }}>
                {streamData?.channels?.length || 0} 个监听来源
              </span>
            </div>

            {!streamData?.channels?.length ? (
              <div
                className="rounded-2xl px-6 py-16 text-center space-y-2"
                style={{ backgroundColor: 'var(--g-paper)', border: '1px solid var(--g-rule)' }}
              >
                <p className="font-editorial text-[20px] font-medium">暂无已接入频道</p>
                <p className="text-[14px]" style={{ color: 'var(--g-muted)' }}>
                  前往管理后台创建转发规则后，源频道将自动汇集于此。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {streamData.channels.map((ch) => {
                  const seal = hashSeal(ch.name)
                  return (
                    <button
                      key={ch.name}
                      type="button"
                      onClick={() => {
                        setSelectedChannel(ch.name)
                        switchTab('stream')
                      }}
                      className="rounded-2xl p-5 flex items-center justify-between gap-4 text-left gallery-transition hover:translate-y-[-1px]"
                      style={{
                        backgroundColor: 'var(--g-paper)',
                        border: '1px solid var(--g-rule)',
                        boxShadow: 'var(--g-shadow)',
                      }}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span
                          className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-[15px] font-semibold"
                          style={{
                            backgroundColor: isDark ? seal.darkBg : seal.bg,
                            color: isDark ? seal.darkFg : seal.fg,
                            border: `1px solid ${isDark ? seal.darkBorder : seal.border}`,
                          }}
                        >
                          {getInitials(ch.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[15px] font-semibold truncate">{ch.name}</div>
                          <div className="text-[13px] mt-0.5" style={{ color: 'var(--g-muted)' }}>
                            {ch.sync_edit_enabled ? '已开启 24h 原消息编辑同步' : '实时转发频道'}
                          </div>
                        </div>
                      </div>
                      <span className="font-editorial text-[18px] font-semibold tabular-nums shrink-0" style={{ color: 'var(--g-muted)' }}>
                        {ch.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== MOBILE BOTTOM DOCK ==================== */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 backdrop-blur-md grid grid-cols-4"
        style={{
          backgroundColor: 'var(--g-glass)',
          borderTop: '1px solid var(--g-rule)',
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
              style={{ color: active ? 'var(--g-ink)' : 'var(--g-faint)' }}
            >
              <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.2 : 1.75} />
              <span>{label}</span>
            </button>
          )
        })}
      </nav>

      {/* ==================== COMMAND PALETTE SEARCH MODAL (⌘K / /) ==================== */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-20 sm:pt-28 px-4 bg-black/35 backdrop-blur-[2px]"
          onClick={() => setSearchOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="全局快速检索"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[560px] rounded-2xl overflow-hidden shadow-2xl"
            style={{
              backgroundColor: 'var(--g-paper)',
              border: '1px solid var(--g-rule)',
              color: 'var(--g-ink)',
            }}
          >
            <div
              className="px-4 h-14 flex items-center gap-3"
              style={{ borderBottom: '1px solid var(--g-rule)' }}
            >
              <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--g-faint)' }} />
              <input
                ref={cmdInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setSearchOpen(false)
                    switchTab('stream')
                  }
                }}
                placeholder="搜索信息流正文、频道名称或关键词..."
                className="flex-1 bg-transparent text-[15px] focus:outline-none"
                style={{ color: 'var(--g-ink)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-[12px]"
                  style={{ color: 'var(--g-faint)' }}
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-1 rounded-lg"
                style={{ color: 'var(--g-faint)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[380px] overflow-y-auto p-3 space-y-4">
              {/* Quick channel jump */}
              {streamData && streamData.channels.length > 0 && (
                <div className="space-y-1.5">
                  <div className="px-2 text-[12px] font-medium" style={{ color: 'var(--g-faint)' }}>
                    快速切换频道
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-1">
                    {streamData.channels
                      .filter(
                        (ch) => !query.trim() || ch.name.toLowerCase().includes(query.trim().toLowerCase()),
                      )
                      .slice(0, 8)
                      .map((ch) => (
                        <button
                          key={ch.name}
                          type="button"
                          onClick={() => {
                            setSelectedChannel(ch.name)
                            setSearchOpen(false)
                            switchTab('stream')
                          }}
                          className="px-3 py-1.5 rounded-full text-[13px] gallery-transition"
                          style={{
                            backgroundColor: 'var(--g-subtle)',
                            color: 'var(--g-ink)',
                          }}
                        >
                          {ch.name} · {ch.count}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Matching posts */}
              <div className="space-y-1">
                <div className="px-2 text-[12px] font-medium" style={{ color: 'var(--g-faint)' }}>
                  {query.trim() ? `匹配动态 (${items.length})` : '最近动态'}
                </div>
                {items.slice(0, 6).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false)
                      openDrawer(it)
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-xl gallery-transition"
                    style={{ backgroundColor: 'transparent' }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.backgroundColor = 'var(--g-subtle)'
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.backgroundColor = 'transparent'
                    }}
                  >
                    <div className="flex items-baseline justify-between gap-2 text-[13px]">
                      <span className="font-semibold truncate">{it.source_channel}</span>
                      <span className="tabular-nums shrink-0 text-[12px]" style={{ color: 'var(--g-faint)' }}>
                        {it.created_display}
                      </span>
                    </div>
                    <p className="text-[13.5px] line-clamp-1 mt-0.5" style={{ color: 'var(--g-muted)' }}>
                      {stripTelegramMarkdown(it.content, { dropLinkFooter: true }) || stripTelegramMarkdown(it.content)}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== IMMERSIVE READING & TELEGRAPH FULL-ARTICLE DRAWER ==================== */}
      {drawerItem && (
        <ArticleReaderDrawer
          item={drawerItem}
          saved={bookmarkSet.has(drawerItem.id)}
          comfortable={comfortable}
          onToggleComfortable={() => setComfortable((c) => !c)}
          onToggleBookmark={toggleBookmark}
          onShare={(it) => setShareTarget({ kind: 'post', item: it })}
          onCopy={copyContent}
          onClose={closeDrawer}
        />
      )}

      {/* ==================== EDITORIAL SHARE SHEET MODAL ==================== */}
      {shareTarget && (
        <ShareSheetModal
          target={shareTarget}
          siteTitle={siteTitle}
          initialTheme={theme}
          onClose={() => setShareTarget(null)}
          notify={notify}
        />
      )}

      {/* ==================== READER EMAIL LOGIN / VERIFICATION MODAL ==================== */}
      {authModalOpen && (
        <EmailAuthModal
          auth={auth}
          siteTitle={siteTitle}
          theme={theme}
          onAuthUpdated={onAuthUpdated}
          onLogout={onLogout}
          onOpenAdmin={onOpenAdmin}
          onClose={() => setAuthModalOpen(false)}
          notify={notify}
        />
      )}

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          gallery={lightbox.gallery}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
