import logging
from .base import BaseAIProvider
from .provider_store import get_effective_default_model, get_effective_provider_config
from utils.settings import load_ai_models

logger = logging.getLogger(__name__)


def build_provider_instance(provider_name: str, model: str = "") -> BaseAIProvider:
    """Instantiate the proper AI provider class for any built-in or custom provider ID."""
    pid = (provider_name or "").strip().lower()
    if pid == "openai":
        from .openai_provider import OpenAIProvider
        return OpenAIProvider()
    if pid == "openai_oauth":
        from .openai_oauth_provider import OpenAIOAuthProvider
        return OpenAIOAuthProvider(default_model=model or "gpt-5.1-codex")
    if pid == "gemini":
        from .gemini_provider import GeminiProvider
        return GeminiProvider()
    if pid == "deepseek":
        from .deepseek_provider import DeepSeekProvider
        return DeepSeekProvider()
    if pid == "qwen":
        from .qwen_provider import QwenProvider
        return QwenProvider()
    if pid == "grok":
        from .grok_provider import GrokProvider
        return GrokProvider()
    if pid == "claude":
        from .claude_provider import ClaudeProvider
        return ClaudeProvider()

    cfg = get_effective_provider_config(pid)
    if cfg.get("protocol") == "anthropic":
        from .claude_provider import ClaudeProvider
        return ClaudeProvider(provider_id=pid)

    from .openai_base_provider import OpenAIBaseProvider
    return OpenAIBaseProvider(
        env_prefix=pid.upper(),
        default_model=model or "gpt-4o-mini",
        default_api_base=cfg.get("default_base_url") or cfg.get("base_url") or "https://api.openai.com/v1",
        provider_id=pid,
    )


async def get_ai_provider(model=None):
    """获取 AI 提供者实例（支持 16+ 内置服务商、OpenAI OAuth 与自定义兼容渠道）"""
    if not model:
        model = get_effective_default_model()

    # Optional explicit prefix format: "provider_id::model_name"
    if isinstance(model, str) and "::" in model:
        explicit_pid, explicit_model = model.split("::", 1)
        return build_provider_instance(explicit_pid.strip(), explicit_model.strip())

    providers_config = load_ai_models(type="dict")

    for provider_name, models_list in providers_config.items():
        if model in models_list:
            return build_provider_instance(provider_name, model)

    # Smart fallback by model prefix if user typed a brand-new model not yet in ai_models.json
    low = (model or "").lower()
    if "codex" in low:
        return build_provider_instance("openai_oauth", model)
    if low.startswith(("gpt-", "o1", "o3", "o4", "chatgpt-")):
        return build_provider_instance("openai", model)
    if low.startswith("claude-"):
        return build_provider_instance("claude", model)
    if low.startswith("gemini-"):
        return build_provider_instance("gemini", model)
    if low.startswith("deepseek-"):
        return build_provider_instance("deepseek", model)
    if low.startswith(("qwen", "qwq", "qvq")):
        return build_provider_instance("qwen", model)
    if low.startswith("grok-"):
        return build_provider_instance("grok", model)
    if low.startswith(("moonshot-", "kimi-")):
        return build_provider_instance("moonshot", model)
    if low.startswith("glm-"):
        return build_provider_instance("zhipu", model)
    if low.startswith("doubao-"):
        return build_provider_instance("doubao", model)
    if low.startswith("mistral-"):
        return build_provider_instance("mistral", model)

    raise ValueError(f"不支持的模型: {model}（请在「AI 渠道与模型」中将该模型添加到对应服务商目录下）")


__all__ = [
    'BaseAIProvider',
    'build_provider_instance',
    'get_ai_provider',
]
