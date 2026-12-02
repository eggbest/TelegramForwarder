import json
import logging
from typing import Dict, List, Optional

import httpx

from .base import BaseAIProvider
from .openai_oauth import get_valid_oauth_credentials

logger = logging.getLogger(__name__)

CODEX_RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses"


class OpenAIOAuthProvider(BaseAIProvider):
    """OpenAI provider authenticated via ChatGPT / Codex OAuth 2.0 subscription tokens."""

    def __init__(self, default_model: str = "gpt-5.1-codex"):
        super().__init__()
        self.default_model = default_model
        self.model: Optional[str] = None

    async def initialize(self, **kwargs) -> None:
        self.model = kwargs.get("model") or self.default_model
        # Verify credentials exist and auto-refresh if needed
        await get_valid_oauth_credentials()
        logger.info(f"初始化 OpenAI OAuth (ChatGPT/Codex) 模型: {self.model}")

    async def _send_codex_request(
        self,
        model: str,
        instructions: str,
        user_content: List[Dict[str, str]],
        force_refresh: bool = False,
    ) -> str:
        creds = await get_valid_oauth_credentials(force_refresh=force_refresh)
        headers = {
            "Authorization": f"Bearer {creds['access_token']}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "originator": "codex_cli_rs",
        }
        if creds.get("account_id"):
            headers["ChatGPT-Account-ID"] = creds["account_id"]

        payload = {
            "model": model,
            "store": False,
            "stream": True,
            "instructions": instructions or "You are a helpful assistant.",
            "input": [
                {
                    "role": "user",
                    "content": user_content,
                }
            ],
        }

        collected_chunks: List[str] = []
        completed_text = ""

        async with httpx.AsyncClient(timeout=120.0) as client:
            async with client.stream("POST", CODEX_RESPONSES_URL, headers=headers, json=payload) as resp:
                if resp.status_code == 401 and not force_refresh:
                    await resp.aread()
                    return await self._send_codex_request(model, instructions, user_content, force_refresh=True)

                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", errors="replace")
                    raise RuntimeError(f"OpenAI OAuth 接口返回 {resp.status_code}: {body[:300]}")

                async for line in resp.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if not data_str or data_str == "[DONE]":
                        continue
                    try:
                        event = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue

                    evt_type = event.get("type", "")
                    if evt_type == "response.output_text.delta":
                        delta = event.get("delta")
                        if isinstance(delta, str):
                            collected_chunks.append(delta)
                    elif evt_type == "response.output_text.done":
                        text = event.get("text")
                        if isinstance(text, str) and not collected_chunks:
                            completed_text = text
                    elif evt_type == "response.completed":
                        # Fallback extraction if delta chunks were empty
                        if not collected_chunks and not completed_text:
                            output = (event.get("response") or {}).get("output") or []
                            for item in output:
                                for part in item.get("content") or []:
                                    if part.get("type") in ("output_text", "text") and part.get("text"):
                                        completed_text += str(part["text"])
                    elif evt_type == "error":
                        err_msg = (event.get("error") or {}).get("message") or str(event)
                        raise RuntimeError(f"OpenAI OAuth 流式响应异常: {err_msg}")

        return "".join(collected_chunks).strip() or completed_text.strip()

    async def process_message(
        self,
        message: str,
        prompt: Optional[str] = None,
        images: Optional[List[Dict[str, str]]] = None,
        **kwargs,
    ) -> str:
        try:
            if not self.model or kwargs.get("model"):
                await self.initialize(**kwargs)

            user_content: List[Dict[str, str]] = [{"type": "input_text", "text": message}]
            if images:
                for img in images:
                    user_content.append(
                        {
                            "type": "input_image",
                            "image_url": f"data:{img['mime_type']};base64,{img['data']}",
                        }
                    )

            result = await self._send_codex_request(
                model=self.model or self.default_model,
                instructions=(prompt or "").strip() or "You are a helpful assistant.",
                user_content=user_content,
            )
            return result or "模型未能生成有效回答"
        except Exception as e:
            logger.error(f"OpenAI OAuth 调用失败: {e}", exc_info=True)
            return f"AI处理失败: {str(e)}"
