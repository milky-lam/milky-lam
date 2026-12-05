#!/usr/bin/env python3
"""生成赛博暗黑 / 浅色自适应的 GitHub 概览与语言分布 SVG 卡片。"""

import json
import os
import urllib.request
from datetime import datetime, timezone

USERNAME = os.environ.get("GITHUB_USERNAME", "milky-lam")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
OUT_DIR = os.environ.get("OUT_DIR", "dist")

LANG_COLORS = {
    "Python": "#38bdf8",
    "Java": "#f97316",
    "JavaScript": "#facc15",
    "TypeScript": "#3b82f6",
    "HTML": "#f43f5e",
    "CSS": "#a855f7",
    "Shell": "#22c55e",
    "C++": "#ec4899",
    "Go": "#06b6d4",
    "Rust": "#fb923c",
    "Vue": "#10b981",
    "VBScript": "#8b5cf6",
    "Jupyter Notebook": "#fb7185",
}


def gh_get(path: str):
    url = f"https://api.github.com{path}"
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "milky-lam-profile-stats",
    }
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_stats():
    user = gh_get(f"/users/{USERNAME}")
    repos = gh_get(f"/users/{USERNAME}/repos?per_page=100&type=owner")

    total_stars = sum(r.get("stargazers_count", 0) for r in repos)
    total_forks = sum(r.get("forks_count", 0) for r in repos)
    own_repos = [r for r in repos if not r.get("fork")]

    lang_bytes = {}
    for repo in own_repos:
        lang_url = repo.get("languages_url", "")
        if not lang_url:
            continue
        path = lang_url.replace("https://api.github.com", "")
        try:
            langs = gh_get(path)
            for k, v in langs.items():
                lang_bytes[k] = lang_bytes.get(k, 0) + v
        except Exception:
            primary = repo.get("language")
            if primary:
                lang_bytes[primary] = lang_bytes.get(primary, 0) + 1000

    total_bytes = sum(lang_bytes.values()) or 1
    top_langs = sorted(lang_bytes.items(), key=lambda x: x[1], reverse=True)[:5]
    top_langs_pct = [
        (name, round(val * 100.0 / total_bytes, 1)) for name, val in top_langs
    ]

    created_at = user.get("created_at", "2021-11-21T00:00:00Z")[:4]
    return {
        "name": user.get("name") or USERNAME,
        "login": user.get("login") or USERNAME,
        "public_repos": user.get("public_repos", len(repos)),
        "followers": user.get("followers", 0),
        "following": user.get("following", 0),
        "total_stars": total_stars,
        "total_forks": total_forks,
        "since": created_at,
        "top_langs": top_langs_pct,
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }


