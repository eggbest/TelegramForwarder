from typing import Optional, List, Dict
import logging
from .openai_base_provider import OpenAIBaseProvider
from .openai_oauth_provider import OpenAIOAuthProvider
from .provider_store import get_effective_provider_config

logger = logging.getLogger(__name__)


class OpenAIProvider(OpenAIBaseProvider):
    def __init__(self):
        super().__init__(
            env_prefix='OPENAI',
            default_model='gpt-4o-mini',
            default_api_base='https://api.openai.com/v1',
            provider_id='openai',
        )
        self._oauth_delegate: Optional[OpenAIOAuthProvider] = None

    async def initialize(self, **kwargs) -> None:
        cfg = get_effective_provider_config('openai')
        if cfg.get('auth_mode') == 'oauth':
            self._oauth_delegate = OpenAIOAuthProvider(default_model=kwargs.get('model') or 'gpt-5.3-codex')
            await self._oauth_delegate.initialize(**kwargs)
            self.model = self._oauth_delegate.model
            return
        self._oauth_delegate = None
        await super().initialize(**kwargs)

    async def process_message(
        self,
        message: str,
        prompt: Optional[str] = None,
        images: Optional[List[Dict[str, str]]] = None,
        **kwargs,
    ) -> str:
        """处理消息（支持 API Key 与 OpenAI OAuth 双认证模式）"""
        try:
            cfg = get_effective_provider_config('openai')
            if cfg.get('auth_mode') == 'oauth':
                if not self._oauth_delegate:
                    self._oauth_delegate = OpenAIOAuthProvider(default_model=kwargs.get('model') or 'gpt-5.3-codex')
                return await self._oauth_delegate.process_message(message, prompt, images, **kwargs)

            if not self.client or kwargs.get('model'):
                await super().initialize(**kwargs)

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
                messages.append({"role": "user", "content": content})
            else:
                messages.append({"role": "user", "content": message})

            response = await self.client.chat.completions.create(
                model=self.model,
                messages=messages,
            )

            return response.choices[0].message.content

        except Exception as e:
            logger.error(f"OpenAI处理消息时出错: {str(e)}", exc_info=True)
            return f"AI处理失败: {str(e)}"
