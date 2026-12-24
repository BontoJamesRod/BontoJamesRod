// Pure functions: no network, no DOM. Shared by the page and the tests.
(function (root) {
  'use strict';

  const TIER_NAMES = ['First', 'Bronze', 'Silver', 'Gold'];

  // GitHub publishes no official list. These numbers come from community records.
  const BADGES = [
    { id: 'pull', name: 'Pull Shark', how: 'Get pull requests merged', tiers: [2, 16, 128, 1024],
      unit: ['merged pull request', 'merged pull requests'], effort: 1,
      note: 'Public only; private merges can count too',
      tip: 'Pick an issue from the list below, or use pull requests for real changes in your own projects.' },
    { id: 'pair', name: 'Pair Extraordinaire', how: 'Co-author commits in merged pull requests', tiers: [1, 10, 24, 48],
      unit: ['co-authored commit', 'co-authored commits'], effort: 1.5, rough: true,
      note: 'Rough: counts commits, not pull requests',
      tip: 'Build something with a friend and credit them with a Co-authored-by line in the commit.' },
    { id: 'galaxy', name: 'Galaxy Brain', how: 'Have your answers accepted in Discussions', tiers: [2, 8, 16, 32],
      unit: ['accepted answer', 'accepted answers'], effort: 2, manual: true,
      tip: 'Answer questions in the Discussions tab of a project you already know well.' },
    { id: 'star', name: 'Starstruck', how: 'Own a repository that people star', tiers: [16, 128, 512, 4096],
      unit: ['star on your top repository', 'stars on your top repository'], effort: 2,
      tip: 'Give your best project a clear README and a demo, then share it where its users are.' },
    { id: 'quick', name: 'Quickdraw', how: 'Close an issue or pull request within 5 minutes of opening it', tiers: [1],
      unit: ['fast close', 'fast closes'], effort: 0.5, oneOff: true,
      tip: 'Next time you log a small task in your own project and fix it right away, close it within 5 minutes.' },
    { id: 'yolo', name: 'YOLO', how: 'Merge your own pull request without a review', tiers: [1],
      unit: ['unreviewed merge', 'unreviewed merges'], effort: 0.5, oneOff: true,
      tip: 'Open a pull request for your next change in your own project, then merge it yourself.' },
  ];

  const validUser = (s) => /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(s);

  function progress(badge, count) {
    const reached = badge.tiers.filter((t) => count >= t).length;
    const next = reached < badge.tiers.length ? badge.tiers[reached] : null;
    const fills = badge.tiers.map((t, i) => {
      const from = i ? badge.tiers[i - 1] : 0;
      return Math.max(0, Math.min(1, (count - from) / (t - from)));
    });
    return { reached, next, left: next === null ? 0 : next - count, fills,
      tier: reached ? (badge.oneOff ? 'Likely earned' : TIER_NAMES[reached - 1]) : null,
      nextName: next === null ? null : TIER_NAMES[reached] };
  }

  // Least remaining effort wins. Badges with no reading are skipped, never treated as zero.
  function easiest(counts) {
    let best = null;
    for (const badge of BADGES) {
      const count = counts[badge.id];
      if (typeof count !== 'number') continue;
      const p = progress(badge, count);
      if (p.next === null) continue;
      const cost = p.left * badge.effort;
      if (!best || cost < best.cost) best = { badge, p, cost };
    }
    return best;
  }

  const FIVE_MINUTES = 5 * 60 * 1000;
  // Merging fast does not earn Quickdraw, so merged pull requests are left out.
  const fastCloses = (items) => items.filter((i) => i.closed_at && !(i.pull_request && i.pull_request.merged_at) &&
    new Date(i.closed_at) - new Date(i.created_at) <= FIVE_MINUTES);

  function topLanguages(repos) {
    const n = {};
    for (const r of repos) if (r.language) n[r.language] = (n[r.language] || 0) + 1;
    return Object.keys(n).sort((a, b) => n[b] - n[a]);
  }

  // One snapshot per day, newest last. A failed reading keeps that day's earlier value.
  function addSnapshot(history, day, counts) {
    const old = history.find((h) => h.day === day);
    const merged = { ...(old ? old.counts : {}) };
    for (const [k, v] of Object.entries(counts)) if (typeof v === 'number') merged[k] = v;
    return [...history.filter((h) => h.day !== day), { day, counts: merged }].slice(-60);
  }
  // Latest earlier-day value for one badge, with the change since then.
  function change(history, day, id, count) {
    const past = history.filter((h) => h.day < day && typeof h.counts[id] === 'number').pop();
    return past && typeof count === 'number' && count !== past.counts[id] ? { by: count - past.counts[id], day: past.day } : null;
  }

  // Newest issue per project, biggest projects first. Unknown sizes go last.
  function rankIssues(issues, stars, max = 10) {
    const seen = new Set();
    return issues.map((i) => ({ issue: i, repo: i.repository_url.split('/repos/')[1] }))
      .filter((x) => !seen.has(x.repo) && seen.add(x.repo))
      .map((x) => ({ ...x, stars: stars[x.repo.toLowerCase()] ?? null }))
      .sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1))
      .slice(0, max);
  }

  // Reads the badges a public profile page shows. Null means none were found,
  // which also happens when someone hides them, so callers fall back to estimates.
  const SLUGS = { pull: 'pull-shark', pair: 'pair-extraordinaire', galaxy: 'galaxy-brain', star: 'starstruck', quick: 'quickdraw', yolo: 'yolo' };
  function earnedFromProfile(html) {
    const found = {};
    for (const a of html.match(/<a\b[^>]*achievement=[\s\S]*?<\/a>/g) || []) {
      const slug = a.match(/achievement=([a-z-]+)/)[1];
      const badge = BADGES.find((b) => SLUGS[b.id] === slug);
      if (!badge) continue;
      const x = a.replace(/<[^>]*>/g, ' ').match(/\bx(\d)\b/);
      const tier = Math.max(1, Math.min(badge.tiers.length, x ? Number(x[1]) : 1));
      found[badge.id] = Math.max(found[badge.id] || 0, tier);
    }
    return Object.keys(found).length ? found : null;
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fmt = (n) => n.toLocaleString('en-US');

  // A standalone file cannot read the page's tokens, so it carries its own colours.
  // `earned` is optional: badge id to the tier number shown on the real profile.
  function cardSvg(user, counts, date, earned = null) {
    const rows = BADGES.filter((b) => typeof counts[b.id] === 'number');
    const W = 480, top = 76, step = 34, H = top + rows.length * step + 30;
    const body = rows.map((b, i) => {
      const y = top + i * step, p = progress(b, counts[b.id]);
      const have = (earned && earned[b.id]) || 0;
      const w = 150, gap = 4, seg = (w - gap * (b.tiers.length - 1)) / b.tiers.length;
      const rail = p.fills.map((fill, k) => {
        const f = k < have ? 1 : fill;
        const x = 176 + k * (seg + gap);
        return `<rect x="${x.toFixed(1)}" y="${y - 8}" width="${seg.toFixed(1)}" height="8" rx="2" fill="#343a41"/>` +
          (f ? `<rect x="${x.toFixed(1)}" y="${y - 8}" width="${(seg * f).toFixed(1)}" height="8" rx="2" fill="#6cb8f5"/>` : '');
      }).join('');
      const label = b.oneOff ? (have ? 'Earned' : p.reached ? 'Likely earned' : 'Not yet')
        : have > p.reached ? `${TIER_NAMES[have - 1]} earned`
        : p.next === null ? `${fmt(counts[b.id])}, top tier` : `${fmt(counts[b.id])} of ${fmt(p.next)}`;
      return `<text x="24" y="${y}" fill="#eceff2" font-size="14">${esc(b.name)}</text>${rail}` +
        `<text x="456" y="${y}" fill="#c4c9cf" font-size="13" text-anchor="end">${esc(label)}</text>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Badge progress for ${esc(user)}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">` +
      `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="#0f1215" stroke="#343a41"/>` +
      `<text x="24" y="38" fill="#eceff2" font-size="18" font-weight="500">${esc(user)}</text>${body}` +
      `<text x="24" y="${H - 16}" fill="#9da3aa" font-size="12">Estimated from public GitHub data, ${esc(date)}</text></svg>`;
  }

  const api = { BADGES, TIER_NAMES, validUser, progress, easiest, fastCloses, topLanguages, addSnapshot, change, rankIssues, earnedFromProfile, cardSvg, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Badges = api;
})(globalThis);
