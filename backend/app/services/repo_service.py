"""本地代码仓库上下文服务。

把本地代码仓库（或单个文件）作为聊天上下文：列出可读的文本/代码文件、
读取用户选中的文件并拼成一段带文件头的纯文本，供 ``prompt_service`` 注入为
system 消息。

**安全约束**：所有路径都必须落在 ``config.REPO_ROOTS`` 白名单之下（解析软链后
再判定），避免路径穿越读到任意系统文件。

**取舍**（保持简单）：不做完整的 ``.gitignore`` 解析，改用一份内置忽略目录集合
+ 扩展名白名单 + 单文件体积上限，对绝大多数代码仓库已足够。
"""

from __future__ import annotations

from pathlib import Path

from .. import config
from ..utils.tokens import estimate_tokens

# --- 过滤规则 ---------------------------------------------------------------

#: 遍历时整目录跳过（依赖、缓存、VCS 等噪声）。
_IGNORE_DIRS: frozenset[str] = frozenset(
    {
        ".git", ".hg", ".svn",
        "node_modules", "bower_components",
        "__pycache__", ".venv", "venv", ".env", "env",
        ".mypy_cache", ".pytest_cache", ".ruff_cache", ".cache",
        "dist", "build", "out", "target", "bin", "obj",
        ".next", ".nuxt", ".turbo", ".parcel-cache",
        ".idea", ".vscode", ".gradle", ".tox",
        "coverage", "htmlcov", ".eggs", "vendor",
        "site-packages",
    }
)

#: 允许读取的文本/代码扩展名（小写，含点）。
_TEXT_EXTS: frozenset[str] = frozenset(
    {
        ".py", ".pyi", ".ipynb",
        ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte",
        ".c", ".h", ".cc", ".cpp", ".hpp", ".cxx", ".cu", ".cuh",
        ".java", ".kt", ".kts", ".scala", ".go", ".rs", ".swift",
        ".rb", ".php", ".pl", ".lua", ".r", ".jl", ".m", ".mm",
        ".cs", ".fs", ".dart", ".ex", ".exs", ".erl", ".hs", ".clj",
        ".sh", ".bash", ".zsh", ".fish", ".ps1",
        ".sql", ".graphql", ".gql", ".proto",
        ".html", ".htm", ".css", ".scss", ".sass", ".less",
        ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini", ".cfg",
        ".xml", ".md", ".markdown", ".rst", ".txt", ".tex",
        ".env", ".gitignore", ".dockerignore", ".editorconfig",
        ".makefile", ".cmake", ".gradle", ".bazel", ".bzl",
    }
)

#: 无扩展名但常见的文本文件（按文件名整体匹配，小写）。
_TEXT_FILENAMES: frozenset[str] = frozenset(
    {
        "dockerfile", "makefile", "rakefile", "gemfile", "procfile",
        "readme", "license", "licence", "changelog", "authors",
        "cmakelists.txt", "requirements.txt", ".gitignore", ".env",
    }
)

#: 单文件读取体积上限（字节）。超过则在树里标记、读取时跳过。
MAX_FILE_BYTES: int = 256 * 1024
#: 列树时返回的文件数上限，防止超大仓库撑爆响应。
MAX_TREE_FILES: int = 4000


# --- 路径校验 ---------------------------------------------------------------


def _resolve_within_roots(raw: str) -> Path:
    """把用户给的路径解析为绝对路径，并校验它落在白名单根目录之下。

    Raises:
        ValueError: 路径为空、不存在，或不在任何 ``config.REPO_ROOTS`` 之下。
    """
    if not raw or not raw.strip():
        raise ValueError("path must be non-empty")

    try:
        resolved = Path(raw).expanduser().resolve(strict=True)
    except (OSError, RuntimeError) as e:
        raise ValueError(f"path not accessible: {raw}") from e

    for root in config.REPO_ROOTS:
        if resolved == root or root in resolved.parents:
            return resolved

    raise ValueError(
        "path is outside the allowed repo roots; "
        "set LV_REPO_ROOTS to allow it"
    )


