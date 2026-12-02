import base64
import hashlib
import json
import logging
import secrets
import time
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, urlencode, urlparse

import httpx

from ai.provider_store import load_store, mask_secret, save_store

logger = logging.getLogger(__name__)

# Official OpenAI Codex / ChatGPT OAuth 2.0 public client parameters
OPENAI_OAUTH_ISSUER = "https://auth.openai.com"
OPENAI_OAUTH_AUTHORIZE_URL = f"{OPENAI_OAUTH_ISSUER}/oauth/authorize"
OPENAI_OAUTH_TOKEN_URL = f"{OPENAI_OAUTH_ISSUER}/oauth/token"
OPENAI_DEVICE_USERCODE_URL = f"{OPENAI_OAUTH_ISSUER}/api/accounts/deviceauth/usercode"
OPENAI_DEVICE_TOKEN_URL = f"{OPENAI_OAUTH_ISSUER}/api/accounts/deviceauth/token"
OPENAI_DEVICE_VERIFICATION_URL = f"{OPENAI_OAUTH_ISSUER}/codex/device"
OPENAI_DEVICE_CALLBACK_URI = f"{OPENAI_OAUTH_ISSUER}/deviceauth/callback"
OPENAI_DEFAULT_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann"
OPENAI_DEFAULT_REDIRECT_URI = "http://localhost:1455/auth/callback"
OPENAI_DEFAULT_SCOPES = "openid profile email offline_access"

