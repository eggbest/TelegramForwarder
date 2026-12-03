export interface AuthStatus {
  initialized: boolean
  authenticated: boolean
  username: string | null
  email?: string | null
  email_verified?: boolean
  role?: 'admin' | 'reader' | null
  display_name?: string | null
  briefing_morning?: boolean
  briefing_evening?: boolean
  email_enabled?: boolean
  allow_email_registration?: boolean
  version: string
}

export interface EmailSettingsData {
  enabled: boolean
  configured: boolean
  provider: 'smtp' | 'resend'
  allow_email_registration: boolean
  smtp_host: string
  smtp_port: number
  smtp_user: string
  has_smtp_pass: boolean
  smtp_use_ssl: boolean
  smtp_use_tls: boolean
  has_resend_api_key: boolean
  from_email: string
  from_name: string
}

export interface ChatItem {
  id: number
  telegram_chat_id: string
  name: string
  source_rule_count?: number
  target_rule_count?: number
}

export interface KeywordItem {
  id: number
  keyword: string
  is_regex: boolean
  is_blacklist: boolean
}

export interface ReplaceRuleItem {
  id: number
  pattern: string
  content: string
}

export interface MediaTypesConfig {
  photo: boolean
  document: boolean
  video: boolean
  audio: boolean
  voice: boolean
}

export interface MediaExtensionItem {
  id: number
  extension: string
}

export interface PushConfigItem {
  id: number
  enable_push_channel: boolean
  push_channel: string
  media_send_mode: 'Single' | 'Multiple' | string
}

export interface RuleSyncItem {
  id: number
  sync_rule_id: number
}

export interface RSSConfigData {
  enable_rss: boolean
  rule_title: string
  rule_description: string
  language: string
  max_items: number
  is_auto_title: boolean
  is_auto_content: boolean
  is_ai_extract: boolean
  ai_extract_prompt: string
  is_auto_markdown_to_html: boolean
  enable_custom_title_pattern: boolean
  enable_custom_content_pattern: boolean
}

export interface RuleSummary {
  id: number
  enable_rule: boolean
  source_chat_id: number
  target_chat_id: number
  source_chat: ChatItem | null
  target_chat: ChatItem | null
  forward_mode: string
  handle_mode: string
  use_bot: boolean
  message_mode: string
  is_replace: boolean
  is_ai: boolean
  ai_model: string | null
  is_summary: boolean
  enable_ai_filter: boolean
  ai_filter_mode: string
  enable_dedup: boolean
  dedup_window_minutes: number
  enable_push: boolean
  enable_delay: boolean
  delay_seconds: number
  only_rss: boolean
  enable_sync: boolean
  sync_edit: boolean
  sync_edit_window_hours: number
  enable_media_type_filter: boolean
  enable_media_size_filter: boolean
  enable_extension_filter: boolean
  rss_enabled: boolean
  counts: {
    keywords: number
    blacklist_keywords: number
    whitelist_keywords: number
    replace_rules: number
    push_configs: number
    rule_syncs: number
    media_extensions: number
  }
}

export interface RuleDetail extends RuleSummary {
  is_preview: string
  is_original_link: boolean
  is_ufb: boolean
  ufb_domain: string
  ufb_item: string
  is_delete_original: boolean
  is_original_sender: boolean
  userinfo_template: string
  time_template: string
  original_link_template: string
  is_original_time: boolean
  add_mode: string
  is_filter_user_info: boolean
  enable_comment_button: boolean
  max_media_size: number
  is_send_over_media_size_message: boolean
  extension_filter_mode: string
  enable_reverse_blacklist: boolean
  enable_reverse_whitelist: boolean
  media_allow_text: boolean
  enable_only_push: boolean
  ai_prompt: string
  enable_ai_upload_image: boolean
  summary_time: string
  summary_prompt: string
  is_keyword_after_ai: boolean
  is_top_summary: boolean
  // AI Moderation & Dedup
  ai_filter_model: string
  ai_filter_categories: string[]
  ai_filter_prompt: string
  ai_filter_threshold: number
  ai_filter_on_error: string
  keywords: KeywordItem[]
  replace_rules: ReplaceRuleItem[]
  media_types: MediaTypesConfig
  media_extensions: MediaExtensionItem[]
  push_configs: PushConfigItem[]
  rule_syncs: RuleSyncItem[]
  rss_config: RSSConfigData
}

