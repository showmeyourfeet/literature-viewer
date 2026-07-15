"""应用级配置常量。

集中暴露后端运行所需的常量：存储目录、CORS 白名单、上传与上下文上限。
所有数值常量允许通过环境变量覆盖，便于本地调试与运维注入；默认值与
设计文档「Backend Security & Deployment」一节保持一致。
"""

from __future__ import annotations

import ast
import json
import os
import re
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent
ENV_FILE = Path(os.environ.get("LV_ENV_FILE", ROOT_DIR / ".env")).expanduser().resolve()


def _load_local_env() -> None:
    """加载本地 .env：真实环境变量优先，.env 只补缺省值。"""
    # Electron points LV_ENV_FILE at its writable user-data directory. Keep the historical
    # repository paths as fallbacks so the browser development workflow remains unchanged.
    env_files = tuple(dict.fromkeys((ENV_FILE, ROOT_DIR / ".env", BACKEND_DIR / ".env")))

    try:
        from dotenv import load_dotenv
    except ImportError:
        for env_file in env_files:
            _load_env_file_fallback(env_file)
        return

    for env_file in env_files:
        load_dotenv(env_file, override=False)


def _load_env_file_fallback(path: Path) -> None:
    """极简 .env 解析兜底；生产级解析交给 python-dotenv。"""
    if not path.is_file():
        return

    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line.removeprefix("export ").strip()
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] in {"'", '"'} and value[-1] == value[0]:
            try:
                value = ast.literal_eval(value)
            except (SyntaxError, ValueError):
                value = value.strip("'\"")
        if key:
            os.environ.setdefault(key, value)


_load_local_env()


def _parse_positive_int(value: str | None, default: int) -> int:
    """安全解析正整数环境变量，非法或非正值时回退到默认值。"""
    if value is None:
        return default
    try:
        parsed = int(value)
    except ValueError:
        return default
    return parsed if parsed > 0 else default


def _parse_float_in_range(value: str | None, default: float, low: float, high: float) -> float:
    """安全解析范围内浮点数，非法时回退默认值。"""
    if value is None:
        return default
    try:
        parsed = float(value)
    except ValueError:
        return default
    return parsed if low <= parsed <= high else default


def _first_env(*names: str) -> str | None:
    """按优先级读取第一个非空环境变量。"""
    for name in names:
        value = os.environ.get(name)
        if value and value.strip():
            return value.strip()
    return None


def _parse_extra_headers(value: str | None) -> dict[str, str] | None:
    """解析 JSON 格式的额外请求头。"""
    if not value:
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, dict):
        return None
    return {str(k): str(v) for k, v in parsed.items()}


def _slug(value: str) -> str:
    """把 profile name 转成稳定、可读的 id 片段。"""
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return slug or "profile"


