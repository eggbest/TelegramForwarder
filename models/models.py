from sqlalchemy import create_engine, Column, Integer, String, Boolean, ForeignKey, Enum, UniqueConstraint, inspect, text, event
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import relationship, sessionmaker
from enums.enums import ForwardMode, PreviewMode, MessageMode, AddMode, HandleMode
import logging
import os
import threading
from dotenv import load_dotenv

load_dotenv()
Base = declarative_base()

_DB_LOCK = threading.Lock()
_ENGINE = None
_SESSION_FACTORY = None


def get_engine():
    """获取进程级单例 SQLAlchemy Engine，并启用 SQLite WAL 与忙等待超时，防止并发锁库与句柄泄漏"""
    global _ENGINE
    if _ENGINE is not None:
        return _ENGINE
    with _DB_LOCK:
        if _ENGINE is None:
            os.makedirs('./db', exist_ok=True)
            eng = create_engine(
                'sqlite:///./db/forward.db',
                connect_args={'timeout': 30, 'check_same_thread': False},
                pool_pre_ping=True,
            )

            @event.listens_for(eng, 'connect')
            def _configure_sqlite(dbapi_connection, _connection_record):
                try:
                    cursor = dbapi_connection.cursor()
                    cursor.execute('PRAGMA journal_mode=WAL')
                    cursor.execute('PRAGMA synchronous=NORMAL')
                    cursor.execute('PRAGMA busy_timeout=30000')
                    cursor.close()
                except Exception:
                    pass

            _ENGINE = eng
    return _ENGINE

class Chat(Base):
    __tablename__ = 'chats'

    id = Column(Integer, primary_key=True)
    telegram_chat_id = Column(String, unique=True, nullable=False)
    name = Column(String, nullable=True)
    current_add_id = Column(String, nullable=True)

    # 关系
    source_rules = relationship('ForwardRule', foreign_keys='ForwardRule.source_chat_id', back_populates='source_chat')
    target_rules = relationship('ForwardRule', foreign_keys='ForwardRule.target_chat_id', back_populates='target_chat')