export interface AuditSummary {
  total: number
  forwarded: number
  tagged_ai: number
  blocked_ai: number
  blocked_keyword: number
  blocked_media: number
  blocked_dedup: number
  pending_review: number
  approved: number
  rejected: number
  error: number
}

export interface AuditLogItem {
  id: number
  rule_id: number | null
  source_chat_name: string
  target_chat_name: string
  created_at: string
  status: string
  filter_stage: string
  original_text: string
  processed_text: string
  ai_score: number | null
  ai_category: string
  ai_reason: string
  error_message: string
}

export interface SessionFileStatus {
  exists: boolean
  size_bytes: number
  updated_at: string | null
}

export interface AIProviderStatus {
  id: string
  name: string
  group: string
  protocol: string
  supports_oauth: boolean
  allow_empty_key: boolean
  env_key: string
  env_base: string
  default_base_url: string
  base_url: string
  docs_url: string
  description: string
  auth_mode: 'api_key' | 'oauth' | string
  enabled: boolean
  configured: boolean
  custom_base: boolean
  source: 'web' | 'env' | 'oauth' | 'local' | 'none' | string
  has_api_key: boolean
  api_key_masked: string
  extra_headers: Record<string, string>
  is_custom: boolean
  default_models: string[]
}

export interface OpenAIOAuthStatus {
  connected: boolean
  email: string
  account_id: string
  plan_type: string
  has_refresh_token: boolean
  expires_at: number
  is_expired: boolean
  login_method: string
  token_masked: string
  updated_at: number
}

export interface OverviewData {
  version: string
  stats: {
    total_rules: number
    enabled_rules: number
    disabled_rules: number
    total_chats: number
    total_keywords: number
    total_replaces: number
    ai_rules: number
    ai_filter_rules: number
    dedup_rules: number
    push_rules: number
    rss_rules: number
    db_size_bytes: number
  }
  audit: AuditSummary
  sessions: {
    user_session: SessionFileStatus
    bot_session: SessionFileStatus
  }
  ai_providers: AIProviderStatus[]
  recent_rules: RuleSummary[]
}

export interface EnumOption {
  value: string
  label: string
  desc?: string
}

export interface ModerationPreset {
  id: string
  name: string
  categories: string[]
  threshold: number
  prompt: string
}

export interface TextPreset {
  id: string
  name: string
  prompt: string
}

export interface MetaData {
  version: string
  enums: {
    forward_modes: EnumOption[]
    preview_modes: EnumOption[]
    message_modes: EnumOption[]
    add_modes: EnumOption[]
    handle_modes: EnumOption[]
    ai_filter_modes: EnumOption[]
    ai_filter_categories: EnumOption[]
  }
  ai_models: string[]
  ai_models_by_provider: Record<string, string[]>
  prompt_presets: {
    moderation: ModerationPreset[]
    rewrite: TextPreset[]
    summary: TextPreset[]
  }
  summary_times: string[]
  delay_times: number[]
  max_media_sizes: number[]
  common_media_extensions: string[]
}

export interface SandboxStep {
  stage: string
  passed: boolean
  detail: string
  matches: string[]
}

export interface SandboxResult {
  rule_id: number
  will_forward: boolean
  final_status: string
  original_text: string
  output_text: string
  ai_result: {
    allow: boolean
    score: number
    category: string
    reason: string
    model: string
    triggered: boolean
    simulated?: boolean
    fallback_notice?: string
  } | null
  steps: SandboxStep[]
}

export interface AIConfigData {
  default_model: string
  default_ai_prompt: string
  default_summary_prompt: string
  providers: AIProviderStatus[]
  openai_oauth: OpenAIOAuthStatus
  models_by_provider: Record<string, string[]>
  prompt_presets: MetaData['prompt_presets']
}

export interface SystemStatusData {
  version: string
  timezone: string
  web_enabled: boolean
  rss_enabled: boolean
  ufb_enabled: boolean
  sessions: {
    user_session: SessionFileStatus
    bot_session: SessionFileStatus
  }
  providers: AIProviderStatus[]
  db_size_bytes: number
  log_size_bytes: number
}