def _is_text_file(path: Path) -> bool:
    """按扩展名 / 文件名判定是否为可读文本文件。"""
    name = path.name.lower()
    if name in _TEXT_FILENAMES:
        return True
    return path.suffix.lower() in _TEXT_EXTS


# --- 列树 -------------------------------------------------------------------


def list_files(raw_path: str) -> dict:
    """列出 ``raw_path`` 下所有可读文本文件（相对路径）。

    若 ``raw_path`` 指向单个文件，则只返回该文件。

    Returns:
        ``{"root": str, "is_file": bool, "files": [{"path": rel, "size": int}],
           "truncated": bool}``。``path`` 为相对 ``root`` 的 POSIX 风格路径；
        指向单文件时 ``root`` 为其父目录、``path`` 为文件名。
    """
    target = _resolve_within_roots(raw_path)

    if target.is_file():
        return {
            "root": str(target.parent),
            "is_file": True,
            "files": [{"path": target.name, "size": target.stat().st_size}],
            "truncated": False,
        }

    files: list[dict] = []
    truncated = False
    # 用 os.walk 风格遍历，便于就地裁剪忽略目录。
    stack: list[Path] = [target]
    while stack:
        current = stack.pop()
        try:
            entries = sorted(current.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            continue
        for entry in entries:
            if entry.is_symlink():
                continue  # 不跟随软链，避免环 / 逃逸
            if entry.is_dir():
                # 跳过忽略目录与隐藏目录（.git/.github 等），其余递归下去。
                if entry.name.lower() in _IGNORE_DIRS or entry.name.startswith("."):
                    continue
                stack.append(entry)
                continue
            if not entry.is_file() or not _is_text_file(entry):
                continue
            try:
                size = entry.stat().st_size
            except OSError:
                continue
            if size > MAX_FILE_BYTES:
                continue
            files.append(
                {"path": entry.relative_to(target).as_posix(), "size": size}
            )
            if len(files) >= MAX_TREE_FILES:
                truncated = True
                break
        if truncated:
            break

    files.sort(key=lambda f: f["path"])
    return {
        "root": str(target),
        "is_file": False,
        "files": files,
        "truncated": truncated,
    }


# --- 读取选中文件 -----------------------------------------------------------


def read_selection(root: str, rel_files: list[str], max_tokens: int) -> tuple[str, dict]:
    """读取选中的文件并拼成带文件头的纯文本，按 ``max_tokens`` 估算预算截断。

    Args:
        root: ``list_files`` 返回的 ``root``（必须仍在白名单内）。
        rel_files: 相对 ``root`` 的文件路径列表。
        max_tokens: token 预算（估算）。累计超过即停止追加后续文件。

    Returns:
        ``(text, meta)``。``meta`` 含 ``repo_files``（实际纳入的文件数）、
        ``repo_skipped``（越界/不可读跳过数）、可选 ``repo_truncated``。
    """
    base = _resolve_within_roots(root)
    included: list[str] = []
    skipped = 0
    used_tokens = 0
    truncated = False

    for rel in rel_files:
        # 逐一解析并校验，确保选中项也落在白名单内（防伪造相对路径穿越）。
        candidate = (base / rel).resolve()
        try:
            _resolve_within_roots(str(candidate))
        except ValueError:
            skipped += 1
            continue
        if not candidate.is_file() or candidate.is_symlink():
            skipped += 1
            continue
        try:
            if candidate.stat().st_size > MAX_FILE_BYTES:
                skipped += 1
                continue
            content = candidate.read_text(encoding="utf-8", errors="replace")
        except OSError:
            skipped += 1
            continue

        block = f"===== {rel} =====\n{content}\n"
        block_tokens = estimate_tokens(block)
        if used_tokens + block_tokens > max_tokens:
            truncated = True
            break
        included.append(block)
        used_tokens += block_tokens

    text = "\n".join(included)
    meta: dict = {"repo_files": len(included)}
    if skipped:
        meta["repo_skipped"] = skipped
    if truncated:
        meta["repo_truncated"] = True
    return text, meta