# Ephemeral in-memory PKCE sessions: state -> {code_verifier, redirect_uri, client_id, created_at}
_PKCE_SESSIONS: Dict[str, Dict[str, Any]] = {}
_PKCE_TTL_SECONDS = 900


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _decode_jwt_payload(token: str) -> Dict[str, Any]:
    """Decode JWT payload without signature verification to read standard OIDC/account claims."""
    if not token or token.count(".") < 2:
        return {}
    try:
        payload_b64 = token.split(".")[1]
        padding = "=" * (-len(payload_b64) % 4)
        raw = base64.urlsafe_b64decode(payload_b64 + padding)
        data = json.loads(raw.decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _extract_account_metadata(access_token: str, id_token: str = "", explicit_account_id: str = "") -> Dict[str, Any]:
    access_claims = _decode_jwt_payload(access_token)
    id_claims = _decode_jwt_payload(id_token)

    auth_claim = (
        access_claims.get("https://api.openai.com/auth")
        or id_claims.get("https://api.openai.com/auth")
        or {}
    )
    if not isinstance(auth_claim, dict):
        auth_claim = {}

    profile_claim = (
        access_claims.get("https://api.openai.com/profile")
        or id_claims.get("https://api.openai.com/profile")
        or {}
    )
    if not isinstance(profile_claim, dict):
        profile_claim = {}

    account_id = (
        (explicit_account_id or "").strip()
        or str(auth_claim.get("chatgpt_account_id") or "").strip()
        or str(access_claims.get("chatgpt_account_id") or "").strip()
    )
    email = (
        str(profile_claim.get("email") or "").strip()
        or str(id_claims.get("email") or "").strip()
        or str(access_claims.get("email") or "").strip()
    )
    plan_type = str(auth_claim.get("chatgpt_plan_type") or "").strip()
    exp = access_claims.get("exp")
    expires_at = int(exp) if isinstance(exp, (int, float)) else 0

    return {
        "account_id": account_id,
        "email": email,
        "plan_type": plan_type,
        "expires_at": expires_at,
    }


def _cleanup_pkce_sessions() -> None:
    now = time.time()
    expired = [st for st, info in _PKCE_SESSIONS.items() if now - info["created_at"] > _PKCE_TTL_SECONDS]
    for st in expired:
        _PKCE_SESSIONS.pop(st, None)


def _save_oauth_tokens(
    access_token: str,
    refresh_token: str = "",
    id_token: str = "",
    expires_in: Optional[int] = None,
    account_id: str = "",
    client_id: str = OPENAI_DEFAULT_CLIENT_ID,
    login_method: str = "oauth",
    enable_on_openai_provider: bool = True,
) -> Dict[str, Any]:
    meta = _extract_account_metadata(access_token, id_token, account_id)
    now = int(time.time())
    expires_at = meta["expires_at"] or (now + int(expires_in) if expires_in else now + 3600)

    store = load_store()
    prev = store.get("openai_oauth") or {}
    record = {
        "access_token": access_token.strip(),
        "refresh_token": (refresh_token or prev.get("refresh_token") or "").strip(),
        "id_token": (id_token or prev.get("id_token") or "").strip(),
        "account_id": meta["account_id"] or prev.get("account_id") or "",
        "email": meta["email"] or prev.get("email") or "",
        "plan_type": meta["plan_type"] or prev.get("plan_type") or "",
        "client_id": (client_id or prev.get("client_id") or OPENAI_DEFAULT_CLIENT_ID).strip(),
        "expires_at": expires_at,
        "login_method": login_method,
        "updated_at": now,
    }
    store["openai_oauth"] = record

    # Optionally mark openai_oauth enabled (and set openai provider to oauth if user had no API key)
    store.setdefault("providers", {})
    oauth_prov = dict(store["providers"].get("openai_oauth", {}))
    oauth_prov["enabled"] = True
    oauth_prov["auth_mode"] = "oauth"
    oauth_prov["updated_at"] = now
    store["providers"]["openai_oauth"] = oauth_prov

    if enable_on_openai_provider:
        openai_prov = dict(store["providers"].get("openai", {}))
        if not openai_prov.get("api_key"):
            openai_prov["auth_mode"] = "oauth"
            openai_prov["enabled"] = True
            openai_prov["updated_at"] = now
            store["providers"]["openai"] = openai_prov

    save_store(store)
    return get_oauth_status()


def get_oauth_status() -> Dict[str, Any]:
    store = load_store()
    data = store.get("openai_oauth") or {}
    access_token = (data.get("access_token") or "").strip()
    if not access_token:
        return {
            "connected": False,
            "email": "",
            "account_id": "",
            "plan_type": "",
            "has_refresh_token": False,
            "expires_at": 0,
            "is_expired": False,
            "login_method": "",
            "token_masked": "",
            "updated_at": 0,
        }

    expires_at = int(data.get("expires_at") or 0)
    now = int(time.time())
    return {
        "connected": True,
        "email": data.get("email") or "",
        "account_id": data.get("account_id") or "",
        "plan_type": data.get("plan_type") or "",
        "has_refresh_token": bool((data.get("refresh_token") or "").strip()),
        "expires_at": expires_at,
        "is_expired": bool(expires_at and expires_at <= now),
        "login_method": data.get("login_method") or "oauth",
        "token_masked": mask_secret(access_token),
        "updated_at": int(data.get("updated_at") or 0),
    }


def clear_oauth_tokens() -> Dict[str, Any]:
    store = load_store()
    store["openai_oauth"] = {}
    if "openai" in store.get("providers", {}):
        if store["providers"]["openai"].get("auth_mode") == "oauth":
            store["providers"]["openai"]["auth_mode"] = "api_key"
    save_store(store)
    return get_oauth_status()


# -------------------- Flow 1: Browser OAuth 2.0 + PKCE --------------------

def start_pkce_auth(
    client_id: str = OPENAI_DEFAULT_CLIENT_ID,
    redirect_uri: str = OPENAI_DEFAULT_REDIRECT_URI,
) -> Dict[str, Any]:
    _cleanup_pkce_sessions()
    cid = (client_id or OPENAI_DEFAULT_CLIENT_ID).strip()
    redir = (redirect_uri or OPENAI_DEFAULT_REDIRECT_URI).strip()
    code_verifier = _b64url_encode(secrets.token_bytes(32))
    code_challenge = _b64url_encode(hashlib.sha256(code_verifier.encode("ascii")).digest())
    state = _b64url_encode(secrets.token_bytes(24))

    _PKCE_SESSIONS[state] = {
        "code_verifier": code_verifier,
        "redirect_uri": redir,
        "client_id": cid,
        "created_at": time.time(),
    }

    params = {
        "response_type": "code",
        "client_id": cid,
        "redirect_uri": redir,
        "scope": OPENAI_DEFAULT_SCOPES,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "state": state,
        "id_token_add_organizations": "true",
        "codex_cli_simplified_flow": "true",
        "originator": "codex_cli_rs",
    }
    authorize_url = f"{OPENAI_OAUTH_AUTHORIZE_URL}?{urlencode(params)}"
    return {
        "authorize_url": authorize_url,
        "state": state,
        "redirect_uri": redir,
        "expires_in": _PKCE_TTL_SECONDS,
    }


async def exchange_pkce_callback(callback_input: str, state: Optional[str] = None) -> Dict[str, Any]:
    _cleanup_pkce_sessions()
    raw = (callback_input or "").strip()
    if not raw:
        raise ValueError("请粘贴授权后的回调 URL 或授权码 (code)")

    code = raw
    parsed_state = (state or "").strip()

    if raw.startswith("http://") or raw.startswith("https://") or "code=" in raw:
        parsed = urlparse(raw if "://" in raw else f"http://localhost/callback?{raw.lstrip('?')}")
        qs = parse_qs(parsed.query)
        if qs.get("error"):
            err_desc = (qs.get("error_description") or qs.get("error"))[0]
            raise ValueError(f"OpenAI 授权返回错误: {err_desc}")
        if not qs.get("code"):
            raise ValueError("回调链接中未找到 code 参数，请确认粘贴完整 URL")
        code = qs["code"][0].strip()
        if qs.get("state"):
            parsed_state = qs["state"][0].strip()

    session_info = _PKCE_SESSIONS.get(parsed_state) if parsed_state else None
    if not session_info:
        # Fallback to latest active PKCE session if user pasted raw code only
        if _PKCE_SESSIONS:
            latest_state = max(_PKCE_SESSIONS.keys(), key=lambda k: _PKCE_SESSIONS[k]["created_at"])
            parsed_state = latest_state
            session_info = _PKCE_SESSIONS[latest_state]
        else:
            raise ValueError("OAuth PKCE 会话已过期或不存在，请重新点击「生成授权链接」")

    token_data = await _exchange_authorization_code(
        code=code,
        code_verifier=session_info["code_verifier"],
        redirect_uri=session_info["redirect_uri"],
        client_id=session_info["client_id"],
    )
    _PKCE_SESSIONS.pop(parsed_state, None)

    return _save_oauth_tokens(
        access_token=token_data["access_token"],
        refresh_token=token_data.get("refresh_token", ""),
        id_token=token_data.get("id_token", ""),
        expires_in=token_data.get("expires_in"),
        client_id=session_info["client_id"],
        login_method="pkce",
    )


async def _exchange_authorization_code(
    code: str,
    code_verifier: str,
    redirect_uri: str,
    client_id: str = OPENAI_DEFAULT_CLIENT_ID,
) -> Dict[str, Any]:
    form = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "client_id": client_id,
        "code_verifier": code_verifier,
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            OPENAI_OAUTH_TOKEN_URL,
            data=form,
            headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        )
    if resp.status_code >= 400:
        detail = _extract_http_error(resp)
        raise ValueError(f"换取 OpenAI OAuth Token 失败 ({resp.status_code}): {detail}")
    data = resp.json()
    if not data.get("access_token"):
        raise ValueError("OpenAI 未返回 access_token")
    return data


