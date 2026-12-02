import os

VERSION = "2.0.0"

PROJECT_URL = "https://github.com/eggbest/TelegramForwarder"
WEB_SITE_URL = (os.getenv("WEB_SITE_URL") or "").strip().rstrip("/")

# 版本号说明
VERSION_INFO = {
    "major": 2,        # 主版本号：重大更新
    "feature": 0,      # 功能版本号：新增前台信息流、每日简报、Web 管理面板、AI 审查与多渠道认证
    "minor": 0,        # 次要版本号：小功能优化
    "patch": 0,        # 补丁版本号：Bug修复
}


UPDATE_INFO = f"""<blockquote><b>✨ 更新日志 v{VERSION}</b>

- 全新杂志画廊风前台：信息流时间轴、每日简报、三套材质主题与精美卡片分享
- 完整 Web 管理后台：可视化规则配置、AI 内容审查与人工复核队列、规则沙盒
- 16+ 主流 AI 服务商在线接入与 OpenAI OAuth 2.0（设备码 / PKCE / auth.json）登录
- 新增按频道可单独开启的 24h 原消息编辑自动同步

📦 项目地址: <a href='{PROJECT_URL}'>eggbest/TelegramForwarder</a>
</blockquote>
"""

_WEB_LINK_LINE = (
    f"\n🌐 <b>Web 前台 / 管理后台:</b> <a href='{WEB_SITE_URL}'>{WEB_SITE_URL}</a>  (<a href='{WEB_SITE_URL}/admin'>管理后台</a>)"
    if WEB_SITE_URL
    else ""
)

WELCOME_TEXT = f"""
<b>🎉 欢迎使用 TelegramForwarder !</b>

<blockquote>📦 <b>项目地址:</b> <a href='{PROJECT_URL}'>eggbest/TelegramForwarder</a>{_WEB_LINK_LINE}</blockquote>

当前版本: v{VERSION}
更新日志: /changelog
命令帮助: /help
"""
