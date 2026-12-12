// 每日自动更新 README.md 中的数据徽章
// 只重写 <!-- STATS:START --> 与 <!-- STATS:END --> 之间的内容
const fs = require('fs');
const path = require('path');
const { makeBadge } = require('./make-badge.js');

const USER = 'sqkl520';
const ROOT = __dirname;
const README = path.join(ROOT, 'README.md');
// 四种语言版本都带数据徽章，一起更新
const READMES = [
  README,
  path.join(ROOT, 'README.zh-CN.md'),
  path.join(ROOT, 'README.zh-TW.md'),
  path.join(ROOT, 'README.ja.md'),
];
const START = '<!-- STATS:START -->';
const END = '<!-- STATS:END -->';

const BADGES = [
  ['Star', 'star', 'f59e0b', true],
  ['Repos', 'repos', '238636', true],
  ['Followers', 'followers', '58a6ff', false],
  ['Merged PRs', 'merged_prs', '8957e5', false],
];

const BADGE_FILE = {
  star: 'star.svg',
  repos: 'repos.svg',
  followers: 'followers.svg',
  merged_prs: 'merged-prs.svg',
};

const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

// 我提过 PR 的外部仓库（定表，逐个精确统计，不依赖 search 索引）
// 新增贡献过的仓库时在这里补一行
const EXTERNAL_REPOS = [
  'nan-tang-xi-xi-owo/BackupStudio',
  'happy66dev/ServerWeb',
  'YsGqHY/BlackBoxPro',
];

// 仓库转私有后 Actions 的 GITHUB_TOKEN 取不到，用已知值兜底
const KNOWN_MERGED = {
  'happy66dev/ServerWeb': 1,
};

async function api(p) {
  const url = 'https://api.github.com' + p;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + TOKEN,
        Accept: 'application/vnd.github+json',
        'User-Agent': USER + '-profile-stats',
      },
    });
    if (res.ok) return res.json();
    // 5xx / 429 重试
    if (res.status >= 500 || res.status === 429) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    const body = (await res.text()).slice(0, 200);
    const err = new Error(`${res.status} ${res.statusText} for ${p}: ${body}`);
    err.status = res.status;
    throw err;
  }
  throw new Error(`重试耗尽: ${p}`);
}

async function fetchStats() {
  const user = await api(`/users/${USER}`);

  const repos = [];
  for (let page = 1; ; page++) {
    const batch = await api(`/users/${USER}/repos?per_page=100&page=${page}`);
    if (!batch.length) break;
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const own = repos.filter((r) => !r.fork);
  const stars = own.reduce((s, r) => s + r.stargazers_count, 0);

  // 已合并的对外 PR：逐个仓库查 PR 列表并按作者过滤，
  // 不走 search API —— GITHUB_TOKEN 在 Actions 里的搜索结果会偏少。
  // 仓库转私有后 Actions 拿不到，用 KNOWN_MERGED 兜底。
  let merged = 0;
  for (const repo of EXTERNAL_REPOS) {
    try {
      let repoCount = 0;
      for (let page = 1; ; page++) {
        const prs = await api(`/repos/${repo}/pulls?state=closed&per_page=100&page=${page}`);
        const hit = prs.filter((p) => p.merged_at && p.user && p.user.login === USER);
        repoCount += hit.length;
        if (prs.length < 100) break;
      }
      if (repoCount > 0) console.log(`  ${repo}: ${repoCount}`);
      merged += repoCount;
    } catch (e) {
      const fallback = KNOWN_MERGED[repo] || 0;
      console.log(`  ${repo}: 读取失败，采用已知值 ${fallback}`);
      merged += fallback;
    }
  }

  console.log(`stats: star=${stars} repos=${own.length} followers=${user.followers} merged_prs=${merged}`);
  return { star: stars, repos: own.length, followers: user.followers, merged_prs: merged };
}

// 数据徽章用本地生成的 SVG（badges/*.svg），不依赖 shields.io
const BADGE_DIR = path.join(ROOT, 'badges');

function buildBlock(stats) {
  let svgChanged = false;
  const imgs = BADGES.map(([label, key, color, withLogo]) => {
    const file = 'badges/' + BADGE_FILE[key];
    const val = String(stats[key]).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const svg = makeBadge(label, val, color, withLogo ? { icon: 'github' } : {});
    const svgPath = path.join(BADGE_DIR, BADGE_FILE[key]);
    const prev = fs.existsSync(svgPath) ? fs.readFileSync(svgPath, 'utf8') : '';
    if (prev !== svg) {
      fs.writeFileSync(svgPath, svg, 'utf8');
      svgChanged = true;
    }
    return `  <img alt="${label}" src="${file}">`;
  });
  return { block: '<p align="center">\n' + imgs.join('\n') + '\n</p>', svgChanged };
}

(async () => {
  const { block, svgChanged } = buildBlock(await fetchStats());
  const re = new RegExp(
    START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
      '[\\s\\S]*?' +
      END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  );

  // 各语言版本同步更新，避免数字不一致
  let changed = false;
  for (const file of READMES) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (!content.includes(START) || !content.includes(END)) {
      console.log(`${path.basename(file)} 中找不到标记块，跳过`);
      continue;
    }
    const updated = content.replace(re, `${START}\n${block}\n${END}`);
    if (updated === content) continue;
    fs.writeFileSync(file, updated, 'utf8');
    changed = true;
    console.log(`已更新 ${path.basename(file)} 数据徽章`);
  }

  if (!changed && !svgChanged) console.log('数据无变化');
  else if (svgChanged && !changed) console.log('徽章 SVG 已更新（数字变化）');
})().catch((e) => {
  console.error('失败:', e.message);
  process.exit(1);
});