class ForwardRule(Base):
    __tablename__ = 'forward_rules'

    id = Column(Integer, primary_key=True)
    source_chat_id = Column(Integer, ForeignKey('chats.id'), nullable=False)
    target_chat_id = Column(Integer, ForeignKey('chats.id'), nullable=False)
    forward_mode = Column(Enum(ForwardMode), nullable=False, default=ForwardMode.BLACKLIST)
    use_bot = Column(Boolean, default=True)
    message_mode = Column(Enum(MessageMode), nullable=False, default=MessageMode.MARKDOWN)
    is_replace = Column(Boolean, default=False)
    is_preview = Column(Enum(PreviewMode), nullable=False, default=PreviewMode.FOLLOW)  # 三个值，开，关，按照原消息
    is_original_link = Column(Boolean, default=False)   # 是否附带原消息链接
    is_ufb = Column(Boolean, default=False)
    ufb_domain = Column(String, nullable=True)
    ufb_item = Column(String, nullable=True,default='main')
    is_delete_original = Column(Boolean, default=False)  # 是否删除原始消息
    is_original_sender = Column(Boolean, default=False)  # 是否附带原始消息发送人名称
    userinfo_template = Column(String, default='**{name}**', nullable=True)  # 用户信息模板
    time_template = Column(String, default='{time}', nullable=True)  # 时间模板
    original_link_template = Column(String, default='原始连接：{original_link}', nullable=True)  # 原始链接模板
    is_original_time = Column(Boolean, default=False)  # 是否附带原始消息发送时间
    add_mode = Column(Enum(AddMode), nullable=False, default=AddMode.BLACKLIST) # 添加模式,默认黑名单
    enable_rule = Column(Boolean, default=True)  # 是否启用规则
    is_filter_user_info = Column(Boolean, default=False)  # 是否过滤用户信息
    handle_mode = Column(Enum(HandleMode), nullable=False, default=HandleMode.FORWARD) # 处理模式,编辑模式和转发模式，默认转发
    enable_comment_button = Column(Boolean, default=False)  # 是否添加对应消息的评论区直达按钮
    enable_media_type_filter = Column(Boolean, default=False)  # 是否启用媒体类型过滤
    enable_media_size_filter = Column(Boolean, default=False)  # 是否启用媒体大小过滤
    max_media_size = Column(Integer, default=os.getenv('DEFAULT_MAX_MEDIA_SIZE', 10))  # 媒体大小限制，单位MB
    is_send_over_media_size_message = Column(Boolean, default=True)  # 超过限制的媒体是否发送提示消息
    enable_extension_filter = Column(Boolean, default=False)  # 是否启用媒体扩展名过滤
    extension_filter_mode = Column(Enum(AddMode), nullable=False, default=AddMode.BLACKLIST)  # 媒体扩展名过滤模式，默认黑名单
    enable_reverse_blacklist = Column(Boolean, default=False)  # 是否反转黑名单
    enable_reverse_whitelist = Column(Boolean, default=False)  # 是否反转白名单
    media_allow_text = Column(Boolean, default=False)  # 是否放行文本
    # 推送相关字段
    enable_push = Column(Boolean, default=False)  # 是否启用推送
    enable_only_push = Column(Boolean, default=False)  # 是否只转发到推送配置

    # AI相关字段
    is_ai = Column(Boolean, default=False)  # 是否启用AI处理
    ai_model = Column(String, nullable=True)  # 使用的AI模型
    ai_prompt = Column(String, nullable=True)  # AI处理的prompt
    enable_ai_upload_image = Column(Boolean, default=False)  # 是否启用AI图片上传功能
    is_summary = Column(Boolean, default=False)  # 是否启用AI总结
    summary_time = Column(String(5), default=os.getenv('DEFAULT_SUMMARY_TIME', '07:00'))
    summary_prompt = Column(String, nullable=True)  # AI总结的prompt
    is_keyword_after_ai = Column(Boolean, default=False) # AI处理后是否再次执行关键字过滤
    is_top_summary = Column(Boolean, default=True) # 是否顶置总结消息
    # AI内容审查与智能过滤字段
    enable_ai_filter = Column(Boolean, default=False)  # 是否启用AI内容审查/过滤
    ai_filter_model = Column(String, nullable=True)  # AI审查专用模型（留空复用ai_model或默认模型）
    ai_filter_mode = Column(String(20), default='block')  # block(拦截) / tag(打标放行) / review(待人工审核)
    ai_filter_categories = Column(String, default='ads,spam,nsfw,scam')  # 启用的审查维度
    ai_filter_prompt = Column(String, nullable=True)  # 自定义AI审查规则提示词
    ai_filter_threshold = Column(Integer, default=70)  # 风险拦截阈值 0-100
    ai_filter_on_error = Column(String(20), default='allow')  # AI调用失败时策略 allow / block
    # 智能去重字段
    enable_dedup = Column(Boolean, default=False)  # 是否启用消息去重
    dedup_window_minutes = Column(Integer, default=60)  # 去重时间窗口（分钟）
    enable_delay = Column(Boolean, default=False)  # 是否启用延迟处理
    delay_seconds = Column(Integer, default=5)  # 延迟处理秒数
    # RSS相关字段
    only_rss = Column(Boolean, default=False)  # 是否只转发RSS
    # 同步功能相关
    enable_sync = Column(Boolean, default=False)  # 是否启用规则同步功能
    # 原消息编辑同步（按规则/频道可单独开启）
    sync_edit = Column(Boolean, default=False)  # 是否同步原消息编辑到已转发消息
    sync_edit_window_hours = Column(Integer, default=24)  # 允许同步编辑的时间窗口（小时，默认24h）

    # 添加唯一约束
    __table_args__ = (
        UniqueConstraint('source_chat_id', 'target_chat_id', name='unique_source_target'),
    )

    # 关系
    source_chat = relationship('Chat', foreign_keys=[source_chat_id], back_populates='source_rules')
    target_chat = relationship('Chat', foreign_keys=[target_chat_id], back_populates='target_rules')
    keywords = relationship('Keyword', back_populates='rule')
    replace_rules = relationship('ReplaceRule', back_populates='rule', cascade="all, delete-orphan")
    media_types = relationship('MediaTypes', uselist=False, back_populates='rule', cascade="all, delete-orphan")
    media_extensions = relationship('MediaExtensions', back_populates='rule', cascade="all, delete-orphan")
    rss_config = relationship('RSSConfig', uselist=False, back_populates='rule', cascade="all, delete-orphan")
    rule_syncs = relationship('RuleSync', back_populates='rule', cascade="all, delete-orphan")
    push_config = relationship('PushConfig', uselist=False, back_populates='rule', cascade="all, delete-orphan")

class Keyword(Base):
    __tablename__ = 'keywords'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False)
    keyword = Column(String, nullable=True)
    is_regex = Column(Boolean, default=False)
    is_blacklist = Column(Boolean, default=True)

    # 关系
    rule = relationship('ForwardRule', back_populates='keywords')

    # 添加唯一约束
    __table_args__ = (
        UniqueConstraint('rule_id', 'keyword','is_regex','is_blacklist', name='unique_rule_keyword_is_regex_is_blacklist'),
    )