def _normalize_profile(raw: dict, index: int = 0) -> dict | None:
    """把 JSON/env 中的 profile 归一化为后端 snake_case 字段。"""
    name = str(raw.get("name") or raw.get("model") or f"Profile {index + 1}").strip()
    base_url = str(raw.get("base_url") or raw.get("baseUrl") or "").strip()
    api_key = str(raw.get("api_key") or raw.get("apiKey") or "").strip()
    model = str(raw.get("model") or "").strip()

    if not base_url or not api_key or not model:
        return None

    max_tokens = raw.get("max_tokens", raw.get("maxTokens"))
    try:
        max_tokens = int(max_tokens) if max_tokens not in (None, "") else None
    except (TypeError, ValueError):
        max_tokens = None

    extra_headers = raw.get("extra_headers", raw.get("extraHeaders"))
    if extra_headers is not None and not isinstance(extra_headers, dict):
        extra_headers = None

    api_type = str(raw.get("api_type") or raw.get("apiType") or "openai").strip() or "openai"
    if api_type not in ("openai", "codex"):
        api_type = "openai"

    # 候选模型列表：去重保序，并确保当前 model 一定在内。
    raw_models = raw.get("models")
    models: list[str] = []
    if isinstance(raw_models, list):
        for m in raw_models:
            candidate = str(m).strip()
            if candidate and candidate not in models:
                models.append(candidate)
    if model and model not in models:
        models.insert(0, model)

    reasoning_effort = raw.get("reasoning_effort", raw.get("reasoningEffort"))
    reasoning_effort = str(reasoning_effort).strip() if reasoning_effort else None
    reasoning_summary = raw.get("reasoning_summary", raw.get("reasoningSummary"))
    reasoning_summary = str(reasoning_summary).strip() if reasoning_summary else None
    instructions = raw.get("instructions")
    instructions = str(instructions) if instructions not in (None, "") else None

    context_window = raw.get("context_window", raw.get("contextWindow"))
    try:
        context_window = int(context_window) if context_window not in (None, "") else None
    except (TypeError, ValueError):
        context_window = None
    if context_window is not None and context_window <= 0:
        context_window = None

    return {
        "id": str(raw.get("id") or f"env-{_slug(name)}"),
        "name": name,
        "base_url": base_url,
        "api_key": api_key,
        "model": model,
        "temperature": _parse_float_in_range(str(raw.get("temperature", "")), 0.3, 0, 2),
        "max_tokens": max_tokens if max_tokens and max_tokens > 0 else None,
        "extra_headers": {str(k): str(v) for k, v in extra_headers.items()}
        if isinstance(extra_headers, dict)
        else None,
        "models": models or None,
        "api_type": api_type,
        "reasoning_effort": reasoning_effort,
        "reasoning_summary": reasoning_summary,
        "instructions": instructions,
        "context_window": context_window,
    }


def _resolve_storage_dir() -> Path:
    """解析存储根目录：优先使用 ``LV_STORAGE_DIR`` 环境变量，否则取 ``backend/storage/``。"""
    override = os.environ.get("LV_STORAGE_DIR")
    if override:
        return Path(override).expanduser().resolve()
    return (BACKEND_DIR / "storage").resolve()


def _resolve_archive_dir() -> Path:
    """解析归档目录：优先使用 ``LV_ARCHIVE_DIR`` 环境变量，否则取 ``backend/archives/``。

    归档目录存放「一键归档」生成的对话复盘笔记（Markdown），与 ``storage/``
    （PDF 与解析缓存）分开，便于用户单独翻阅 / 备份。
    """
    override = os.environ.get("LV_ARCHIVE_DIR")
    if override:
        return Path(override).expanduser().resolve()
    return (BACKEND_DIR / "archives").resolve()


def _resolve_repo_roots() -> list[Path]:
    """解析「本地仓库根目录」白名单。

    本地仓库上下文（把代码仓库作为聊天上下文）只允许读取这些根目录之下的文件，
    用于防止路径穿越读到任意系统文件。通过 ``LV_REPO_ROOTS`` 环境变量覆盖，
    以 ``os.pathsep``（Linux/macOS 为 ``:``）分隔多个根；缺省为当前用户 home 目录。
    """
    override = os.environ.get("LV_REPO_ROOTS")
    if override:
        roots: list[Path] = []
        for chunk in override.split(os.pathsep):
            chunk = chunk.strip()
            if not chunk:
                continue
            try:
                roots.append(Path(chunk).expanduser().resolve())
            except OSError:
                continue
        if roots:
            return roots
    return [Path.home().resolve()]