# -------------------- Flow 2: Device Authorization (Headless / VPS) --------------------

async def start_device_auth(client_id: str = OPENAI_DEFAULT_CLIENT_ID) -> Dict[str, Any]:
    cid = (client_id or OPENAI_DEFAULT_CLIENT_ID).strip()
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            OPENAI_DEVICE_USERCODE_URL,
            json={"client_id": cid},
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
    if resp.status_code >= 400:
        detail = _extract_http_error(resp)
        raise ValueError(f"发起设备码登录失败 ({resp.status_code}): {detail}")
    data = resp.json()
    return {
        "device_auth_id": data.get("device_auth_id") or "",
        "user_code": data.get("user_code") or data.get("usercode") or "",
        "verification_url": OPENAI_DEVICE_VERIFICATION_URL,
        "interval": int(data.get("interval") or 5),
        "expires_in": int(data.get("expires_in") or 900),
        "client_id": cid,
    }


async def poll_device_auth(
    device_auth_id: str,
    user_code: str,
    client_id: str = OPENAI_DEFAULT_CLIENT_ID,
) -> Dict[str, Any]:
    cid = (client_id or OPENAI_DEFAULT_CLIENT_ID).strip()
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            OPENAI_DEVICE_TOKEN_URL,
            json={"device_auth_id": device_auth_id, "user_code": user_code},
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )

    if resp.status_code in (403, 404):
        return {"status": "pending", "message": "等待浏览器中完成设备码确认..."}

    if resp.status_code >= 400:
        detail = _extract_http_error(resp)
        if "pending" in detail.lower():
            return {"status": "pending", "message": "等待浏览器中完成设备码确认..."}
        raise ValueError(f"设备码轮询失败 ({resp.status_code}): {detail}")

    data = resp.json()
    auth_code = data.get("authorization_code")
    code_verifier = data.get("code_verifier")
    if not auth_code or not code_verifier:
        return {"status": "pending", "message": "等待授权完成..."}

    token_data = await _exchange_authorization_code(
        code=auth_code,
        code_verifier=code_verifier,
        redirect_uri=OPENAI_DEVICE_CALLBACK_URI,
        client_id=cid,
    )
    status = _save_oauth_tokens(
        access_token=token_data["access_token"],
        refresh_token=token_data.get("refresh_token", ""),
        id_token=token_data.get("id_token", ""),
        expires_in=token_data.get("expires_in"),
        client_id=cid,
        login_method="device_code",
    )
    return {"status": "connected", "oauth": status}