class ReplaceRule(Base):
    __tablename__ = 'replace_rules'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False)
    pattern = Column(String, nullable=False)  # 替换模式
    content = Column(String, nullable=True)   # 替换内容

    # 关系
    rule = relationship('ForwardRule', back_populates='replace_rules')

    # 添加唯一约束
    __table_args__ = (
        UniqueConstraint('rule_id', 'pattern', 'content', name='unique_rule_pattern_content'),
    )

class MediaTypes(Base):
    __tablename__ = 'media_types'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False, unique=True)
    photo = Column(Boolean, default=False)
    document = Column(Boolean, default=False)
    video = Column(Boolean, default=False)
    audio = Column(Boolean, default=False)
    voice = Column(Boolean, default=False)

    # 关系
    rule = relationship('ForwardRule', back_populates='media_types')


class MediaExtensions(Base):
    __tablename__ = 'media_extensions'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False)
    extension = Column(String, nullable=False)  # 存储不带点的扩展名，如 "jpg", "pdf"

    # 关系
    rule = relationship('ForwardRule', back_populates='media_extensions')

    # 添加唯一约束
    __table_args__ = (
        UniqueConstraint('rule_id', 'extension', name='unique_rule_extension'),
    )

class RuleSync(Base):
    __tablename__ = 'rule_syncs'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False)
    sync_rule_id = Column(Integer, nullable=False)

    # 关系
    rule = relationship('ForwardRule', back_populates='rule_syncs')

class PushConfig(Base):
    __tablename__ = 'push_configs'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False)
    enable_push_channel = Column(Boolean, default=False)
    push_channel = Column(String, nullable=False)
    #媒体发送方式，一次一张Single还是多张Multiple
    media_send_mode = Column(String, nullable=False, default='Single')

    # 关系
    rule = relationship('ForwardRule', back_populates='push_config')

class RSSConfig(Base):
    __tablename__ = 'rss_configs'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id'), nullable=False, unique=True)
    enable_rss = Column(Boolean, default=False)  # 是否启用RSS
    rule_title = Column(String, nullable=True)  # RSS feed 标题
    rule_description = Column(String, nullable=True)  # RSS feed 描述
    language = Column(String, default='zh-CN')  # RSS feed 语言
    max_items = Column(Integer, default=50)  # RSS feed 最大条目数
    # 是否启用自动提取标题和内容
    is_auto_title = Column(Boolean, default=False)
    is_auto_content = Column(Boolean, default=False)
    # 是否启用ai提取标题和内容
    is_ai_extract = Column(Boolean, default=False)
    # ai提取标题和内容的prompt
    ai_extract_prompt = Column(String, nullable=True)
    is_auto_markdown_to_html = Column(Boolean, default=False)
    # 是否启用自定义提取标题和内容的正则表达式
    enable_custom_title_pattern = Column(Boolean, default=False)
    enable_custom_content_pattern = Column(Boolean, default=False)

    # 关系
    rule = relationship('ForwardRule', back_populates='rss_config')
    patterns = relationship('RSSPattern', back_populates='rss_config', cascade="all, delete-orphan")


class RSSPattern(Base):
    __tablename__ = 'rss_patterns'


    id = Column(Integer, primary_key=True)
    rss_config_id = Column(Integer, ForeignKey('rss_configs.id'), nullable=False)
    pattern = Column(String, nullable=False)  # 正则表达式模式
    pattern_type = Column(String, nullable=False)  # 模式类型: 'title' 或 'content'
    priority = Column(Integer, default=0)  # 执行优先级,数字越小优先级越高


    # 关系
    rss_config = relationship('RSSConfig', back_populates='patterns')

    # 添加联合唯一约束
    __table_args__ = (
        UniqueConstraint('rss_config_id', 'pattern', 'pattern_type', name='unique_rss_pattern'),
    )

class User(Base):
    __tablename__ = 'users'

    id = Column(Integer, primary_key=True)
    username = Column(String, nullable=False)
    password = Column(String, nullable=False)
    email = Column(String, nullable=True, index=True)
    email_verified = Column(Boolean, default=False)
    role = Column(String(16), default='admin')  # 'admin' | 'reader'
    display_name = Column(String(64), nullable=True)
    created_at = Column(String, nullable=True)
    last_login_at = Column(String, nullable=True)
    is_disabled = Column(Boolean, default=False)
    briefing_morning = Column(Boolean, default=True)
    briefing_evening = Column(Boolean, default=True)
    unsubscribe_token = Column(String(64), nullable=True, index=True)


class EmailVerificationCode(Base):
    __tablename__ = 'email_verification_codes'

    id = Column(Integer, primary_key=True)
    email = Column(String, nullable=False, index=True)
    purpose = Column(String(24), nullable=False)  # login | register | bind | reset
    code_hash = Column(String(128), nullable=False)
    attempts = Column(Integer, default=0)
    used = Column(Boolean, default=False)
    expires_at = Column(String, nullable=False)
    created_at = Column(String, nullable=False)