def _resolve_legacy_llm_profile() -> dict | None:
    """从旧版单 profile 环境变量构造 LLM profile；未配置密钥或模型时返回 None。"""
    api_key = _first_env("LV_LLM_API_KEY", "OPENAI_API_KEY")
    model = _first_env("LV_LLM_MODEL", "OPENAI_MODEL")

    if not api_key or not model:
        return None

    max_tokens_raw = _first_env("LV_LLM_MAX_TOKENS")
    max_tokens = _parse_positive_int(max_tokens_raw, 0) if max_tokens_raw else 0

    return {
        "id": "env-default",
        "name": _first_env("LV_LLM_NAME") or "Local .env",
        "base_url": _first_env("LV_LLM_BASE_URL", "OPENAI_BASE_URL")
        or "https://api.openai.com/v1",
        "api_key": api_key,
        "model": model,
        "temperature": _parse_float_in_range(_first_env("LV_LLM_TEMPERATURE"), 0.3, 0, 2),
        "max_tokens": max_tokens or None,
        "extra_headers": _parse_extra_headers(_first_env("LV_LLM_EXTRA_HEADERS")),
    }


def _ensure_unique_profile_ids(profiles: list[dict]) -> list[dict]:
    """保证每个 profile 的 id 唯一，保持顺序，且不丢任何 profile。

    历史数据里可能出现「多个 profile 共用同一个 id」的情况（例如用户在 .env 里
    复制粘贴出一条变体却忘了改 id：同 id 的 openai 版与 codex 版）。它们其实是
    用户想保留的不同 profile，因此这里**不合并**，而是给后出现的同 id 行追加
    ``-2`` / ``-3`` … 后缀，拆成各自独立的 profile（前端用 id 作 React key，
    重复 id 会引发渲染错乱）。
    """
    seen: dict[str, int] = {}
    result: list[dict] = []
    for p in profiles:
        pid = p["id"]
        if pid not in seen:
            seen[pid] = 1
            result.append(p)
        else:
            seen[pid] += 1
            new_id = f"{pid}-{seen[pid]}"
            while new_id in seen:
                seen[pid] += 1
                new_id = f"{pid}-{seen[pid]}"
            seen[new_id] = 1
            result.append({**p, "id": new_id})
    return result


def get_default_llm_profiles() -> tuple[list[dict], str | None]:
    """读取本地默认 LLM profiles；JSON 多 profile 优先，旧版单 profile 兜底。"""
    profiles_json = _first_env("LV_LLM_PROFILES_JSON")
    profiles: list[dict] = []

    if profiles_json:
        try:
            parsed = json.loads(profiles_json)
        except json.JSONDecodeError:
            parsed = None

        raw_profiles = parsed.get("profiles") if isinstance(parsed, dict) else parsed
        if isinstance(raw_profiles, list):
            for index, raw in enumerate(raw_profiles):
                if isinstance(raw, dict):
                    profile = _normalize_profile(raw, index)
                    if profile:
                        profiles.append(profile)

    # 历史数据自愈：把共用同一 id 的多条 profile 拆成唯一 id（不丢 profile），
    # 避免前端 React key 冲突与「刷新后被同 id 的陈旧行覆盖」。
    profiles = _ensure_unique_profile_ids(profiles)

    if not profiles:
        legacy_profile = _resolve_legacy_llm_profile()
        if legacy_profile:
            profiles.append(legacy_profile)

    active_profile_id = _first_env("LV_LLM_ACTIVE_PROFILE_ID")
    if active_profile_id and any(p["id"] == active_profile_id for p in profiles):
        return profiles, active_profile_id
    return profiles, profiles[0]["id"] if profiles else None


def _dump_profiles_json(profiles: list[dict]) -> str:
    """把 profiles 序列化为多行缩进 JSON：每个字段独占一行，便于在 .env 里查看/比对。

    ``separators=(",", ":")`` 去掉冒号后的空格，与缩进配合得到「字段逐行、紧凑分隔」
    的排版；解析仍由 python-dotenv 负责，缩进/换行不影响取值。
    """
    return json.dumps(profiles, ensure_ascii=False, indent=2, separators=(",", ":"))


# 仅含「裸 token」字符（id、数字等）的值无需加引号。
_BARE_ENV_VALUE_RE = re.compile(r"^[A-Za-z0-9_.\-]+$")


