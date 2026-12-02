from typing import Optional, List, Dict
import google.generativeai as genai
from .base import BaseAIProvider
from .openai_base_provider import OpenAIBaseProvider
from .provider_store import get_effective_provider_config
import os
import logging

logger = logging.getLogger(__name__)


class GeminiOpenAIProvider(OpenAIBaseProvider):
    """使用 OpenAI 兼容接口的 Gemini 提供者"""
    def __init__(self):
        super().__init__(
            env_prefix='GEMINI',
            default_model='gemini-2.5-flash',
            default_api_base='https://generativelanguage.googleapis.com/v1beta/openai/',
            provider_id='gemini',
        )


class GeminiProvider(BaseAIProvider):
    def __init__(self):
        self.model = None
        self.model_name = None
        self.provider = None

    async def initialize(self, **kwargs):
        """初始化 Gemini 客户端（优先读取 Web 面板配置，回退至环境变量）"""
        cfg = get_effective_provider_config('gemini')
        api_base = (cfg.get('base_url') or '').strip()

        if api_base:
            logger.info(f"检测到 Gemini 自定义 Base URL: {api_base}，使用兼容 OpenAI 的接口")
            self.provider = GeminiOpenAIProvider()
            await self.provider.initialize(**kwargs)
            return

        api_key = (cfg.get('api_key') or '').strip() or (os.getenv('GEMINI_API_KEY') or '').strip()
        if not api_key:
            raise ValueError("未配置 Gemini API Key，请在 Web 面板「AI 与监控」填写或设置 GEMINI_API_KEY")

        self.model_name = kwargs.get('model') or self.model_name or 'gemini-2.5-flash'
        logger.info(f"初始化 Gemini 模型: {self.model_name}")

        safety_settings = [
            {"category": "HARM_CATEGORY_HARASSMENT", "threshold": "BLOCK_NONE"},
            {"category": "HARM_CATEGORY_HATE_SPEECH", "threshold": "BLOCK_NONE"},
            {"category": "HARM_CATEGORY_SEXUALLY_EXPLICIT", "threshold": "BLOCK_NONE"},
            {"category": "HARM_CATEGORY_DANGEROUS_CONTENT", "threshold": "BLOCK_NONE"},
        ]

        genai.configure(api_key=api_key)
        self.model = genai.GenerativeModel(
            model_name=self.model_name,
            safety_settings=safety_settings,
        )

    async def process_message(
        self,
        message: str,
        prompt: Optional[str] = None,
        images: Optional[List[Dict[str, str]]] = None,
        **kwargs,
    ) -> str:
        """处理消息"""
        try:
            if not self.provider and not self.model:
                await self.initialize(**kwargs)

            if self.provider:
                return await self.provider.process_message(message, prompt, images, **kwargs)

            logger.info(f"实际使用的 Gemini 模型: {self.model_name}")
            user_message = f"{prompt}\n\n{message}" if prompt else message

            if images and len(images) > 0:
                try:
                    contents = [{"role": "user", "parts": [{"text": user_message}]}]
                    for img in images:
                        try:
                            contents[0]["parts"].append({
                                "inline_data": {
                                    "mime_type": img["mime_type"],
                                    "data": img["data"],
                                }
                            })
                            logger.info(f"已添加一张类型为 {img['mime_type']} 的图片，大小约 {len(img['data']) // 1000} KB")
                        except Exception as img_error:
                            logger.error(f"处理单张图片时出错: {str(img_error)}")

                    response_stream = self.model.generate_content(contents, stream=True)
                except Exception as e:
                    logger.error(f"Gemini处理带图片消息时出错: {str(e)}")
                    response_stream = self.model.generate_content(
                        [{"role": "user", "parts": [{"text": user_message}]}],
                        stream=True,
                    )
            else:
                response_stream = self.model.generate_content(
                    [{"role": "user", "parts": [{"text": user_message}]}],
                    stream=True,
                )

            full_response = ""
            for chunk in response_stream:
                if hasattr(chunk, 'text'):
                    full_response += chunk.text

            return full_response

        except Exception as e:
            logger.error(f"Gemini处理消息时出错: {str(e)}")
            return f"AI处理失败: {str(e)}"
