from typing import Optional, List, Dict
from openai import AsyncOpenAI
from .base import BaseAIProvider
from .provider_store import get_effective_provider_config
import os
import logging

logger = logging.getLogger(__name__)


class OpenAIBaseProvider(BaseAIProvider):
    def __init__(
        self,
        env_prefix: str = 'OPENAI',
        default_model: str = 'gpt-4o-mini',
        default_api_base: str = 'https://api.openai.com/v1',
        provider_id: Optional[str] = None,
    ):
        """
        初始化基础 OpenAI 兼容格式提供者（自动合并 Web 面板配置与 .env 环境变量）
        """
        super().__init__()
        self.env_prefix = env_prefix
        self.provider_id = (provider_id or env_prefix).strip().lower()
        self.default_model = default_model
        self.default_api_base = default_api_base
        self.client = None
        self.model = None

    async def initialize(self, **kwargs) -> None:
        """初始化 OpenAI 兼容客户端"""
        try:
            cfg = get_effective_provider_config(self.provider_id)
            api_key = (cfg.get('api_key') or '').strip() or (os.getenv(f'{self.env_prefix}_API_KEY') or '').strip()
            allow_empty = bool(cfg.get('allow_empty_key', False))

            if not api_key:
                if allow_empty:
                    api_key = 'ollama'
                else:
                    raise ValueError(
                        f"未配置 {cfg.get('name', self.provider_id)} 的 API Key，请在 Web 面板「AI 与监控」填写或设置 {self.env_prefix}_API_KEY"
                    )

            api_base = (
                (cfg.get('base_url') or '').strip()
                or (os.getenv(f'{self.env_prefix}_API_BASE') or '').strip()
                or self.default_api_base
            )
            extra_headers = cfg.get('extra_headers') or None

            client_kwargs = {
                'api_key': api_key,
                'base_url': api_base,
            }
            if extra_headers:
                client_kwargs['default_headers'] = extra_headers

            self.client = AsyncOpenAI(**client_kwargs)
            self.model = kwargs.get('model') or self.default_model
            logger.info(f"初始化 {self.provider_id} 模型: {self.model} (base={api_base})")

        except Exception as e:
            error_msg = f"初始化 {self.provider_id} 客户端时出错: {str(e)}"
            logger.error(error_msg, exc_info=True)
            raise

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
            if prompt:
                messages.append({"role": "system", "content": prompt})

            if images and len(images) > 0:
                content = [{"type": "text", "text": message}]
                for img in images:
                    content.append({
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:{img['mime_type']};base64,{img['data']}"
                        }
                    })
                    logger.info(f"已添加一张类型为 {img['mime_type']} 的图片，大小约 {len(img['data']) // 1000} KB")
                messages.append({"role": "user", "content": content})
            else:
                messages.append({"role": "user", "content": message})

            logger.info(f"实际使用的 {self.provider_id} 模型: {self.model}")

            completion = await self.client.chat.completions.create(
                model=self.model,
                messages=messages,
                stream=True,
            )

            collected_content = ""
            collected_reasoning = ""

            async for chunk in completion:
                if not chunk.choices:
                    continue

                delta = chunk.choices[0].delta
                if hasattr(delta, 'reasoning_content') and delta.reasoning_content is not None:
                    collected_reasoning += delta.reasoning_content
                if hasattr(delta, 'content') and delta.content is not None:
                    collected_content += delta.content

            if not collected_content and collected_reasoning:
                logger.warning("模型只返回了思考过程，没有最终回答")
                return "模型未能生成有效回答"

            return collected_content

        except Exception as e:
            logger.error(f"{self.provider_id} API 调用失败: {str(e)}", exc_info=True)
            return f"AI处理失败: {str(e)}"