class UserBookmark(Base):
    __tablename__ = 'user_bookmarks'

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id', ondelete='CASCADE'), nullable=False, index=True)
    item_id = Column(String(64), nullable=False, index=True)
    snapshot_json = Column(String, nullable=False)
    created_at = Column(String, nullable=False)

    __table_args__ = (
        UniqueConstraint('user_id', 'item_id', name='unique_user_bookmark'),
    )


class AuditLog(Base):
    __tablename__ = 'audit_logs'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id', ondelete='SET NULL'), nullable=True)
    source_chat_name = Column(String, nullable=True)
    target_chat_name = Column(String, nullable=True)
    created_at = Column(String, nullable=False)
    status = Column(String(32), nullable=False)  # forwarded / blocked_keyword / blocked_media / blocked_ai / blocked_dedup / tagged_ai / pending_review / approved / rejected / error
    filter_stage = Column(String(64), nullable=True)
    original_text = Column(String, nullable=True)
    processed_text = Column(String, nullable=True)
    ai_score = Column(Integer, nullable=True)
    ai_category = Column(String(64), nullable=True)
    ai_reason = Column(String, nullable=True)
    error_message = Column(String, nullable=True)


class ForwardedMessageMapping(Base):
    """记录原消息与已转发消息的映射关系，用于 24h 内原消息编辑同步与前台信息流展示"""
    __tablename__ = 'forwarded_message_mappings'

    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id', ondelete='CASCADE'), nullable=False)
    source_chat_id = Column(String(64), nullable=False, index=True)
    source_message_id = Column(Integer, nullable=False, index=True)
    source_grouped_id = Column(String(64), nullable=True)
    target_chat_id = Column(String(64), nullable=False)
    target_message_id = Column(Integer, nullable=False)
    use_bot = Column(Boolean, default=True)
    is_media = Column(Boolean, default=False)
    media_urls_json = Column(String, nullable=True)  # JSON array of Cloudflare R2 image URLs
    source_chat_name = Column(String, nullable=True)
    target_chat_name = Column(String, nullable=True)
    source_link = Column(String, nullable=True)
    original_text = Column(String, nullable=True)
    forwarded_text = Column(String, nullable=True)
    edit_count = Column(Integer, default=0)
    last_edited_at = Column(String, nullable=True)
    created_at = Column(String, nullable=False)
    created_ts = Column(Integer, nullable=False, index=True)
    audit_log_id = Column(Integer, nullable=True)


class DailyBriefing(Base):
    """每日早报 / 晚报存档（自动总结 + 手动生成）"""
    __tablename__ = 'daily_briefings'

    id = Column(Integer, primary_key=True)
    briefing_date = Column(String(16), nullable=False, index=True)  # YYYY-MM-DD
    edition = Column(String(16), default='evening', index=True)  # morning | evening
    window_start = Column(String(32), nullable=True)  # 本地时间窗口起点 YYYY-MM-DD HH:MM
    window_end = Column(String(32), nullable=True)  # 本地时间窗口终点 YYYY-MM-DD HH:MM
    title = Column(String, nullable=False)
    lead = Column(String, nullable=True)
    content = Column(String, nullable=False)
    highlights_json = Column(String, nullable=True)  # JSON array of {topic, summary, channel, tag?}
    source_count = Column(Integer, default=0)
    message_count = Column(Integer, default=0)
    model_used = Column(String, nullable=True)
    rule_id = Column(Integer, ForeignKey('forward_rules.id', ondelete='SET NULL'), nullable=True)
    emailed_at = Column(String, nullable=True)
    emailed_count = Column(Integer, default=0)
    created_at = Column(String, nullable=False)


class BriefingDeliveryLog(Base):
    """早晚报邮件批量派发记录"""
    __tablename__ = 'briefing_delivery_logs'

    id = Column(Integer, primary_key=True)
    briefing_id = Column(Integer, ForeignKey('daily_briefings.id', ondelete='SET NULL'), nullable=True)
    briefing_date = Column(String(16), nullable=False, index=True)
    edition = Column(String(16), nullable=False)  # morning | evening
    trigger_type = Column(String(16), default='auto')  # auto | manual | test
    total_recipients = Column(Integer, default=0)
    sent_count = Column(Integer, default=0)
    failed_count = Column(Integer, default=0)
    error_summary = Column(String, nullable=True)
    created_at = Column(String, nullable=False)

