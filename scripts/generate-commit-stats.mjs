import fs from 'node:fs';
import path from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'milky-lam';
const TOKEN = process.env.PROFILE_TOKEN || process.env.GITHUB_TOKEN || '';
const OUTPUT_PATH = process.env.OUTPUT_PATH || 'dist/commit-stats.svg';

const HEADERS = {
  'User-Agent': 'milky-lam-profile-stats',
  Accept: 'application/vnd.github+json',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

/**
 * 调用 GitHub GraphQL API
 */
async function githubGraphQL(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      ...HEADERS,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

/**
 * 计算当前连击天数与最长连击天数（基于每日贡献数组）
 */
function calculateStreaks(weeks) {
  const days = weeks
    .flatMap((w) => w.contributionDays)
    .sort((a, b) => a.date.localeCompare(b.date));

  let longestStreak = 0;
  let running = 0;
  for (const day of days) {
    if (day.contributionCount > 0) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // 如果今天暂时为 0，从昨天开始回溯计算当前连击，避免刚过零点误判归零
  let currentStreak = 0;
  let idx = days.length - 1;
  if (idx >= 0 && days[idx].contributionCount === 0) {
    idx -= 1;
  }
  while (idx >= 0 && days[idx].contributionCount > 0) {
    currentStreak += 1;
    idx -= 1;
  }

  return { currentStreak, longestStreak };
}

/**
 * 通过 GraphQL 获取精准统计（GitHub Actions 默认使用）
 */
async function fetchStatsViaGraphQL(username) {
  const metaQuery = `
    query($login: String!) {
      user(login: $login) {
        createdAt
        contributionsCollection {
          contributionYears
        }
      }
    }
  `;
  const meta = await githubGraphQL(metaQuery, { login: username });
  if (!meta.user) {
    throw new Error(`User not found: ${username}`);
  }

  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const createdYear = new Date(meta.user.createdAt).getUTCFullYear();
  const years = meta.user.contributionsCollection.contributionYears?.length
    ? meta.user.contributionsCollection.contributionYears
    : [currentYear];

  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // 单次 GraphQL 请求批量拉取各年提交数 + 近 30 天提交数 + 近一年贡献日历
  const yearAliases = years
    .map(
      (y) => `
      y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") {
        totalCommitContributions
        restrictedContributionsCount
      }`
    )
    .join('\n');

  const statsQuery = `
    query($login: String!, $from30d: DateTime!, $toNow: DateTime!) {
      user(login: $login) {
        ${yearAliases}
        last30d: contributionsCollection(from: $from30d, to: $toNow) {
          totalCommitContributions
          restrictedContributionsCount
        }
        recentCalendar: contributionsCollection {
          contributionCalendar {
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
      }
    }
  `;

  const statsData = await githubGraphQL(statsQuery, {
    login: username,
    from30d: thirtyDaysAgo.toISOString(),
    toNow: now.toISOString(),
  });

  const user = statsData.user;
  let totalCommits = 0;
  let thisYearCommits = 0;

  for (const y of years) {
    const col = user[`y${y}`];
    const count = (col?.totalCommitContributions || 0) + (col?.restrictedContributionsCount || 0);
    totalCommits += count;
    if (y === currentYear) {
      thisYearCommits = count;
    }
  }

  const last30DaysCommits =
    (user.last30d?.totalCommitContributions || 0) +
    (user.last30d?.restrictedContributionsCount || 0);

  const weeks = user.recentCalendar?.contributionCalendar?.weeks || [];
  const { currentStreak, longestStreak } = calculateStreaks(weeks);

  return {
    username,
    createdYear,
    currentYear,
    totalCommits,
    thisYearCommits,
    last30DaysCommits,
    currentStreak,
    longestStreak,
    syncedDate: now.toISOString().slice(0, 10),
  };
}

/**
 * 本地无 Token 时的公开 REST API 降级方案（仅用于本地预览）
 */
async function fetchStatsViaPublicREST(username) {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const yearStart = `${currentYear}-01-01`;
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const searchHeaders = {
    ...HEADERS,
    Accept: 'application/vnd.github.cloak-preview+json',
  };

  const [userRes, totalRes, yearRes, recentRes, eventsRes] = await Promise.all([
    fetch(`https://api.github.com/users/${username}`, { headers: HEADERS }),
    fetch(`https://api.github.com/search/commits?q=author:${username}`, {
      headers: searchHeaders,
    }),
    fetch(
      `https://api.github.com/search/commits?q=author:${username}+committer-date:>=${yearStart}`,
      { headers: searchHeaders }
    ),
    fetch(
      `https://api.github.com/search/commits?q=author:${username}+committer-date:>=${thirtyDaysAgo}`,
      { headers: searchHeaders }
    ),
    fetch(`https://api.github.com/users/${username}/events/public?per_page=100`, {
      headers: HEADERS,
    }),
  ]);

  const user = userRes.ok ? await userRes.json() : {};
  const totalJson = totalRes.ok ? await totalRes.json() : {};
  const yearJson = yearRes.ok ? await yearRes.json() : {};
  const recentJson = recentRes.ok ? await recentRes.json() : {};
  const events = eventsRes.ok ? await eventsRes.json() : [];

  const createdYear = user.created_at
    ? new Date(user.created_at).getUTCFullYear()
    : currentYear;

  // 从近期公开事件中粗略计算活跃天数作为本地预览参考
  const activeDates = new Set(
    (Array.isArray(events) ? events : [])
      .filter((e) => e.type === 'PushEvent')
      .map((e) => e.created_at?.slice(0, 10))
      .filter(Boolean)
  );
  const sortedDates = [...activeDates].sort();
  let longestStreak = 0;
  let running = 0;
  for (let i = 0; i < sortedDates.length; i += 1) {
    if (i === 0) {
      running = 1;
    } else {
      const prev = new Date(sortedDates[i - 1]);
      const curr = new Date(sortedDates[i]);
      const diffDays = Math.round((curr - prev) / (24 * 60 * 60 * 1000));
      running = diffDays === 1 ? running + 1 : 1;
    }
    if (running > longestStreak) longestStreak = running;
  }

  let currentStreak = 0;
  const cursor = new Date(now.toISOString().slice(0, 10));
  if (!activeDates.has(cursor.toISOString().slice(0, 10))) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (activeDates.has(cursor.toISOString().slice(0, 10))) {
    currentStreak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  return {
    username,
    createdYear,
    currentYear,
    totalCommits: totalJson.total_count ?? 0,
    thisYearCommits: yearJson.total_count ?? 0,
    last30DaysCommits: recentJson.total_count ?? 0,
    currentStreak,
    longestStreak,
    syncedDate: now.toISOString().slice(0, 10),
  };
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * 渲染黑客终端绿 CRT 风格 Commit 统计 SVG（宽度 854，与头尾组件对齐）
 */
function renderSvg(stats) {
  const font = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  const cards = [
    {
      label: 'TOTAL COMMITS',
      value: formatNumber(stats.totalCommits),
      sub: `SINCE ${stats.createdYear}`,
      cx: 118,
    },
    {
      label: 'THIS YEAR',
      value: formatNumber(stats.thisYearCommits),
      sub: `${stats.currentYear} YTD`,
      cx: 324,
    },
    {
      label: 'LAST 30 DAYS',
      value: formatNumber(stats.last30DaysCommits),
      sub: 'RECENT PULSE',
      cx: 530,
    },
    {
      label: 'ACTIVE STREAK',
      value: `${stats.currentStreak}d`,
      sub: `BEST: ${stats.longestStreak}d`,
      cx: 736,
    },
  ];

  const dividers = [221, 427, 633]
    .map(
      (x) =>
        `    <line x1="${x}" y1="48" x2="${x}" y2="128" stroke="#22c55e" stroke-opacity="0.2" stroke-width="1"/>`
    )
    .join('\n');

  const columns = cards
    .map(
      (c, i) => `    <!-- 指标 ${i + 1}: ${c.label} -->
    <text x="${c.cx}" y="62" fill="#86efac" font-family="${font}" font-size="11" letter-spacing="1.2" text-anchor="middle" opacity="0.72">${escapeXml(c.label)}</text>
    <text x="${c.cx}" y="102" fill="#4ade80" font-family="${font}" font-size="32" font-weight="700" text-anchor="middle"${i === 0 ? ' filter="url(#glowG)"' : ''}>${escapeXml(c.value)}</text>
    <text x="${c.cx}" y="124" fill="#22c55e" font-family="${font}" font-size="11" letter-spacing="0.8" text-anchor="middle" opacity="0.78">${escapeXml(c.sub)}</text>`
    )
    .join('\n\n');

  return `<svg viewBox="0 0 854 148" width="854" height="148" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="2" fill="#000000" fill-opacity="0.22"/>
    </pattern>
    <filter id="glowG">
      <feGaussianBlur stdDeviation="2.5" result="b"/>
      <feMerge>
        <feMergeNode in="b"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <clipPath id="roundClip">
      <rect width="854" height="148" rx="12"/>
    </clipPath>
  </defs>

  <g clip-path="url(#roundClip)">
    <rect width="854" height="148" fill="#070d0a"/>

    <!-- 顶部终端命令栏 -->
    <rect width="854" height="28" fill="#0f1a14"/>
    <text x="20" y="18" fill="#22c55e" font-family="${font}" font-size="12" opacity="0.9">$ git log --stat --author="${escapeXml(stats.username)}"</text>
    <circle cx="680" cy="14" r="3.5" fill="#39d353">
      <animate attributeName="opacity" values="1;0.3;1" dur="2s" repeatCount="indefinite"/>
    </circle>
    <text x="834" y="18" fill="#86efac" font-family="${font}" font-size="11" text-anchor="end" opacity="0.65">SYNCED ${escapeXml(stats.syncedDate)} UTC</text>

    <!-- 四列核心 Commit 统计 -->
${dividers}

${columns}

    <!-- CRT 扫描线与外框 -->
    <rect width="854" height="148" fill="url(#scan)"/>
    <rect x="0.75" y="0.75" width="852.5" height="146.5" rx="11.5" fill="none" stroke="#22c55e" stroke-opacity="0.35" stroke-width="1.5"/>
  </g>
</svg>
`;
}

async function main() {
  const stats = TOKEN
    ? await fetchStatsViaGraphQL(USERNAME)
    : await fetchStatsViaPublicREST(USERNAME);

  const svg = renderSvg(stats);
  const absOut = path.resolve(OUTPUT_PATH);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, svg, 'utf8');

  console.log(
    `[commit-stats] Generated ${absOut} (${TOKEN ? 'GraphQL' : 'Public REST'}):`,
    JSON.stringify(stats)
  );
}

main().catch((err) => {
  console.error('[commit-stats] Failed:', err);
  process.exit(1);
});