def render_svg(data: dict, dark: bool = True) -> str:
    if dark:
        bg1, bg2 = "#0d1117", "#13172b"
        card_bg = "#161b2e"
        border = "#38bdf8"
        border_op = "0.35"
        title_c = "#f8fafc"
        sub_c = "#94a3b8"
        accent = "#38bdf8"
        accent2 = "#a855f7"
        track_bg = "#1e293b"
        text_c = "#e2e8f0"
        muted_c = "#64748b"
    else:
        bg1, bg2 = "#ffffff", "#f8fafc"
        card_bg = "#f1f5f9"
        border = "#6366f1"
        border_op = "0.28"
        title_c = "#0f172a"
        sub_c = "#475569"
        accent = "#4f46e5"
        accent2 = "#0ea5e9"
        track_bg = "#e2e8f0"
        text_c = "#1e293b"
        muted_c = "#64748b"

    # 左侧 4 个核心指标格子
    metrics = [
        ("PUBLIC REPOS", str(data["public_repos"]), "#38bdf8"),
        ("TOTAL STARS", str(data["total_stars"]), "#facc15"),
        ("FOLLOWERS", str(data["followers"]), "#a855f7"),
        ("MEMBER SINCE", str(data["since"]), "#22c55e"),
    ]
    metric_blocks = []
    for idx, (label, val, dot_c) in enumerate(metrics):
        col = idx % 2
        row = idx // 2
        x = 28 + col * 188
        y = 66 + row * 68
        metric_blocks.append(
            f'''
    <rect x="{x}" y="{y}" width="174" height="56" rx="10" fill="{card_bg}" stroke="{border}" stroke-opacity="0.18"/>
    <circle cx="{x + 14}" cy="{y + 18}" r="3.5" fill="{dot_c}"/>
    <text x="{x + 25}" y="{y + 22}" fill="{sub_c}" font-size="10" font-weight="600" letter-spacing="0.8">{label}</text>
    <text x="{x + 14}" y="{y + 45}" fill="{title_c}" font-size="20" font-weight="700">{val}</text>'''
        )

    # 右侧 Top Languages 进度条
    lang_rows = []
    langs = data["top_langs"] or [("Python", 60.0), ("Java", 40.0)]
    bar_w = 340
    for i, (lang, pct) in enumerate(langs):
        y = 74 + i * 26
        color = LANG_COLORS.get(lang, accent)
        fill_w = max(8, int(bar_w * min(pct, 100.0) / 100.0))
        lang_rows.append(
            f'''
    <text x="434" y="{y}" fill="{text_c}" font-size="12" font-weight="600">{lang}</text>
    <text x="774" y="{y}" fill="{sub_c}" font-size="11" font-weight="600" text-anchor="end">{pct:.1f}%</text>
    <rect x="434" y="{y + 6}" width="{bar_w}" height="6" rx="3" fill="{track_bg}"/>
    <rect x="434" y="{y + 6}" width="{fill_w}" height="6" rx="3" fill="{color}"/>'''
        )

    svg = f'''<svg width="810" height="224" viewBox="0 0 810 224" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="810" y2="224" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="{bg1}"/>
      <stop offset="100%" stop-color="{bg2}"/>
    </linearGradient>
    <linearGradient id="neonLine" x1="0" y1="0" x2="810" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="{accent2}"/>
      <stop offset="50%" stop-color="{accent}"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>

  <style>
    text {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Fira Code", monospace; }}
  </style>

  <rect x="1" y="1" width="808" height="222" rx="14" fill="url(#bgGrad)" stroke="{border}" stroke-opacity="{border_op}" stroke-width="1.5"/>
  <rect x="28" y="1" width="754" height="2.5" rx="1.25" fill="url(#neonLine)"/>

  <!-- 标题栏 -->
  <text x="28" y="34" fill="{title_c}" font-size="15" font-weight="700">⚡ GITHUB TELEMETRY · {data["name"].upper()}</text>
  <text x="28" y="50" fill="{sub_c}" font-size="11">@{data["login"]} · Auto-synced daily via GitHub Actions</text>

  <text x="434" y="34" fill="{title_c}" font-size="15" font-weight="700">🧬 TOP LANGUAGES</text>
  <text x="434" y="50" fill="{sub_c}" font-size="11">Across public original repositories</text>

  <!-- 分隔线 -->
  <line x1="412" y1="24" x2="412" y2="196" stroke="{border}" stroke-opacity="0.2" stroke-dasharray="4 4"/>

  <!-- 左侧核心指标 -->
  {"".join(metric_blocks)}

  <!-- 右侧语言分布 -->
  {"".join(lang_rows)}

  <!-- 页脚时间戳 -->
  <text x="782" y="210" fill="{muted_c}" font-size="10" text-anchor="end">LAST SYNC · {data["updated"]} UTC</text>
</svg>
'''
    return svg


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    data = fetch_stats()
    with open(os.path.join(OUT_DIR, "stats-dark.svg"), "w", encoding="utf-8") as f:
        f.write(render_svg(data, dark=True))
    with open(os.path.join(OUT_DIR, "stats-light.svg"), "w", encoding="utf-8") as f:
        f.write(render_svg(data, dark=False))
    print("Generated stats-dark.svg and stats-light.svg successfully.")


if __name__ == "__main__":
    main()
