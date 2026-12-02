from typing import Optional, List, Dict
import anthropic
from .base import BaseAIProvider
from .provider_store import get_effective_provider_config
import os
import logging

logger = logging.getLogger(__name__)


class ClaudeProvider(BaseAIProvider):
    def __init__(self, provider_id: str = 'claude'):
        self.provider_id = provider_id
        self.client = None
        self.model = None
        self.default_model = 'claude-3-5-sonnet-latest'

    async def initialize(self, **kwargs):
        """初始化 Claude 客户端（优先读取 Web 面板配置，回退至环境变量）"""
        cfg = get_effective_provider_config(self.provider_id)
        api_key = (cfg.get('api_key') or '').strip() or (os.getenv('CLAUDE_API_KEY') or '').strip()
        if not api_key:
            raise ValueError("未配置 Claude API Key，请在 Web 面板「AI 与监控」填写或设置 CLAUDE_API_KEY")

        api_base = (cfg.get('base_url') or '').strip() or (os.getenv('CLAUDE_API_BASE') or '').strip()
        if api_base and api_base.rstrip('/') != 'https://api.anthropic.com':
            logger.info(f"使用自定义 Claude API 基础 URL: {api_base}")
            self.client = anthropic.Anthropic(
                api_key=api_key,
                base_url=api_base,
            )
        else:
            self.client = anthropic.Anthropic(api_key=api_key)

        self.model = kwargs.get('model') or self.default_model

    async def process_message(
        self,
        message: str,
        prompt: Optional[str] = None,
        images: Optional[List[Dict[str, str]]] = None,
        **kwargs,
    ) -> str:
        """处理消息"""
        try:
            if not self.client or kwargs.get('model'):
                await self.initialize(**kwargs)

            messages = []
            if images and len(images) > 0:
                content = [{"type": "text", "text": message}]
                for img in images:
                    content.append({
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": img["mime_type"],
                            "data": img["data"],
                        }
                    })
                    logger.info(f"已添加一张类型为 {img['mime_type']} 的图片，大小约 {len(img['data']) // 1000} KB")
                messages.append({"role": "user", "content": content})
            else:
                messages.append({"role": "user", "content": message})

            stream_kwargs = {
                "model": self.model,
                "max_tokens": 4096,
                "messages": messages,
            }
            if prompt:
                stream_kwargs["system"] = prompt

            with self.client.messages.stream(**stream_kwargs) as stream:
                full_response = ""
                for text in stream.text_stream:
                    full_response += text

            return full_response

        except Exception as e:
            logger.error(f"Claude API 调用失败: {str(e)}")
            return f"AI处理失败: {str(e)}"