def migrate_db(engine):
    """数据库迁移函数，确保新字段的添加"""
    inspector = inspect(engine)
    
    # 获取当前数据库中所有表
    existing_tables = inspector.get_table_names()
    forward_rules_columns = (
        {column['name'] for column in inspector.get_columns('forward_rules')}
        if 'forward_rules' in existing_tables
        else set()
    )

    try:
        with engine.connect() as connection:

            # 如果rule_syncs表不存在，创建表
            if 'rule_syncs' not in existing_tables:
                logging.info("创建rule_syncs表...")
                RuleSync.__table__.create(engine)


            # 如果users表不存在，创建表
            if 'users' not in existing_tables:
                logging.info("创建users表...")
                User.__table__.create(engine)

            # 如果rss_configs表不存在，创建表
            if 'rss_configs' not in existing_tables:
                logging.info("创建rss_configs表...")
                RSSConfig.__table__.create(engine)
                

            # 如果rss_patterns表不存在，创建表
            if 'rss_patterns' not in existing_tables:
                logging.info("创建rss_patterns表...")
                RSSPattern.__table__.create(engine)

            # 如果push_configs表不存在，创建表
            if 'push_configs' not in existing_tables:
                logging.info("创建push_configs表...")
                PushConfig.__table__.create(engine)
   
                
            # 如果media_types表不存在，创建表
            if 'media_types' not in existing_tables:
                logging.info("创建media_types表...")
                MediaTypes.__table__.create(engine)
                
                # 如果forward_rules表中有selected_media_types列，迁移数据到新表
                if 'selected_media_types' in forward_rules_columns:
                    logging.info("迁移媒体类型数据到新表...")
                    # 查询所有规则
                    rules = connection.execute(text("SELECT id, selected_media_types FROM forward_rules WHERE selected_media_types IS NOT NULL"))
                    
                    for rule in rules:
                        rule_id = rule[0]
                        selected_types = rule[1]
                        if selected_types:
                            # 创建媒体类型记录
                            media_types_data = {
                                'photo': 'photo' in selected_types,
                                'document': 'document' in selected_types,
                                'video': 'video' in selected_types,
                                'audio': 'audio' in selected_types,
                                'voice': 'voice' in selected_types
                            }
                            
                            # 插入数据
                            connection.execute(
                                text("""
                                INSERT INTO media_types (rule_id, photo, document, video, audio, voice)
                                VALUES (:rule_id, :photo, :document, :video, :audio, :voice)
                                """),
                                {
                                    'rule_id': rule_id,
                                    'photo': media_types_data['photo'],
                                    'document': media_types_data['document'],
                                    'video': media_types_data['video'],
                                    'audio': media_types_data['audio'],
                                    'voice': media_types_data['voice']
                                }
                            )
            if 'media_extensions' not in existing_tables:
                logging.info("创建media_extensions表...")
                MediaExtensions.__table__.create(engine)

            if 'audit_logs' not in existing_tables:
                logging.info("创建audit_logs表...")
                AuditLog.__table__.create(engine)

            if 'forwarded_message_mappings' not in existing_tables:
                logging.info("创建forwarded_message_mappings表...")
                ForwardedMessageMapping.__table__.create(engine)

            if 'daily_briefings' not in existing_tables:
                logging.info("创建daily_briefings表...")
                DailyBriefing.__table__.create(engine)

            if 'email_verification_codes' not in existing_tables:
                logging.info("创建email_verification_codes表...")
                EmailVerificationCode.__table__.create(engine)

            if 'user_bookmarks' not in existing_tables:
                logging.info("创建user_bookmarks表...")
                UserBookmark.__table__.create(engine)

            if 'briefing_delivery_logs' not in existing_tables:
                logging.info("创建briefing_delivery_logs表...")
                BriefingDeliveryLog.__table__.create(engine)
                
    except Exception as e:
        logging.error(f'迁移媒体类型数据时出错: {str(e)}')
    
            


    # 检查forward_rules表的现有列
    forward_rules_columns = {column['name'] for column in inspector.get_columns('forward_rules')}

    # 检查Keyword表的现有列
    keyword_columns = {column['name'] for column in inspector.get_columns('keywords')}

    # 需要添加的新列及其默认值
    forward_rules_new_columns = {
        'is_ai': 'ALTER TABLE forward_rules ADD COLUMN is_ai BOOLEAN DEFAULT FALSE',
        'ai_model': 'ALTER TABLE forward_rules ADD COLUMN ai_model VARCHAR DEFAULT NULL',
        'ai_prompt': 'ALTER TABLE forward_rules ADD COLUMN ai_prompt VARCHAR DEFAULT NULL',
        'is_summary': 'ALTER TABLE forward_rules ADD COLUMN is_summary BOOLEAN DEFAULT FALSE',
        'summary_time': 'ALTER TABLE forward_rules ADD COLUMN summary_time VARCHAR DEFAULT "07:00"',
        'summary_prompt': 'ALTER TABLE forward_rules ADD COLUMN summary_prompt VARCHAR DEFAULT NULL',
        'is_delete_original': 'ALTER TABLE forward_rules ADD COLUMN is_delete_original BOOLEAN DEFAULT FALSE',
        'is_original_sender': 'ALTER TABLE forward_rules ADD COLUMN is_original_sender BOOLEAN DEFAULT FALSE',
        'is_original_time': 'ALTER TABLE forward_rules ADD COLUMN is_original_time BOOLEAN DEFAULT FALSE',
        'is_keyword_after_ai': 'ALTER TABLE forward_rules ADD COLUMN is_keyword_after_ai BOOLEAN DEFAULT FALSE',
        'add_mode': 'ALTER TABLE forward_rules ADD COLUMN add_mode VARCHAR DEFAULT "BLACKLIST"',
        'enable_rule': 'ALTER TABLE forward_rules ADD COLUMN enable_rule BOOLEAN DEFAULT TRUE',
        'is_top_summary': 'ALTER TABLE forward_rules ADD COLUMN is_top_summary BOOLEAN DEFAULT TRUE',
        'is_filter_user_info': 'ALTER TABLE forward_rules ADD COLUMN is_filter_user_info BOOLEAN DEFAULT FALSE',
        'enable_delay': 'ALTER TABLE forward_rules ADD COLUMN enable_delay BOOLEAN DEFAULT FALSE',
        'delay_seconds': 'ALTER TABLE forward_rules ADD COLUMN delay_seconds INTEGER DEFAULT 5',
        'handle_mode': 'ALTER TABLE forward_rules ADD COLUMN handle_mode VARCHAR DEFAULT "FORWARD"',
        'enable_comment_button': 'ALTER TABLE forward_rules ADD COLUMN enable_comment_button BOOLEAN DEFAULT FALSE',
        'enable_media_type_filter': 'ALTER TABLE forward_rules ADD COLUMN enable_media_type_filter BOOLEAN DEFAULT FALSE',
        'enable_media_size_filter': 'ALTER TABLE forward_rules ADD COLUMN enable_media_size_filter BOOLEAN DEFAULT FALSE',
        'max_media_size': f'ALTER TABLE forward_rules ADD COLUMN max_media_size INTEGER DEFAULT {os.getenv("DEFAULT_MAX_MEDIA_SIZE", 10)}',
        'is_send_over_media_size_message': 'ALTER TABLE forward_rules ADD COLUMN is_send_over_media_size_message BOOLEAN DEFAULT TRUE',
        'enable_extension_filter': 'ALTER TABLE forward_rules ADD COLUMN enable_extension_filter BOOLEAN DEFAULT FALSE',
        'extension_filter_mode': 'ALTER TABLE forward_rules ADD COLUMN extension_filter_mode VARCHAR DEFAULT "BLACKLIST"',
        'enable_reverse_blacklist': 'ALTER TABLE forward_rules ADD COLUMN enable_reverse_blacklist BOOLEAN DEFAULT FALSE',
        'enable_reverse_whitelist': 'ALTER TABLE forward_rules ADD COLUMN enable_reverse_whitelist BOOLEAN DEFAULT FALSE',
        'only_rss': 'ALTER TABLE forward_rules ADD COLUMN only_rss BOOLEAN DEFAULT FALSE',
        'enable_sync': 'ALTER TABLE forward_rules ADD COLUMN enable_sync BOOLEAN DEFAULT FALSE',
        'userinfo_template': 'ALTER TABLE forward_rules ADD COLUMN userinfo_template VARCHAR DEFAULT "**{name}**"',
        'time_template': 'ALTER TABLE forward_rules ADD COLUMN time_template VARCHAR DEFAULT "{time}"',
        'original_link_template': 'ALTER TABLE forward_rules ADD COLUMN original_link_template VARCHAR DEFAULT "原始连接：{original_link}"',
        'enable_push': 'ALTER TABLE forward_rules ADD COLUMN enable_push BOOLEAN DEFAULT FALSE',
        'enable_only_push': 'ALTER TABLE forward_rules ADD COLUMN enable_only_push BOOLEAN DEFAULT FALSE',
        'media_allow_text': 'ALTER TABLE forward_rules ADD COLUMN media_allow_text BOOLEAN DEFAULT FALSE',
        'enable_ai_upload_image': 'ALTER TABLE forward_rules ADD COLUMN enable_ai_upload_image BOOLEAN DEFAULT FALSE',
        'enable_ai_filter': 'ALTER TABLE forward_rules ADD COLUMN enable_ai_filter BOOLEAN DEFAULT FALSE',
        'ai_filter_model': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_model VARCHAR DEFAULT NULL',
        'ai_filter_mode': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_mode VARCHAR DEFAULT "block"',
        'ai_filter_categories': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_categories VARCHAR DEFAULT "ads,spam,nsfw,scam"',
        'ai_filter_prompt': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_prompt VARCHAR DEFAULT NULL',
        'ai_filter_threshold': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_threshold INTEGER DEFAULT 70',
        'ai_filter_on_error': 'ALTER TABLE forward_rules ADD COLUMN ai_filter_on_error VARCHAR DEFAULT "allow"',
        'enable_dedup': 'ALTER TABLE forward_rules ADD COLUMN enable_dedup BOOLEAN DEFAULT FALSE',
        'dedup_window_minutes': 'ALTER TABLE forward_rules ADD COLUMN dedup_window_minutes INTEGER DEFAULT 60',
        'sync_edit': 'ALTER TABLE forward_rules ADD COLUMN sync_edit BOOLEAN DEFAULT FALSE',
        'sync_edit_window_hours': 'ALTER TABLE forward_rules ADD COLUMN sync_edit_window_hours INTEGER DEFAULT 24',
    }

    keywords_new_columns = {
        'is_blacklist': 'ALTER TABLE keywords ADD COLUMN is_blacklist BOOLEAN DEFAULT TRUE',
    }

    # 添加缺失的列
    with engine.connect() as connection:
        # 添加forward_rules表的列
        for column, sql in forward_rules_new_columns.items():
            if column not in forward_rules_columns:
                try:
                    connection.execute(text(sql))
                    connection.commit()
                    logging.info(f'已添加列: {column}')
                except Exception as e:
                    logging.error(f'添加列 {column} 时出错: {str(e)}')
                    

        # 添加keywords表的列
        for column, sql in keywords_new_columns.items():
            if column not in keyword_columns:
                try:
                    connection.execute(text(sql))
                    connection.commit()
                    logging.info(f'已添加列: {column}')
                except Exception as e:
                    logging.error(f'添加列 {column} 时出错: {str(e)}')

        # 迁移 forwarded_message_mappings 表新增 media_urls_json 列（存储 Cloudflare R2 图片列表）
        if 'forwarded_message_mappings' in existing_tables:
            mapping_columns = {col['name'] for col in inspector.get_columns('forwarded_message_mappings')}
            if 'media_urls_json' not in mapping_columns:
                try:
                    connection.execute(text('ALTER TABLE forwarded_message_mappings ADD COLUMN media_urls_json VARCHAR'))
                    connection.commit()
                    logging.info('已为 forwarded_message_mappings 表添加列: media_urls_json')
                except Exception as e:
                    logging.error(f'为 forwarded_message_mappings 表添加列 media_urls_json 时出错: {str(e)}')

        # 迁移 users 表新增邮箱认证、角色、早晚报订阅与禁用列（兼容已有管理员账号）
        if 'users' in existing_tables:
            user_columns = {col['name'] for col in inspector.get_columns('users')}
            users_new_columns = {
                'email': 'ALTER TABLE users ADD COLUMN email VARCHAR',
                'email_verified': 'ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT 0',
                'role': "ALTER TABLE users ADD COLUMN role VARCHAR(16) DEFAULT 'admin'",
                'display_name': 'ALTER TABLE users ADD COLUMN display_name VARCHAR(64)',
                'created_at': 'ALTER TABLE users ADD COLUMN created_at VARCHAR',
                'last_login_at': 'ALTER TABLE users ADD COLUMN last_login_at VARCHAR',
                'is_disabled': 'ALTER TABLE users ADD COLUMN is_disabled BOOLEAN DEFAULT 0',
                'briefing_morning': 'ALTER TABLE users ADD COLUMN briefing_morning BOOLEAN DEFAULT 1',
                'briefing_evening': 'ALTER TABLE users ADD COLUMN briefing_evening BOOLEAN DEFAULT 1',
                'unsubscribe_token': 'ALTER TABLE users ADD COLUMN unsubscribe_token VARCHAR(64)',
            }
            for column, sql in users_new_columns.items():
                if column not in user_columns:
                    try:
                        connection.execute(text(sql))
                        connection.commit()
                        logging.info(f'已为 users 表添加列: {column}')
                    except Exception as e:
                        logging.error(f'为 users 表添加列 {column} 时出错: {str(e)}')
            try:
                connection.execute(text("UPDATE users SET role = 'admin' WHERE role IS NULL OR role = ''"))
                connection.execute(text("UPDATE users SET is_disabled = 0 WHERE is_disabled IS NULL"))
                connection.execute(text("UPDATE users SET briefing_morning = 1 WHERE briefing_morning IS NULL"))
                connection.execute(text("UPDATE users SET briefing_evening = 1 WHERE briefing_evening IS NULL"))
                connection.commit()
            except Exception:
                pass

        # 迁移 daily_briefings 表新增早晚报版本、时间窗口与邮件派发记录列
        if 'daily_briefings' in existing_tables:
            briefing_columns = {col['name'] for col in inspector.get_columns('daily_briefings')}
            briefings_new_columns = {
                'edition': "ALTER TABLE daily_briefings ADD COLUMN edition VARCHAR(16) DEFAULT 'evening'",
                'window_start': 'ALTER TABLE daily_briefings ADD COLUMN window_start VARCHAR(32)',
                'window_end': 'ALTER TABLE daily_briefings ADD COLUMN window_end VARCHAR(32)',
                'emailed_at': 'ALTER TABLE daily_briefings ADD COLUMN emailed_at VARCHAR',
                'emailed_count': 'ALTER TABLE daily_briefings ADD COLUMN emailed_count INTEGER DEFAULT 0',
            }
            for column, sql in briefings_new_columns.items():
                if column not in briefing_columns:
                    try:
                        connection.execute(text(sql))
                        connection.commit()
                        logging.info(f'已为 daily_briefings 表添加列: {column}')
                    except Exception as e:
                        logging.error(f'为 daily_briefings 表添加列 {column} 时出错: {str(e)}')
            try:
                connection.execute(text("UPDATE daily_briefings SET edition = 'evening' WHERE edition IS NULL OR edition = ''"))
                connection.execute(text("UPDATE daily_briefings SET emailed_count = 0 WHERE emailed_count IS NULL"))
                connection.commit()
            except Exception:
                pass

        #先检查forward_rules表的列的forward_mode是否存在
        if 'forward_mode' not in forward_rules_columns:
            # 修改forward_rules表的列mode为forward_mode
            connection.execute(text("ALTER TABLE forward_rules RENAME COLUMN mode TO forward_mode"))
            logging.info('修改forward_rules表的列mode为forward_mode成功')

        # 修改keywords表的唯一约束
        try:
            with engine.connect() as connection:
                # 检查索引是否存在
                result = connection.execute(text("""
                    SELECT name FROM sqlite_master 
                    WHERE type='index' AND name='unique_rule_keyword_is_regex_is_blacklist'
                """))
                index_exists = result.fetchone() is not None
                if not index_exists:
                    logging.info('开始更新 keywords 表的唯一约束...')
                    try:
                        
                        with engine.begin() as connection:
                            # 创建临时表
                            connection.execute(text("""
                                CREATE TABLE keywords_temp (
                                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                                    rule_id INTEGER,
                                    keyword TEXT,
                                    is_regex BOOLEAN,
                                    is_blacklist BOOLEAN
                                    -- 如果 keywords 表还有其他字段，请在这里一并定义
                                )
                            """))
                            logging.info('创建 keywords_temp 表结构成功')

                            # 将原表数据复制到临时表，让数据库自动生成 id
                            result = connection.execute(text("""
                                INSERT INTO keywords_temp (rule_id, keyword, is_regex, is_blacklist)
                                SELECT rule_id, keyword, is_regex, is_blacklist FROM keywords
                            """))
                            logging.info(f'复制数据到 keywords_temp 成功，影响行数: {result.rowcount}')

                            # 删除原表 keywords
                            connection.execute(text("DROP TABLE keywords"))
                            logging.info('删除原表 keywords 成功')

                            # 4将临时表重命名为 keywords
                            connection.execute(text("ALTER TABLE keywords_temp RENAME TO keywords"))
                            logging.info('重命名 keywords_temp 为 keywords 成功')

                            # 添加唯一约束
                            connection.execute(text("""
                                CREATE UNIQUE INDEX unique_rule_keyword_is_regex_is_blacklist 
                                ON keywords (rule_id, keyword, is_regex, is_blacklist)
                            """))
                            logging.info('添加唯一约束 unique_rule_keyword_is_regex_is_blacklist 成功')

                            logging.info('成功更新 keywords 表结构和唯一约束')
                    except Exception as e:
                        logging.error(f'更新 keywords 表结构时出错: {str(e)}')
                else:
                    logging.info('唯一约束已存在，跳过创建')

        except Exception as e:
            logging.error(f'更新唯一约束时出错: {str(e)}')


def init_db():
    """初始化数据库"""
    os.makedirs('./db', exist_ok=True)
    engine = get_engine()

    # 首先创建所有表
    Base.metadata.create_all(engine)

    # 然后进行必要的迁移
    migrate_db(engine)

    return engine


def get_session():
    """获取基于单例引擎的会话实例"""
    global _SESSION_FACTORY
    if _SESSION_FACTORY is None:
        with _DB_LOCK:
            if _SESSION_FACTORY is None:
                _SESSION_FACTORY = sessionmaker(bind=get_engine())
    return _SESSION_FACTORY()

if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO)
    engine = init_db()
    session = get_session()
    logging.info("数据库初始化和迁移完成。")