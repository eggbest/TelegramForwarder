import json
import logging
import re
from typing import Any, Dict, List, Optional

from ai.provider_store import get_effective_default_model
from filters.base_filter import BaseFilter

logger = logging.getLogger(__name__)

MODERATION_CATEGORY_LABELS: Dict[str, str] = {
    "ads": "商业广告/软文引流",
    "spam": "垃圾灌水/刷屏信息",
    "nsfw": "色情低俗/成人内容",
    "scam": "诈骗/博彩/黑灰产",
    "politics": "政治敏感/极端言论",
    "violence": "暴力血腥/违法违规",
    "low_quality": "低质量水贴/无价值内容",
}


def parse_categories(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    return [c.strip() for c in raw.split(",") if c.strip()]


def build_moderation_prompt(categories: List[str], custom_prompt: str = "", threshold: int = 70) -> str:
    cat_desc = "、".join(MODERATION_CATEGORY_LABELS.get(c, c) for c in categories) if categories else "无特定预设类别"
    custom_section = f"\n自定义补充审查标准：\n{custom_prompt.strip()}\n" if (custom_prompt or "").strip() else ""
    return (
        "你是一名严格、客观的 Telegram 内容安全审查与智能过滤助手。\n"
        f"请分析用户提供的待转发消息，重点识别以下风险或需要过滤的类别：{cat_desc}。\n"
        f"{custom_section}"
        "请只返回一个合法的 JSON 对象（不要输出任何额外解释或 Markdown 标记），字段如下：\n"
        '{\n'
        '  "allow": true或false（是否建议放行）,\n'
        '  "score": 0到100的整数（风险/违规/广告程度，0为完全安全优质，100为确定违规/垃圾）,\n'
        '  "category": "clean" 或命中的风险类别英文代码（ads/spam/nsfw/scam/politics/violence/low_quality/custom）,\n'
        '  "reason": "不超过40字的简体中文判定理由"\n'
        '}\n'
        f"当前规则的拦截阈值为 {threshold}（score >= {threshold} 或 allow=false 将触发拦截/审查动作）。"
    )


def parse_moderation_response(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    # Strip markdown code fences if present
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.S | re.I)
    if fence_match:
        candidate = fence_match.group(1)
    else:
        brace_match = re.search(r"\{.*\}", text, flags=re.S)
        candidate = brace_match.group(0) if brace_match else text

    try:
        data = json.loads(candidate)
        score = int(max(0, min(100, int(data.get("score", 0)))))
        allow = bool(data.get("allow", score < 70))
        category = str(data.get("category", "clean" if allow else "custom")).strip() or "clean"
        reason = str(data.get("reason", "")).strip() or ("内容合规" if allow else "命中 AI 审查规则")
        return {
            "allow": allow,
            "score": score,
            "category": category,
            "reason": reason[:200],
        }
    except Exception:
        lowered = text.lower()
        looks_blocked = any(tok in lowered for tok in ('"allow": false', '"allow":false', "拦截", "违规", "广告"))
        return {
            "allow": not looks_blocked,
            "score": 80 if looks_blocked else 15,
            "category": "custom" if looks_blocked else "clean",
            "reason": (text[:120] if text else "AI 返回非标准格式，已按文本语义解析"),
        }


async def evaluate_content_with_ai(
    message_text: str,
    model_name: Optional[str],
    categories: List[str],
    custom_prompt: str = "",
    threshold: int = 70,
) -> Dict[str, Any]:
    """调用现有 AI Provider 执行结构化内容审查"""
    from ai import get_ai_provider

    resolved_model = (model_name or "").strip() or get_effective_default_model()
    prompt = build_moderation_prompt(categories, custom_prompt, threshold)
    provider = await get_ai_provider(resolved_model)
    raw = await provider.process_message(message=message_text, prompt=prompt, model=resolved_model)
    if not raw or raw.startswith("AI处理失败"):
        raise RuntimeError(raw or f"模型 {resolved_model} 返回空响应")
    result = parse_moderation_response(raw)
    result["model"] = resolved_model
    result["triggered"] = (not result["allow"]) or (result["score"] >= threshold)
    return result


class AIModerationFilter(BaseFilter):
    """AI 内容审查与智能过滤过滤器（支持拦截 / 打标放行 / 待审队列）"""

    async def _process(self, context):
        rule = context.rule
        if not getattr(rule, "enable_ai_filter", False):
            return True

        text = (context.message_text or "").strip()
        if not text:
            return True

        model_name = (
            getattr(rule, "ai_filter_model", None)
            or getattr(rule, "ai_model", None)
            or get_effective_default_model()
        )
        categories = parse_categories(getattr(rule, "ai_filter_categories", "ads,spam,nsfw,scam"))
        custom_prompt = getattr(rule, "ai_filter_prompt", "") or ""
        threshold = int(getattr(rule, "ai_filter_threshold", 70) or 70)
        mode = (getattr(rule, "ai_filter_mode", "block") or "block").lower()
        on_error = (getattr(rule, "ai_filter_on_error", "allow") or "allow").lower()

        try:
            res = await evaluate_content_with_ai(
                message_text=text,
                model_name=model_name,
                categories=categories,
                custom_prompt=custom_prompt,
                threshold=threshold,
            )
            context.ai_score = res["score"]
            context.ai_category = res["category"]
            context.ai_reason = res["reason"]

            if not res["triggered"]:
                logger.info(
                    f"规则 #{rule.id} AI 审查通过 (score={res['score']}/{threshold}, cat={res['category']})"
                )
                return True

            cat_label = MODERATION_CATEGORY_LABELS.get(res["category"], res["category"])
            logger.info(
                f"规则 #{rule.id} 触发 AI 审查动作={mode} (score={res['score']}/{threshold}, cat={cat_label}, reason={res['reason']})"
            )

            if mode == "tag":
                tag_header = f"⚠️ [AI审查 · {cat_label} · 风险{res['score']}] {res['reason']}\n\n"
                context.message_text = tag_header + context.message_text
                context.audit_status = "tagged_ai"
                context.audit_stage = "AIModerationFilter"
                return True

            if mode == "review":
                context.should_forward = False
                context.audit_status = "pending_review"
                context.audit_stage = "AIModerationFilter"
                return False

            # Default: block
            context.should_forward = False
            context.audit_status = "blocked_ai"
            context.audit_stage = "AIModerationFilter"
            return False

        except Exception as e:
            logger.error(f"规则 #{rule.id} AI 内容审查调用失败: {e}")
            context.errors.append(f"AI内容审查错误: {e}")
            context.ai_reason = f"AI 审查异常: {e}"
            if on_error == "block":
                context.should_forward = False
                context.audit_status = "blocked_ai"
                context.audit_stage = "AIModerationFilter"
                return False
            return True