# -------------------- Flow 3: Import auth.json / Manual Token --------------------

def import_oauth_credentials(
    raw_json: Optional[str] = None,
    access_token: Optional[str] = None,
    refresh_token: Optional[str] = None,
    account_id: Optional[str] = None,
) -> Dict[str, Any]:
    tok_access = (access_token or "").strip()
    tok_refresh = (refresh_token or "").strip()
    tok_id = ""
    acct_id = (account_id or "").strip()

    if raw_json and raw_json.strip():
        try:
            parsed = json.loads(raw_json.strip())
        except json.JSONDecodeError as e:
            raise ValueError(f"auth.json 格式错误: {e}")

        if not isinstance(parsed, dict):
            raise ValueError("auth.json 根节点必须为 JSON 对象")

        tokens_obj = parsed.get("tokens") if isinstance(parsed.get("tokens"), dict) else parsed
        tok_access = str(tokens_obj.get("access_token") or tok_access).strip()
        tok_refresh = str(tokens_obj.get("refresh_token") or tok_refresh).strip()
        tok_id = str(tokens_obj.get("id_token") or "").strip()
        acct_id = str(tokens_obj.get("account_id") or parsed.get("account_id") or acct_id).strip()

    if not tok_access:
        raise ValueError("未找到有效的 access_token，请检查 auth.json 内容或手动输入 Access Token")

    return _save_oauth_tokens(
        access_token=tok_access,
        refresh_token=tok_refresh,
        id_token=tok_id,
        account_id=acct_id,
        login_method="import",
    )


# -------------------- Token Refresh & Runtime Retrieval --------------------

async def refresh_oauth_token() -> Dict[str, Any]:
    store = load_store()
    data = store.get("openai_oauth") or {}
    refresh_token = (data.get("refresh_token") or "").strip()
    client_id = (data.get("client_id") or OPENAI_DEFAULT_CLIENT_ID).strip()

    if not refresh_token:
        raise ValueError("当前未保存 Refresh Token，请重新执行 OpenAI OAuth 登录")

    form = {
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
        "client_id": client_id,
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            OPENAI_OAUTH_TOKEN_URL,
            data=form,
            headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        )
    if resp.status_code >= 400:
        detail = _extract_http_error(resp)
        raise ValueError(f"刷新 OpenAI OAuth Token 失败 ({resp.status_code}): {detail}")

    token_data = resp.json()
    if not token_data.get("access_token"):
        raise ValueError("刷新成功但未返回新的 access_token")

    return _save_oauth_tokens(
        access_token=token_data["access_token"],
        refresh_token=token_data.get("refresh_token") or refresh_token,
        id_token=token_data.get("id_token") or data.get("id_token", ""),
        expires_in=token_data.get("expires_in"),
        account_id=data.get("account_id", ""),
        client_id=client_id,
        login_method=data.get("login_method") or "oauth",
        enable_on_openai_provider=False,
    )


async def get_valid_oauth_credentials(force_refresh: bool = False) -> Dict[str, str]:
    """Return fresh {access_token, account_id, email} for Codex backend calls."""
    store = load_store()
    data = store.get("openai_oauth") or {}
    access_token = (data.get("access_token") or "").strip()
    if not access_token:
        raise ValueError("尚未完成 OpenAI OAuth 登录，请先在「AI 与监控 → OpenAI OAuth」中登录")

    expires_at = int(data.get("expires_at") or 0)
    now = int(time.time())
    needs_refresh = force_refresh or (expires_at > 0 and expires_at - now < 300)

    if needs_refresh and (data.get("refresh_token") or "").strip():
        try:
            await refresh_oauth_token()
            store = load_store()
            data = store.get("openai_oauth") or {}
            access_token = (data.get("access_token") or "").strip()
        except Exception as e:
            logger.warning(f"OpenAI OAuth 自动刷新失败，尝试继续使用当前 token: {e}")

    return {
        "access_token": access_token,
        "account_id": (data.get("account_id") or "").strip(),
        "email": (data.get("email") or "").strip(),
    }


def _extract_http_error(resp: httpx.Response) -> str:
    try:
        j = resp.json()
        if isinstance(j, dict):
            return str(
                j.get("error_description")
                or (j.get("error", {}).get("message") if isinstance(j.get("error"), dict) else j.get("error"))
                or j.get("detail")
                or resp.text[:240]
            )
    except Exception:
        pass
    return resp.text[:240] or "未知错误"