def _quote_env_value(value: str) -> str:
    """把值编码成 python-dotenv 可读的 .env 片段。

    - 纯简单字符（如 profile id）直接裸写，不加引号；
    - 其余优先用**单引号**包裹：免去 JSON 双引号的 ``\\"`` 转义，且天然支持多行；
    - 万一值里含单引号，回退到 ``json.dumps``（双引号转义、单行）以保证可解析。

    说明：多行值依赖 python-dotenv 解析（本项目经 ``uvicorn[standard]`` 必装），
    ``_load_env_file_fallback`` 那条逐行兜底路径只在 dotenv 缺席时触发，不支持多行。
    """
    if _BARE_ENV_VALUE_RE.match(value):
        return value
    if "'" not in value:
        return f"'{value}'"
    return json.dumps(value, ensure_ascii=False)


def _value_open_quote(value_part: str) -> str | None:
    """若 value 以引号开头且本行未闭合，返回该引号字符（多行值）；否则返回 None。"""
    v = value_part.lstrip()
    if not v or v[0] not in {"'", '"'}:
        return None
    quote = v[0]
    i = 1
    while i < len(v):
        ch = v[i]
        if quote == '"' and ch == "\\":
            i += 2
            continue
        if ch == quote:
            return None
        i += 1
    return quote


def _line_closes_quote(line: str, quote: str) -> bool:
    """续行中是否出现闭合引号。"""
    i = 0
    while i < len(line):
        ch = line[i]
        if quote == '"' and ch == "\\":
            i += 2
            continue
        if ch == quote:
            return True
        i += 1
    return False


def _write_env_values(values: dict[str, str]) -> None:
    """原地更新 .env 中的若干 key；不存在则追加到文件末尾。

    支持「跨多行的引号值」：替换某个 key 时，会连同其续行（直到引号闭合）一并替换，
    避免只改首行而把后续行变成游离垃圾。
    """
    ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
    written: set[str] = set()
    next_lines: list[str] = []

    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        candidate = stripped.removeprefix("export ").strip()
        key = candidate.split("=", 1)[0].strip() if "=" in candidate else ""
        if key:
            # 跳过该 key 的所有续行（多行引号值），避免遗留游离片段。
            value_part = candidate.split("=", 1)[1]
            open_quote = _value_open_quote(value_part)
            while open_quote is not None and i + 1 < len(lines):
                i += 1
                if _line_closes_quote(lines[i], open_quote):
                    open_quote = None
        if key in values:
            next_lines.append(f"{key}={_quote_env_value(values[key])}")
            written.add(key)
        else:
            next_lines.append(line)
        i += 1

    missing = [key for key in values if key not in written]
    if missing and next_lines and next_lines[-1].strip():
        next_lines.append("")
    if missing:
        next_lines.append("# Literature Viewer model profiles")
        for key in missing:
            next_lines.append(f"{key}={_quote_env_value(values[key])}")

    ENV_FILE.write_text("\n".join(next_lines).rstrip() + "\n", encoding="utf-8")
    for key, value in values.items():
        os.environ[key] = value


def upsert_default_llm_profile(profile: dict) -> tuple[list[dict], str | None]:
    """覆写/追加 profile，并回写到本地 .env。

    匹配优先级：先按 ``id`` 命中（前端 profile 自带稳定 id），命中不到再按
    ``name``（忽略大小写）兜底，最后才追加。这样改了 name 或 model 也不会产生
    同 id 的重复行。
    """
    normalized = _normalize_profile(profile)
    if normalized is None:
        raise ValueError("Incomplete LLM profile")

    profiles, active_profile_id = get_default_llm_profiles()
    normalized_name = normalized["name"].strip().lower()

    existing_index = next(
        (i for i, p in enumerate(profiles) if p["id"] == normalized["id"]),
        -1,
    )
    if existing_index < 0:
        existing_index = next(
            (i for i, p in enumerate(profiles) if p["name"].strip().lower() == normalized_name),
            -1,
        )

    if existing_index >= 0:
        previous_id = profiles[existing_index]["id"]
        profiles[existing_index] = normalized
        if active_profile_id == previous_id:
            active_profile_id = normalized["id"]
    else:
        profiles.append(normalized)

    active_profile_id = active_profile_id or normalized["id"]
    _write_env_values(
        {
            "LV_LLM_PROFILES_JSON": _dump_profiles_json(profiles),
            "LV_LLM_ACTIVE_PROFILE_ID": active_profile_id,
        }
    )
    return profiles, active_profile_id


