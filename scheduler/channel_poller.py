import asyncio
import logging
import os
import random
from typing import Dict, List, Optional, Tuple

from telethon import events
from telethon.errors import FloodWaitError
from telethon.tl import types

from models.models import Chat, ForwardRule, get_session

logger = logging.getLogger(__name__)


class ChannelPoller:
    """
    轻量级活跃源频道轮询器（与 Telethon 实时推送协同互补，零重复转发）。

    背景：Telegram 服务端对大型/广播频道经常不主动实时推送 UpdateNewChannelMessage，
    而 Telethon 默认 NO_UPDATES_TIMEOUT=900s（15~30 分钟）才拉一次 GetChannelDifference，
    导致转发延迟高达 15~30 分钟。
    本轮询器仅针对「已启用转发规则的源频道」按安全频率轻量拉取新消息，配合
    message_listener.claim_message 原子去重，将广播频道延迟降至 <= 15 秒。
    """

    def __init__(self, user_client, bot_client):
        self.user_client = user_client
        self.bot_client = bot_client
        self.enabled = os.getenv("ENABLE_CHANNEL_POLLER", "true").lower() in ("1", "true", "yes")
        try:
            self.base_interval = max(15, int(os.getenv("CHANNEL_POLL_INTERVAL", "60")))
        except ValueError:
            self.base_interval = 60

        self._task: Optional[asyncio.Task] = None
        self._running = False
        self._entity_cache: Dict[str, object] = {}
        self._last_seen_id: Dict[str, int] = {}

    async def start(self) -> None:
        if not self.enabled:
            logger.info("活跃频道低延迟轮询器已禁用 (ENABLE_CHANNEL_POLLER=false)")
            return
        if self._task and not self._task.done():
            return
        self._running = True
        self._task = asyncio.create_task(self._loop())
        logger.info(f"活跃频道低延迟轮询器已启动（基础间隔 {self.base_interval}s，含 ±20% 随机抖动）")

    def stop(self) -> None:
        self._running = False
        if self._task and not self._task.done():
            self._task.cancel()

    def _load_active_source_chats(self) -> List[Tuple[str, str]]:
        """Return unique `(telegram_chat_id, name)` for channels with at least one enabled rule."""
        session = get_session()
        try:
            rows = (
                session.query(Chat.telegram_chat_id, Chat.name)
                .join(ForwardRule, ForwardRule.source_chat_id == Chat.id)
                .filter(ForwardRule.enable_rule == True)  # noqa: E712
                .distinct()
                .all()
            )
            return [(str(cid).strip(), name or str(cid)) for cid, name in rows if cid]
        except Exception as exc:
            logger.debug(f"加载活跃源频道失败: {exc}")
            return []
        finally:
            session.close()

    async def _resolve_entity(self, raw_chat_id: str):
        cached = self._entity_cache.get(raw_chat_id)
        if cached is not None:
            return cached

        candidates = []
        s = raw_chat_id.strip()
        try:
            num = int(s)
            if num > 0:
                if s.startswith("100") and len(s) > 10:
                    candidates.append(int(f"-{s}"))
                    candidates.append(types.PeerChannel(int(s[3:])))
                candidates.append(types.PeerChannel(num))
                candidates.append(int(f"-100{num}"))
                candidates.append(num)
            else:
                candidates.append(num)
        except ValueError:
            candidates.append(s)

        for cand in candidates:
            try:
                ent = await self.user_client.get_entity(cand)
                if ent is not None:
                    self._entity_cache[raw_chat_id] = ent
                    return ent
            except Exception:
                continue
        return None

    async def _poll_channel_once(self, raw_chat_id: str, chat_name: str) -> None:
        from message_listener import handle_user_message, is_message_claimed

        entity = await self._resolve_entity(raw_chat_id)
        if entity is None:
            return

        abs_id = abs(getattr(entity, "id", 0))

        # Cold-start baseline: record current latest message ID without replaying old history
        if raw_chat_id not in self._last_seen_id:
            latest_list = await self.user_client.get_messages(entity, limit=1)
            latest_id = latest_list[0].id if latest_list else 0
            self._last_seen_id[raw_chat_id] = latest_id
            logger.info(f"[频道轮询] 初始化基准水位: {chat_name} ({raw_chat_id}) -> msg_id={latest_id}")
            return

        last_id = self._last_seen_id[raw_chat_id]
        new_msgs = await self.user_client.get_messages(entity, min_id=last_id, limit=15)
        if not new_msgs:
            return

        # Process oldest -> newest to preserve natural timeline order
        ordered = sorted(new_msgs, key=lambda m: m.id)
        self._last_seen_id[raw_chat_id] = max(last_id, ordered[-1].id)

        for msg in ordered:
            if not isinstance(msg, types.Message):
                continue
            if abs_id and is_message_claimed(abs_id, msg.id):
                continue
            # Also skip if raw_chat_id form was already claimed
            try:
                if is_message_claimed(abs(int(raw_chat_id)), msg.id):
                    continue
            except ValueError:
                pass

            evt = events.NewMessage.Event(msg)
            evt._set_client(self.user_client)
            evt._chat = entity
            evt._chat_peer = getattr(msg, "peer_id", None)
            logger.info(f"[频道轮询] 捕获新消息: {chat_name} (msg_id={msg.id})，立即进入转发链")
            await handle_user_message(evt, self.user_client, self.bot_client)

    async def _loop(self) -> None:
        # Wait briefly for initial dialogs & listeners to finish warming up
        await asyncio.sleep(4)
        while self._running:
            active_chats = self._load_active_source_chats()
            # Keep total RPC rate gentle and break fixed periodicity with random order & ±20% jitter
            cycle_interval = max(self.base_interval, len(active_chats) * 3)
            random.shuffle(active_chats)

            for raw_chat_id, chat_name in active_chats:
                if not self._running:
                    break
                try:
                    await self._poll_channel_once(raw_chat_id, chat_name)
                except FloodWaitError as fw:
                    wait_sec = min(int(getattr(fw, "seconds", 30)) + 2, 300)
                    logger.warning(f"[频道轮询] 触发 Telegram 限流，暂停 {wait_sec}s")
                    await asyncio.sleep(wait_sec)
                    break
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    logger.debug(f"[频道轮询] 轮询频道 {chat_name} ({raw_chat_id}) 跳过: {exc}")

                await asyncio.sleep(random.uniform(0.6, 1.5))

            jittered_sleep = random.uniform(cycle_interval * 0.8, cycle_interval * 1.2)
            await asyncio.sleep(jittered_sleep)
