import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

STORE_PATH = Path("./db/ai_providers.json")

# Built-in provider definitions covering major global, Chinese, aggregator & local APIs.
BUILTIN_PROVIDERS: List[Dict[str, Any]] = [
    {
        "id": "openai",
        "name": "OpenAI",
        "group": "global",
        "protocol": "openai",
        "supports_oauth": True,
        "env_key": "OPENAI_API_KEY",
        "env_base": "OPENAI_API_BASE",
        "default_base_url": "https://api.openai.com/v1",
        "docs_url": "https://platform.openai.com/api-keys",
        "description": "官方 GPT-4o / GPT-4.1 / GPT-5 / o3 系列，支持 API Key 与 OpenAI OAuth (ChatGPT 订阅) 双认证",
        "default_models": [
            "gpt-4o",
            "gpt-4o-mini",
            "gpt-4.1",
            "gpt-4.1-mini",
            "gpt-4.1-nano",
            "gpt-5",
            "gpt-5-mini",
            "o3-mini",
            "o4-mini",
        ],
    },
    {
        "id": "openai_oauth",
        "name": "OpenAI OAuth (ChatGPT)",
        "group": "oauth",
        "protocol": "openai_oauth",
        "supports_oauth": True,
        "env_key": "",
        "env_base": "",
        "default_base_url": "https://chatgpt.com/backend-api/codex/responses",
        "docs_url": "https://chatgpt.com",
        "description": "使用 ChatGPT Plus / Pro / Team 账号 OAuth 登录，免 API Key 直接调用 Codex / GPT-5 系列",
        "default_models": [
            "gpt-5.3-codex",
            "gpt-5.2-codex",
            "gpt-5.1-codex-mini",
            "gpt-5.1",
            "gpt-5",
        ],
    },
    {
        "id": "claude",
        "name": "Anthropic Claude",
        "group": "global",
        "protocol": "anthropic",
        "supports_oauth": False,
        "env_key": "CLAUDE_API_KEY",
        "env_base": "CLAUDE_API_BASE",
        "default_base_url": "https://api.anthropic.com",
        "docs_url": "https://console.anthropic.com/settings/keys",
        "description": "Anthropic 官方 Claude 3.7 / Claude Sonnet / Haiku / Opus 原生协议，支持自定义中转 Base URL",
        "default_models": [
            "claude-sonnet-4-20250514",
            "claude-3-7-sonnet-latest",
            "claude-3-5-sonnet-latest",
            "claude-3-5-haiku-latest",
            "claude-3-opus-latest",
        ],
    },
    {
        "id": "gemini",
        "name": "Google Gemini",
        "group": "global",
        "protocol": "gemini",
        "supports_oauth": False,
        "env_key": "GEMINI_API_KEY",
        "env_base": "GEMINI_API_BASE",
        "default_base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
        "docs_url": "https://aistudio.google.com/app/apikey",
        "description": "Google Gemini 2.5 / 2.0 系列，留空 Base URL 走原生 SDK，填写则自动切换 OpenAI 兼容协议",
        "default_models": [
            "gemini-2.5-pro",
            "gemini-2.5-flash",
            "gemini-2.5-flash-lite",
            "gemini-2.0-flash",
            "gemini-1.5-pro",
        ],
    },
    {
        "id": "deepseek",
        "name": "DeepSeek 深度求索",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "DEEPSEEK_API_KEY",
        "env_base": "DEEPSEEK_API_BASE",
        "default_base_url": "https://api.deepseek.com/v1",
        "docs_url": "https://platform.deepseek.com/api_keys",
        "description": "高性价比国产大模型 deepseek-chat (V3) 与 deepseek-reasoner (R1)",
        "default_models": [
            "deepseek-chat",
            "deepseek-reasoner",
        ],
    },
    {
        "id": "qwen",
        "name": "通义千问 Qwen (阿里云百炼)",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "QWEN_API_KEY",
        "env_base": "QWEN_API_BASE",
        "default_base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "docs_url": "https://bailian.console.aliyun.com/",
        "description": "阿里云 DashScope OpenAI 兼容接口，支持 Qwen-Max / Plus / Turbo / QwQ / VL",
        "default_models": [
            "qwen-max",
            "qwen-plus",
            "qwen-turbo",
            "qwen-long",
            "qwq-plus",
            "qwen-vl-max",
        ],
    },
    {
        "id": "grok",
        "name": "xAI Grok",
        "group": "global",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "GROK_API_KEY",
        "env_base": "GROK_API_BASE",
        "default_base_url": "https://api.x.ai/v1",
        "docs_url": "https://console.x.ai/",
        "description": "xAI 官方 Grok 3 / Grok 2 API，擅长实时资讯与社交媒体内容理解",
        "default_models": [
            "grok-3",
            "grok-3-mini",
            "grok-3-beta",
            "grok-3-fast-beta",
            "grok-2-latest",
        ],
    },
    {
        "id": "openrouter",
        "name": "OpenRouter",
        "group": "aggregator",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "OPENROUTER_API_KEY",
        "env_base": "OPENROUTER_API_BASE",
        "default_base_url": "https://openrouter.ai/api/v1",
        "docs_url": "https://openrouter.ai/keys",
        "description": "一个 API Key 聚合调用全球数百款模型（OpenAI / Claude / Gemini / Llama / DeepSeek）",
        "default_models": [
            "openai/gpt-4o-mini",
            "anthropic/claude-sonnet-4",
            "google/gemini-2.5-flash",
            "deepseek/deepseek-chat-v3-0324",
            "meta-llama/llama-4-maverick",
        ],
    },
    {
        "id": "siliconflow",
        "name": "硅基流动 SiliconFlow",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "SILICONFLOW_API_KEY",
        "env_base": "SILICONFLOW_API_BASE",
        "default_base_url": "https://api.siliconflow.cn/v1",
        "docs_url": "https://cloud.siliconflow.cn/account/ak",
        "description": "国内高速开源模型推理平台，支持 DeepSeek-R1/V3、Qwen2.5/3、GLM 等",
        "default_models": [
            "deepseek-ai/DeepSeek-V3",
            "deepseek-ai/DeepSeek-R1",
            "Qwen/Qwen2.5-72B-Instruct",
            "Qwen/Qwen2.5-7B-Instruct",
        ],
    },
    {
        "id": "moonshot",
        "name": "月之暗面 Kimi (Moonshot)",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "MOONSHOT_API_KEY",
        "env_base": "MOONSHOT_API_BASE",
        "default_base_url": "https://api.moonshot.cn/v1",
        "docs_url": "https://platform.moonshot.cn/console/api-keys",
        "description": "Kimi 超长上下文理解与中文改写总结能力极佳",
        "default_models": [
            "kimi-k2-0711-preview",
            "moonshot-v1-8k",
            "moonshot-v1-32k",
            "moonshot-v1-128k",
        ],
    },
    {
        "id": "zhipu",
        "name": "智谱清言 Zhipu GLM",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "ZHIPU_API_KEY",
        "env_base": "ZHIPU_API_BASE",
        "default_base_url": "https://open.bigmodel.cn/api/paas/v4",
        "docs_url": "https://open.bigmodel.cn/usercenter/apikeys",
        "description": "智谱 GLM-4 / GLM-4-Flash（含免费高速模型）OpenAI 兼容接口",
        "default_models": [
            "glm-4-plus",
            "glm-4-air",
            "glm-4-flash",
            "glm-z1-flash",
        ],
    },
    {
        "id": "doubao",
        "name": "火山引擎 豆包 Doubao",
        "group": "china",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "DOUBAO_API_KEY",
        "env_base": "DOUBAO_API_BASE",
        "default_base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "docs_url": "https://console.volcengine.com/ark",
        "description": "字节跳动火山方舟 Ark OpenAI 兼容接口（填入推理接入点 ID 或模型名）",
        "default_models": [
            "doubao-1-5-pro-32k-250115",
            "doubao-1-5-lite-32k-250115",
        ],
    },
    {
        "id": "groq",
        "name": "Groq",
        "group": "global",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "GROQ_API_KEY",
        "env_base": "GROQ_API_BASE",
        "default_base_url": "https://api.groq.com/openai/v1",
        "docs_url": "https://console.groq.com/keys",
        "description": "LPU 极速推理引擎，毫秒级响应，极适合高频实时 AI 内容审查过滤",
        "default_models": [
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant",
            "qwen-qwq-32b",
        ],
    },
    {
        "id": "mistral",
        "name": "Mistral AI",
        "group": "global",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "MISTRAL_API_KEY",
        "env_base": "MISTRAL_API_BASE",
        "default_base_url": "https://api.mistral.ai/v1",
        "docs_url": "https://console.mistral.ai/api-keys/",
        "description": "欧洲领先开源/闭源大模型，多语言翻译与摘要表现稳定",
        "default_models": [
            "mistral-large-latest",
            "mistral-small-latest",
        ],
    },
    {
        "id": "ollama",
        "name": "Ollama (本地部署)",
        "group": "local",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "allow_empty_key": True,
        "env_key": "OLLAMA_API_KEY",
        "env_base": "OLLAMA_API_BASE",
        "default_base_url": "http://host.docker.internal:11434/v1",
        "docs_url": "https://ollama.com/",
        "description": "私有化本地推理，零 API 费用与数据不出本地（API Key 可留空）",
        "default_models": [
            "qwen2.5:7b",
            "llama3.2:latest",
            "deepseek-r1:8b",
        ],
    },
    {
        "id": "custom",
        "name": "自定义中转 / One-API",
        "group": "aggregator",
        "protocol": "openai_compatible",
        "supports_oauth": False,
        "env_key": "CUSTOM_AI_API_KEY",
        "env_base": "CUSTOM_AI_API_BASE",
        "default_base_url": "https://your-relay.example.com/v1",
        "docs_url": "",
        "description": "兼容任意 New-API / One-API / LiteLLM / vLLM 等 OpenAI 协议中转站",
        "default_models": [],
    },
]