def set_default_llm_active_profile(profile_id: str | None) -> tuple[list[dict], str | None]:
    """把当前 profile id 写入 .env；id 不存在时保持原值。"""
    profiles, active_profile_id = get_default_llm_profiles()
    if profile_id and any(p["id"] == profile_id for p in profiles):
        active_profile_id = profile_id
        _write_env_values({"LV_LLM_ACTIVE_PROFILE_ID": profile_id})
    return profiles, active_profile_id


def delete_default_llm_profile(profile_id: str) -> tuple[list[dict], str | None]:
    """从 .env profiles 中删除指定 id；不存在则 no-op。"""
    profiles, active_profile_id = get_default_llm_profiles()
    next_profiles = [p for p in profiles if p["id"] != profile_id]
    if len(next_profiles) == len(profiles):
        return profiles, active_profile_id

    if active_profile_id == profile_id:
        active_profile_id = next_profiles[0]["id"] if next_profiles else None

    _write_env_values(
        {
            "LV_LLM_PROFILES_JSON": _dump_profiles_json(next_profiles),
            "LV_LLM_ACTIVE_PROFILE_ID": active_profile_id or "",
        }
    )
    return next_profiles, active_profile_id


#: 存储根目录（绝对路径），用于持久化 PDF 二进制与解析缓存。
STORAGE_DIR: Path = _resolve_storage_dir()
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

#: 归档目录（绝对路径），存放「一键归档」生成的对话复盘 Markdown。
ARCHIVE_DIR: Path = _resolve_archive_dir()
ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)

#: CORS 允许的来源白名单：仅本地开发服务器。
CORS_ALLOWED_ORIGINS: list[str] = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    # A packaged Electron renderer is loaded from file:// and therefore sends Origin: null.
    "null",
]

#: 单文件上传体积上限（MB）。
MAX_UPLOAD_MB: int = _parse_positive_int(os.environ.get("LV_MAX_UPLOAD_MB"), 100)

#: 上下文拼装时允许的最大 token 估算值。
#: 默认 1M：覆盖 DeepSeek-V4 / Gemini 等 1M 上下文模型；本地小模型可通过
#: ``LV_MAX_CONTEXT_TOKENS`` 调小。
MAX_CONTEXT_TOKENS: int = _parse_positive_int(
    os.environ.get("LV_MAX_CONTEXT_TOKENS"), 1_000_000
)

#: 本地仓库上下文允许读取的根目录白名单（绝对路径）。
#: 把本地代码仓库作为聊天上下文时，只放行这些目录之下的文件，防止路径穿越。
#: 通过 ``LV_REPO_ROOTS`` 覆盖（``os.pathsep`` 分隔）；缺省为当前用户 home 目录。
REPO_ROOTS: list[Path] = _resolve_repo_roots()

#: 从本地 .env 读取的默认 LLM profiles。前端启动时会同步这些配置。
DEFAULT_LLM_PROFILES: list[dict]
DEFAULT_LLM_ACTIVE_PROFILE_ID: str | None
DEFAULT_LLM_PROFILES, DEFAULT_LLM_ACTIVE_PROFILE_ID = get_default_llm_profiles()
DEFAULT_LLM_PROFILE: dict | None = DEFAULT_LLM_PROFILES[0] if DEFAULT_LLM_PROFILES else None
