import type {
  AIConfigData,
  AIProviderStatus,
  AdminUsersResponse,
  AuditLogItem,
  AuditSummary,
  AuthStatus,
  BriefingEdition,
  ChatItem,
  DailyBriefingItem,
  EmailSettingsData,
  MediaTypesConfig,
  MetaData,
  OpenAIOAuthStatus,
  OverviewData,
  PublicBriefingsResponse,
  PublicStreamResponse,
  PushConfigItem,
  RSSConfigData,
  ReplaceRuleItem,
  RuleDetail,
  RuleSummary,
  RuleSyncItem,
  SandboxResult,
  SiteSettings,
  StreamItem,
  SystemStatusData,
  TelegraphArticle,
} from './types'

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  })
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`
    try {
      const data = await res.json()
      if (data?.detail) msg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
      else if (data?.message) msg = data.message
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export const api = {
  // Auth & Email Verification
  getAuthStatus: () => request<AuthStatus>('/api/v1/auth/status'),
  login: (username: string, password: string) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (username: string, password: string, confirm_password: string) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, confirm_password }),
    }),
  sendEmailCode: (email: string, purpose: 'login' | 'register' | 'bind' | 'reset') =>
    request<{ success: boolean; message: string; cooldown: number }>('/api/v1/auth/email/send-code', {
      method: 'POST',
      body: JSON.stringify({ email, purpose }),
    }),
  verifyEmailLogin: (email: string, code: string) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/auth/email/verify-login', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),
  registerWithEmail: (payload: {
    email: string
    code: string
    username?: string
    password: string
    confirm_password: string
    briefing_morning?: boolean
    briefing_evening?: boolean
  }) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/auth/email/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMySubscriptions: (payload: {
    briefing_morning?: boolean
    briefing_evening?: boolean
    display_name?: string
  }) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/me/subscriptions', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  bindEmail: (email: string, code: string) =>
    request<{ success: boolean } & AuthStatus>('/api/v1/auth/email/bind', {
      method: 'POST',
      body: JSON.stringify({ email, code }),
    }),
  resetPasswordWithEmail: (payload: {
    email: string
    code: string
    new_password: string
    confirm_password: string
  }) =>
    request<{ success: boolean; message: string }>('/api/v1/auth/email/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => request<{ success: boolean }>('/api/v1/auth/logout', { method: 'POST' }),
  changePassword: (current_password: string, new_password: string, confirm_password: string) =>
    request<{ success: boolean; message: string }>('/api/v1/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password, new_password, confirm_password }),
    }),

  // Email Delivery Settings (Admin)
  getEmailSettings: () => request<EmailSettingsData>('/api/v1/email-settings'),
  updateEmailSettings: (payload: Record<string, unknown>) =>
    request<EmailSettingsData>('/api/v1/email-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testEmailSettings: (to_email: string) =>
    request<{ success: boolean; message: string }>('/api/v1/email-settings/test', {
      method: 'POST',
      body: JSON.stringify({ to_email }),
    }),

  // Cloud Bookmarks (Authenticated)
  listBookmarks: () => request<{ items: StreamItem[] }>('/api/v1/bookmarks'),
  saveBookmark: (item: StreamItem) =>
    request<{ success: boolean }>('/api/v1/bookmarks', {
      method: 'POST',
      body: JSON.stringify({ item_id: item.id, snapshot: item }),
    }),
  deleteBookmark: (itemId: string) =>
    request<{ success: boolean }>(`/api/v1/bookmarks/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    }),

  // Overview & Meta
  getOverview: () => request<OverviewData>('/api/v1/overview'),
  getMeta: () => request<MetaData>('/api/v1/meta'),

  // Chats
  listChats: () => request<ChatItem[]>('/api/v1/chats'),
  createChat: (telegram_chat_id: string, name?: string) =>
    request<ChatItem>('/api/v1/chats', {
      method: 'POST',
      body: JSON.stringify({ telegram_chat_id, name }),
    }),
  updateChat: (id: number, payload: { telegram_chat_id?: string; name?: string }) =>
    request<ChatItem>(`/api/v1/chats/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteChat: (id: number) =>
    request<{ success: boolean }>(`/api/v1/chats/${id}`, { method: 'DELETE' }),

  // Rules
  listRules: (params?: { q?: string; enabled?: boolean }) => {
    const sp = new URLSearchParams()
    if (params?.q) sp.set('q', params.q)
    if (params?.enabled !== undefined) sp.set('enabled', String(params.enabled))
    const qs = sp.toString()
    return request<RuleSummary[]>(`/api/v1/rules${qs ? `?${qs}` : ''}`)
  },
  batchRules: (rule_ids: number[], action: 'enable' | 'disable' | 'delete') =>
    request<{ success: boolean; affected: number }>('/api/v1/rules/batch', {
      method: 'POST',
      body: JSON.stringify({ rule_ids, action }),
    }),
  getRule: (id: number) => request<RuleDetail>(`/api/v1/rules/${id}`),
  createRule: (payload: Record<string, unknown>) =>
    request<RuleDetail>('/api/v1/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRule: (id: number, updates: Record<string, unknown>) =>
    request<RuleDetail>(`/api/v1/rules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  deleteRule: (id: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${id}`, { method: 'DELETE' }),
  duplicateRule: (id: number, source_chat_id: number, target_chat_id: number) =>
    request<RuleDetail>(`/api/v1/rules/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ source_chat_id, target_chat_id }),
    }),
  testRuleSandbox: (
    id: number,
    message_text: string,
    run_ai_moderation: boolean,
    save_to_audit: boolean,
  ) =>
    request<SandboxResult>(`/api/v1/rules/${id}/test`, {
      method: 'POST',
      body: JSON.stringify({ message_text, run_ai_moderation, save_to_audit }),
    }),

  // Keywords
  addKeywords: (ruleId: number, keywords: string[], is_regex: boolean, is_blacklist: boolean) =>
    request<{ added: number; skipped: number; rule: RuleDetail }>(`/api/v1/rules/${ruleId}/keywords`, {
      method: 'POST',
      body: JSON.stringify({ keywords, is_regex, is_blacklist }),
    }),
  deleteKeyword: (ruleId: number, kwId: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${ruleId}/keywords/${kwId}`, { method: 'DELETE' }),
  clearKeywords: (ruleId: number, is_blacklist?: boolean) => {
    const qs = is_blacklist === undefined ? '' : `?is_blacklist=${is_blacklist}`
    return request<{ deleted: number }>(`/api/v1/rules/${ruleId}/keywords${qs}`, { method: 'DELETE' })
  },

  // Replace Rules
  addReplace: (ruleId: number, pattern: string, content: string) =>
    request<ReplaceRuleItem>(`/api/v1/rules/${ruleId}/replaces`, {
      method: 'POST',
      body: JSON.stringify({ pattern, content }),
    }),
  deleteReplace: (ruleId: number, repId: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${ruleId}/replaces/${repId}`, { method: 'DELETE' }),

  // Media
  updateMediaTypes: (ruleId: number, payload: MediaTypesConfig) =>
    request<MediaTypesConfig>(`/api/v1/rules/${ruleId}/media-types`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  addMediaExtensions: (ruleId: number, extensions: string[]) =>
    request<{ added: number; rule: RuleDetail }>(`/api/v1/rules/${ruleId}/media-extensions`, {
      method: 'POST',
      body: JSON.stringify({ extensions }),
    }),
  deleteMediaExtension: (ruleId: number, extId: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${ruleId}/media-extensions/${extId}`, { method: 'DELETE' }),

  // Push Configs
  addPushConfig: (ruleId: number, payload: { push_channel: string; enable_push_channel: boolean; media_send_mode: string }) =>
    request<PushConfigItem>(`/api/v1/rules/${ruleId}/push-configs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePushConfig: (ruleId: number, pushId: number, payload: Partial<PushConfigItem>) =>
    request<PushConfigItem>(`/api/v1/rules/${ruleId}/push-configs/${pushId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deletePushConfig: (ruleId: number, pushId: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${ruleId}/push-configs/${pushId}`, { method: 'DELETE' }),

  // Syncs
  addRuleSync: (ruleId: number, sync_rule_id: number) =>
    request<RuleSyncItem>(`/api/v1/rules/${ruleId}/syncs`, {
      method: 'POST',
      body: JSON.stringify({ sync_rule_id }),
    }),
  deleteRuleSync: (ruleId: number, syncId: number) =>
    request<{ success: boolean }>(`/api/v1/rules/${ruleId}/syncs/${syncId}`, { method: 'DELETE' }),

  // RSS
  updateRSSConfig: (ruleId: number, payload: Partial<RSSConfigData>) =>
    request<RSSConfigData>(`/api/v1/rules/${ruleId}/rss-config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Audit Logs & AI Review Queue
  listAuditLogs: (params?: { status_filter?: string; rule_id?: number; q?: string; page?: number; page_size?: number }) => {
    const sp = new URLSearchParams()
    if (params?.status_filter) sp.set('status_filter', params.status_filter)
    if (params?.rule_id !== undefined) sp.set('rule_id', String(params.rule_id))
    if (params?.q) sp.set('q', params.q)
    if (params?.page) sp.set('page', String(params.page))
    if (params?.page_size) sp.set('page_size', String(params.page_size))
    const qs = sp.toString()
    return request<{ items: AuditLogItem[]; total: number; page: number; page_size: number; summary: AuditSummary }>(
      `/api/v1/logs${qs ? `?${qs}` : ''}`,
    )
  },
  decideAuditLog: (logId: number, action: 'approve' | 'reject') =>
    request<AuditLogItem>(`/api/v1/logs/${logId}/decision`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  clearAuditLogs: (status_filter?: string) => {
    const qs = status_filter && status_filter !== 'all' ? `?status_filter=${status_filter}` : ''
    return request<{ deleted: number }>(`/api/v1/logs${qs}`, { method: 'DELETE' })
  },

  // AI Config, Providers & OpenAI OAuth
  getAIConfig: () => request<AIConfigData>('/api/v1/ai-config'),
  updateDefaultModel: (default_model: string) =>
    request<{ success: boolean; default_model: string }>('/api/v1/ai-config/default-model', {
      method: 'PUT',
      body: JSON.stringify({ default_model }),
    }),
  updateAIProvider: (
    providerId: string,
    payload: {
      api_key?: string
      clear_api_key?: boolean
      base_url?: string
      auth_mode?: string
      enabled?: boolean
      extra_headers?: Record<string, string>
      name?: string
      description?: string
    },
  ) =>
    request<{ success: boolean; provider: AIProviderStatus }>(`/api/v1/ai-config/providers/${providerId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  createCustomProvider: (payload: {
    id: string
    name: string
    base_url: string
    api_key?: string
    protocol?: string
    description?: string
    models?: string[]
  }) =>
    request<{ success: boolean; provider: AIProviderStatus; models_by_provider: Record<string, string[]> }>(
      '/api/v1/ai-config/providers',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  deleteCustomProvider: (providerId: string) =>
    request<{ success: boolean }>(`/api/v1/ai-config/providers/${providerId}`, { method: 'DELETE' }),
  testAIProvider: (providerId: string, model?: string) =>
    request<{ ok: boolean; latency_ms: number; status_code?: number; message: string }>(
      `/api/v1/ai-config/providers/${providerId}/test`,
      {
        method: 'POST',
        body: JSON.stringify({ model }),
      },
    ),
  fetchAIProviderModels: (providerId: string, sync_to_catalog = false) =>
    request<{ success: boolean; models: string[]; synced: boolean }>(
      `/api/v1/ai-config/providers/${providerId}/fetch-models`,
      {
        method: 'POST',
        body: JSON.stringify({ sync_to_catalog }),
      },
    ),
  getOpenAIOAuthStatus: () => request<OpenAIOAuthStatus>('/api/v1/ai-config/openai-oauth/status'),
  startOpenAIPKCE: (payload?: { client_id?: string; redirect_uri?: string }) =>
    request<{ authorize_url: string; state: string; redirect_uri: string; expires_in: number }>(
      '/api/v1/ai-config/openai-oauth/pkce/start',
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      },
    ),
  exchangeOpenAIPKCE: (callback_input: string, state?: string) =>
    request<{ success: boolean; oauth: OpenAIOAuthStatus }>('/api/v1/ai-config/openai-oauth/pkce/exchange', {
      method: 'POST',
      body: JSON.stringify({ callback_input, state }),
    }),
  startOpenAIDeviceAuth: (client_id?: string) =>
    request<{
      device_auth_id: string
      user_code: string
      verification_url: string
      interval: number
      expires_in: number
      client_id: string
    }>('/api/v1/ai-config/openai-oauth/device/start', {
      method: 'POST',
      body: JSON.stringify({ client_id }),
    }),
  pollOpenAIDeviceAuth: (device_auth_id: string, user_code: string, client_id?: string) =>
    request<{ status: 'pending' | 'connected'; message?: string; oauth?: OpenAIOAuthStatus }>(
      '/api/v1/ai-config/openai-oauth/device/poll',
      {
        method: 'POST',
        body: JSON.stringify({ device_auth_id, user_code, client_id }),
      },
    ),
  importOpenAIOAuth: (payload: {
    raw_json?: string
    access_token?: string
    refresh_token?: string
    account_id?: string
  }) =>
    request<{ success: boolean; oauth: OpenAIOAuthStatus }>('/api/v1/ai-config/openai-oauth/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  refreshOpenAIOAuth: () =>
    request<{ success: boolean; oauth: OpenAIOAuthStatus }>('/api/v1/ai-config/openai-oauth/refresh', {
      method: 'POST',
    }),
  logoutOpenAIOAuth: () =>
    request<{ success: boolean; oauth: OpenAIOAuthStatus }>('/api/v1/ai-config/openai-oauth/logout', {
      method: 'POST',
    }),
  updateAIModels: (models_by_provider: Record<string, string[]>) =>
    request<{ success: boolean; models_by_provider: Record<string, string[]> }>('/api/v1/ai-config/models', {
      method: 'PUT',
      body: JSON.stringify({ models_by_provider }),
    }),
  getSystemStatus: () => request<SystemStatusData>('/api/v1/system/status'),
  getSystemLogs: (params?: { lines?: number; level?: string; q?: string }) => {
    const sp = new URLSearchParams()
    if (params?.lines) sp.set('lines', String(params.lines))
    if (params?.level) sp.set('level', params.level)
    if (params?.q) sp.set('q', params.q)
    const qs = sp.toString()
    return request<{ exists: boolean; lines: string[]; total_lines?: number; path: string }>(
      `/api/v1/system/logs${qs ? `?${qs}` : ''}`,
    )
  },

  // Export / Import
  exportBackup: () => request<Record<string, unknown>>('/api/v1/export'),
  importBackup: (payload: Record<string, unknown>) =>
    request<{ success: boolean; chats_created: number; rules_created: number; rules_skipped: number }>('/api/v1/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Public Reader Stream, Daily Briefings & Site Settings
  getSiteSettings: () => request<SiteSettings>('/api/v1/site-settings'),
  updateSiteSettings: (payload: Partial<SiteSettings>) =>
    request<SiteSettings>('/api/v1/site-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getPublicStream: (params?: { q?: string; channel?: string; scope?: string; page?: number; page_size?: number }) => {
    const sp = new URLSearchParams()
    if (params?.q) sp.set('q', params.q)
    if (params?.channel) sp.set('channel', params.channel)
    if (params?.scope) sp.set('scope', params.scope)
    if (params?.page) sp.set('page', String(params.page))
    if (params?.page_size) sp.set('page_size', String(params.page_size))
    const qs = sp.toString()
    return request<PublicStreamResponse>(`/api/v1/public/stream${qs ? `?${qs}` : ''}`)
  },
  getPublicStreamItem: (itemId: string) =>
    request<{ site: SiteSettings; item: StreamItem }>(`/api/v1/public/stream/${encodeURIComponent(itemId)}`),
  getTelegraphArticle: (url: string, refresh = false) =>
    request<{ article: TelegraphArticle }>(
      `/api/v1/public/telegraph?url=${encodeURIComponent(url)}${refresh ? '&refresh=true' : ''}`,
    ),
  getPublicBriefings: (date?: string, edition?: BriefingEdition) => {
    const sp = new URLSearchParams()
    if (date) sp.set('date', date)
    if (edition) sp.set('edition', edition)
    const qs = sp.toString()
    return request<PublicBriefingsResponse>(`/api/v1/public/briefings${qs ? `?${qs}` : ''}`)
  },
  getDefaultBriefingPrompts: () =>
    request<{ morning: string; evening: string }>('/api/v1/briefings/default-prompts'),
  generateDailyBriefing: (payload?: {
    date?: string
    edition?: BriefingEdition
    model?: string
    channel?: string
    send_email?: boolean
  }) =>
    request<{ success: boolean; briefing: DailyBriefingItem }>('/api/v1/briefings/generate', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  sendBriefingEmail: (briefingId: number, test_email?: string) =>
    request<{
      success: boolean
      delivery: {
        skipped: boolean
        total_recipients: number
        sent_count: number
        failed_count: number
        error_summary?: string
      }
    }>(`/api/v1/briefings/${briefingId}/send-email`, {
      method: 'POST',
      body: JSON.stringify(test_email ? { test_email } : {}),
    }),
  deleteBriefing: (id: number) =>
    request<{ success: boolean }>(`/api/v1/briefings/${id}`, { method: 'DELETE' }),

  // Admin User Dashboard
  listAdminUsers: (params?: {
    q?: string
    role?: string
    verified?: string
    subscribed?: string
    page?: number
    page_size?: number
  }) => {
    const sp = new URLSearchParams()
    if (params?.q) sp.set('q', params.q)
    if (params?.role && params.role !== 'all') sp.set('role', params.role)
    if (params?.verified && params.verified !== 'all') sp.set('verified', params.verified)
    if (params?.subscribed && params.subscribed !== 'all') sp.set('subscribed', params.subscribed)
    if (params?.page) sp.set('page', String(params.page))
    if (params?.page_size) sp.set('page_size', String(params.page_size))
    const qs = sp.toString()
    return request<AdminUsersResponse>(`/api/v1/admin/users${qs ? `?${qs}` : ''}`)
  },
  updateAdminUser: (
    userId: number,
    payload: {
      role?: 'admin' | 'reader'
      is_disabled?: boolean
      briefing_morning?: boolean
      briefing_evening?: boolean
      display_name?: string
    },
  ) =>
    request<{ success: boolean; id: number }>(`/api/v1/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteAdminUser: (userId: number) =>
    request<{ success: boolean }>(`/api/v1/admin/users/${userId}`, { method: 'DELETE' }),
}