BUILTIN_MAP: Dict[str, Dict[str, Any]] = {p["id"]: p for p in BUILTIN_PROVIDERS}


def mask_secret(secret: str) -> str:
    val = (secret or "").strip()
    if not val:
        return ""
    if len(val) <= 8:
        return "*" * len(val)
    return f"{val[:4]}...{val[-4:]}"


def _is_valid_env_key(val: Optional[str]) -> bool:
    s = (val or "").strip()
    return bool(s) and not s.lower().startswith("your_")


def load_store() -> Dict[str, Any]:
    if not STORE_PATH.exists():
        return {"providers": {}, "custom_providers": {}, "openai_oauth": {}, "default_model": ""}
    try:
        raw = json.loads(STORE_PATH.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {"providers": {}, "custom_providers": {}, "openai_oauth": {}, "default_model": ""}
        raw.setdefault("providers", {})
        raw.setdefault("custom_providers", {})
        raw.setdefault("openai_oauth", {})
        raw.setdefault("default_model", "")
        return raw
    except Exception as e:
        logger.warning(f"读取 {STORE_PATH} 失败，使用默认配置: {e}")
        return {"providers": {}, "custom_providers": {}, "openai_oauth": {}, "default_model": ""}


def save_store(data: Dict[str, Any]) -> None:
    STORE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STORE_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(STORE_PATH, 0o600)
    except Exception:
        pass


def get_effective_default_model() -> str:
    store = load_store()
    override = (store.get("default_model") or "").strip()
    if override:
        return override
    return (os.getenv("DEFAULT_AI_MODEL") or "gemini-2.0-flash").strip()


def set_default_model(model_name: str) -> str:
    store = load_store()
    store["default_model"] = (model_name or "").strip()
    save_store(store)
    return get_effective_default_model()


def get_provider_definition(provider_id: str) -> Optional[Dict[str, Any]]:
    pid = (provider_id or "").strip().lower()
    if pid in BUILTIN_MAP:
        return BUILTIN_MAP[pid]
    store = load_store()
    custom = (store.get("custom_providers") or {}).get(pid)
    if custom:
        return {
            "id": pid,
            "name": custom.get("name") or pid,
            "group": "custom",
            "protocol": custom.get("protocol") or "openai_compatible",
            "supports_oauth": False,
            "allow_empty_key": bool(custom.get("allow_empty_key", False)),
            "env_key": "",
            "env_base": "",
            "default_base_url": custom.get("base_url") or "",
            "docs_url": "",
            "description": custom.get("description") or "自定义 OpenAI 兼容渠道",
            "default_models": custom.get("default_models") or [],
            "is_custom": True,
        }
    return None


def get_effective_provider_config(provider_id: str) -> Dict[str, Any]:
    """Return runtime credentials (including unmasked api_key for backend calls ONLY)."""
    pid = (provider_id or "").strip().lower()
    defn = get_provider_definition(pid)
    if not defn:
        # Unknown provider from ai_models.json: treat as OpenAI-compatible env fallback
        prefix = pid.upper()
        env_key = f"{prefix}_API_KEY"
        env_base = f"{prefix}_API_BASE"
        return {
            "id": pid,
            "name": pid,
            "protocol": "openai_compatible",
            "api_key": (os.getenv(env_key) or "").strip(),
            "base_url": (os.getenv(env_base) or "").strip(),
            "auth_mode": "api_key",
            "enabled": True,
            "extra_headers": {},
            "allow_empty_key": False,
            "source": "env" if _is_valid_env_key(os.getenv(env_key)) else "none",
        }

    store = load_store()
    saved = (store.get("providers") or {}).get(pid, {})
    oauth_data = store.get("openai_oauth") or {}
    oauth_connected = bool((oauth_data.get("access_token") or "").strip())

    env_key_val = (os.getenv(defn["env_key"]) or "").strip() if defn.get("env_key") else ""
    env_base_val = (os.getenv(defn["env_base"]) or "").strip() if defn.get("env_base") else ""

    saved_key = (saved.get("api_key") or "").strip()
    saved_base = (saved.get("base_url") or "").strip()

    api_key = saved_key or (env_key_val if _is_valid_env_key(env_key_val) else "")
    base_url = saved_base or env_base_val or defn.get("default_base_url", "")
    # Special case for Gemini: empty saved & empty env base means native Gemini SDK
    if pid == "gemini" and not saved_base and not env_base_val:
        base_url = ""

    default_auth = "oauth" if pid == "openai_oauth" else "api_key"
    auth_mode = saved.get("auth_mode") or default_auth
    if pid == "openai_oauth":
        auth_mode = "oauth"

    if auth_mode == "oauth":
        source = "oauth" if oauth_connected else "none"
    elif saved_key:
        source = "web"
    elif _is_valid_env_key(env_key_val):
        source = "env"
    elif defn.get("allow_empty_key") and (saved.get("enabled") or saved_base or env_base_val):
        source = "local"
    else:
        source = "none"

    configured = (
        oauth_connected
        if auth_mode == "oauth"
        else (bool(api_key) or (bool(defn.get("allow_empty_key")) and bool(base_url) and source != "none"))
    )

    return {
        "id": pid,
        "name": saved.get("name") or defn["name"],
        "group": defn.get("group", "global"),
        "protocol": saved.get("protocol") or defn["protocol"],
        "supports_oauth": bool(defn.get("supports_oauth", False)),
        "allow_empty_key": bool(defn.get("allow_empty_key", False)),
        "env_key": defn.get("env_key", ""),
        "env_base": defn.get("env_base", ""),
        "default_base_url": defn.get("default_base_url", ""),
        "docs_url": defn.get("docs_url", ""),
        "description": saved.get("description") or defn.get("description", ""),
        "api_key": api_key,
        "base_url": base_url,
        "auth_mode": auth_mode,
        "enabled": saved.get("enabled", True),
        "extra_headers": saved.get("extra_headers") or {},
        "source": source,
        "configured": configured,
        "custom_base": bool(saved_base or env_base_val),
        "is_custom": bool(defn.get("is_custom", False)),
        "default_models": defn.get("default_models", []),
    }


def list_all_providers_public() -> List[Dict[str, Any]]:
    """Return safe public metadata (API keys masked) for all built-in and custom providers."""
    store = load_store()
    ids = [p["id"] for p in BUILTIN_PROVIDERS]
    for cid in (store.get("custom_providers") or {}).keys():
        if cid not in ids:
            ids.append(cid)

    out: List[Dict[str, Any]] = []
    for pid in ids:
        cfg = get_effective_provider_config(pid)
        out.append(
            {
                "id": cfg["id"],
                "name": cfg["name"],
                "group": cfg["group"],
                "protocol": cfg["protocol"],
                "supports_oauth": cfg["supports_oauth"],
                "allow_empty_key": cfg["allow_empty_key"],
                "env_key": cfg["env_key"],
                "env_base": cfg["env_base"],
                "default_base_url": cfg["default_base_url"],
                "base_url": cfg["base_url"],
                "docs_url": cfg["docs_url"],
                "description": cfg["description"],
                "auth_mode": cfg["auth_mode"],
                "enabled": cfg["enabled"],
                "configured": cfg["configured"],
                "custom_base": cfg["custom_base"],
                "source": cfg["source"],
                "has_api_key": bool(cfg["api_key"]),
                "api_key_masked": mask_secret(cfg["api_key"]),
                "extra_headers": cfg["extra_headers"],
                "is_custom": cfg["is_custom"],
                "default_models": cfg["default_models"],
            }
        )
    return out


def update_provider_config(
    provider_id: str,
    api_key: Optional[str] = None,
    clear_api_key: bool = False,
    base_url: Optional[str] = None,
    auth_mode: Optional[str] = None,
    enabled: Optional[bool] = None,
    extra_headers: Optional[Dict[str, str]] = None,
    name: Optional[str] = None,
    description: Optional[str] = None,
) -> Dict[str, Any]:
    pid = (provider_id or "").strip().lower()
    if not get_provider_definition(pid):
        raise ValueError(f"未知的 AI 服务商: {provider_id}")

    store = load_store()
    entry = dict((store.get("providers") or {}).get(pid, {}))

    if clear_api_key:
        entry.pop("api_key", None)
    elif api_key is not None and api_key.strip():
        entry["api_key"] = api_key.strip()

    if base_url is not None:
        cleaned_base = base_url.strip()
        if cleaned_base:
            entry["base_url"] = cleaned_base
        else:
            entry.pop("base_url", None)

    if auth_mode is not None and auth_mode in ("api_key", "oauth"):
        entry["auth_mode"] = auth_mode

    if enabled is not None:
        entry["enabled"] = bool(enabled)

    if extra_headers is not None:
        entry["extra_headers"] = {
            str(k).strip(): str(v).strip()
            for k, v in extra_headers.items()
            if str(k).strip()
        }

    if name is not None and name.strip():
        entry["name"] = name.strip()
        if pid in store.get("custom_providers", {}):
            store["custom_providers"][pid]["name"] = name.strip()

    if description is not None:
        entry["description"] = description.strip()
        if pid in store.get("custom_providers", {}):
            store["custom_providers"][pid]["description"] = description.strip()

    entry["updated_at"] = int(time.time())
    store["providers"][pid] = entry
    save_store(store)

    return next(p for p in list_all_providers_public() if p["id"] == pid)


def create_custom_provider(
    provider_id: str,
    name: str,
    base_url: str,
    api_key: str = "",
    protocol: str = "openai_compatible",
    description: str = "",
    models: Optional[List[str]] = None,
) -> Dict[str, Any]:
    pid = "".join(ch for ch in (provider_id or "").strip().lower() if ch.isalnum() or ch in ("_", "-"))
    if not pid:
        raise ValueError("服务商 ID 仅支持英文、数字、下划线或短横线")
    if pid in BUILTIN_MAP:
        raise ValueError(f"服务商 ID '{pid}' 为内置保留名称，请直接编辑对应卡片或换一个 ID")

    store = load_store()
    if pid in store.get("custom_providers", {}):
        raise ValueError(f"自定义服务商 '{pid}' 已存在")

    store["custom_providers"][pid] = {
        "name": (name or pid).strip(),
        "base_url": (base_url or "").strip(),
        "protocol": protocol if protocol in ("openai_compatible", "anthropic") else "openai_compatible",
        "description": (description or "自定义 OpenAI 兼容 API 渠道").strip(),
        "default_models": [m.strip() for m in (models or []) if m and m.strip()],
        "allow_empty_key": False,
    }
    store["providers"][pid] = {
        "api_key": (api_key or "").strip(),
        "base_url": (base_url or "").strip(),
        "auth_mode": "api_key",
        "enabled": True,
        "updated_at": int(time.time()),
    }
    save_store(store)

    # Also register models in config/ai_models.json if provided
    if models:
        _append_models_to_catalog(pid, models)

    return next(p for p in list_all_providers_public() if p["id"] == pid)


def delete_custom_provider(provider_id: str) -> None:
    pid = (provider_id or "").strip().lower()
    if pid in BUILTIN_MAP:
        raise ValueError("内置服务商不可删除，可清空密钥或停用")
    store = load_store()
    if pid not in store.get("custom_providers", {}):
        raise ValueError(f"自定义服务商 '{pid}' 不存在")
    store["custom_providers"].pop(pid, None)
    store["providers"].pop(pid, None)
    save_store(store)


def _append_models_to_catalog(provider_id: str, models: List[str]) -> None:
    models_path = Path("./config/ai_models.json")
    models_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        catalog = json.loads(models_path.read_text(encoding="utf-8")) if models_path.exists() else {}
    except Exception:
        catalog = {}
    existing = catalog.get(provider_id, [])
    merged = list(existing)
    for m in models:
        clean = m.strip()
        if clean and clean not in merged:
            merged.append(clean)
    catalog[provider_id] = merged
    models_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