export interface SiteSettings {
  title: string
  subtitle: string
  public_feed: boolean
  briefing_auto_enabled?: boolean
  briefing_morning_enabled?: boolean
  briefing_morning_time?: string
  briefing_evening_enabled?: boolean
  briefing_evening_time?: string
  briefing_email_auto_send?: boolean
  briefing_schedule_time?: string
  briefing_model?: string
  briefing_morning_prompt?: string
  briefing_evening_prompt?: string
  briefing_morning_last_run_date?: string
  briefing_morning_last_run_at?: string
  briefing_morning_last_status?: string
  briefing_morning_next_run?: string
  briefing_evening_last_run_date?: string
  briefing_evening_last_run_at?: string
  briefing_evening_last_status?: string
  briefing_evening_next_run?: string
  briefing_last_run_date?: string
  briefing_last_run_at?: string
  briefing_last_status?: string
  briefing_next_run?: string
  timezone?: string
}

export interface StreamItem {
  id: string
  mapping_id: number | null
  rule_id: number | null
  source_channel: string
  target_channel: string
  content: string
  original_text: string
  created_at: string
  created_date: string
  created_display: string
  created_time: string
  edited: boolean
  edit_count: number
  last_edited_at: string | null
  source_link: string
  is_media: boolean
  media_urls?: string[]
  ai_category: string
  ai_score: number | null
  status: string
}

export interface StreamChannelInfo {
  name: string
  count: number
  sync_edit_enabled: boolean
}

export interface PublicStreamResponse {
  site: SiteSettings
  items: StreamItem[]
  total: number
  page: number
  page_size: number
  has_more: boolean
  channels: StreamChannelInfo[]
  stats: {
    today_count: number
    total_count: number
    edited_count: number
    channel_count: number
  }
}

export interface BriefingHighlight {
  tag?: string
  topic: string
  summary: string
  channel: string
}

export type BriefingEdition = 'morning' | 'evening'

export interface DailyBriefingItem {
  id: number
  briefing_date: string
  edition?: BriefingEdition
  edition_label?: string
  edition_short?: string
  edition_subtitle?: string
  window_start?: string
  window_end?: string
  window_label?: string
  title: string
  lead: string
  content: string
  highlights: BriefingHighlight[]
  source_count: number
  message_count: number
  model_used: string
  rule_id: number | null
  emailed_at?: string | null
  emailed_count?: number
  created_at: string
  is_auto_preview: boolean
}

export interface PublicBriefingsResponse {
  site: SiteSettings
  today: string
  selected_date: string
  selected_edition: BriefingEdition
  editions_available: {
    morning: boolean
    evening: boolean
  }
  dates: string[]
  current: DailyBriefingItem
  briefings: DailyBriefingItem[]
}

export interface AdminUserItem {
  id: number
  username: string
  display_name: string
  email: string
  email_verified: boolean
  role: 'admin' | 'reader'
  is_disabled: boolean
  briefing_morning: boolean
  briefing_evening: boolean
  bookmark_count: number
  created_at: string | null
  last_login_at: string | null
  is_self: boolean
}

export interface AdminUsersSummary {
  total_users: number
  admin_count: number
  reader_count: number
  verified_email_count: number
  disabled_count: number
  morning_subscribers: number
  evening_subscribers: number
  active_subscribers: number
  email_configured: boolean
  sent_30d: number
  failed_30d: number
  batches_30d: number
}

export interface BriefingDeliveryLogItem {
  id: number
  briefing_id: number | null
  briefing_date: string
  edition: BriefingEdition | string
  edition_label: string
  trigger_type: 'auto' | 'manual' | 'test' | string
  total_recipients: number
  sent_count: number
  failed_count: number
  error_summary: string
  created_at: string
}

export interface AdminLatestBriefingItem {
  id: number
  briefing_date: string
  edition: BriefingEdition
  edition_label: string
  title: string
  emailed_at: string | null
  emailed_count: number
}

export interface AdminUsersResponse {
  summary: AdminUsersSummary
  items: AdminUserItem[]
  total: number
  page: number
  page_size: number
  delivery_logs: BriefingDeliveryLogItem[]
  latest_briefings: AdminLatestBriefingItem[]
}

export type TelegraphNode =
  | string
  | {
      tag: string
      attrs?: Record<string, string>
      children?: TelegraphNode[]
    }

export interface TelegraphArticle {
  url: string
  path: string
  host: string
  title: string
  author_name: string
  author_url: string
  views: number
  word_count: number
  reading_minutes: number
  content: TelegraphNode[]
  plain_text: string
  cached: boolean
}
