// Draws badge-progress.svg from exact counts. Needs GITHUB_TOKEN and Node 20 or newer.
// Usage: node update-card.js <username> [output.svg]
'use strict';
const fs = require('node:fs');
const { BADGES, cardSvg, earnedFromProfile, fastCloses, validUser } = require('./logic.js');

const PAIR_TOP = 48, PAIR_PAGES = 10;

async function graphql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'badge-card' },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(body.errors ? body.errors.map((e) => e.message).join('; ') : `GitHub returned ${res.status}`);
  return body.data;
}

const MAIN = `query($login: String!, $yolo: String!) {
  user(login: $login) {
    login
    merged: pullRequests(states: MERGED) { totalCount }
    answers: repositoryDiscussionComments(onlyAnswers: true) { totalCount }
    repositories(first: 1, ownerAffiliations: OWNER, privacy: PUBLIC, orderBy: {field: STARGAZERS, direction: DESC}) { nodes { stargazerCount } }
    issues(last: 100, states: CLOSED) { nodes { createdAt closedAt } }
    closedPrs: pullRequests(last: 100, states: CLOSED) { nodes { createdAt closedAt } }
  }
  yolo: search(type: ISSUE, first: 1, query: $yolo) { issueCount }
}`;

const PAIRS = `query($login: String!, $after: String) {
  user(login: $login) {
    pullRequests(states: MERGED, first: 50, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes { commits(first: 50) { nodes { commit { authors(first: 2) { totalCount } } } } }
    }
  }
}`;

async function pairCount(login) {
  let after = null, n = 0;
  for (let page = 0; page < PAIR_PAGES && n < PAIR_TOP; page++) {
    const { pullRequests: p } = (await graphql(PAIRS, { login, after })).user;
    n += p.nodes.filter((pr) => pr.commits.nodes.some((c) => c.commit.authors.totalCount > 1)).length;
    if (!p.pageInfo.hasNextPage) break;
    after = p.pageInfo.endCursor;
  }
  return Math.min(n, PAIR_TOP);
}

async function readCounts(name) {
  const d = await graphql(MAIN, { login: name, yolo: `is:pr is:merged review:none author:${name} user:${name}` });
  const u = d.user;
  const closed = [...u.issues.nodes, ...u.closedPrs.nodes].map((x) => ({ created_at: x.createdAt, closed_at: x.closedAt }));
  return { login: u.login, counts: {
    pull: u.merged.totalCount,
    pair: await pairCount(u.login),
    galaxy: u.answers.totalCount,
    star: u.repositories.nodes[0]?.stargazerCount ?? 0,
    quick: fastCloses(closed).length ? 1 : 0,
    yolo: d.yolo.issueCount ? 1 : 0,
  } };
}

async function readEarned(login) {
  try {
    const res = await fetch('https://github.com/' + login, { headers: { 'User-Agent': 'badge-card', Accept: 'text/html' } });
    return res.ok ? earnedFromProfile(await res.text()) : null;
  } catch { return null; }
}

// The date alone is not a change, so a quiet week makes no commit.
const sameCard = (a, b) => { const cut = (s) => s.replace(/public GitHub data, [^<]*/, ''); return cut(a) === cut(b); };

async function main([name, out = 'badge-progress.svg']) {
  if (!process.env.GITHUB_TOKEN) throw new Error('Set GITHUB_TOKEN first. The README shows how.');
  if (!name || !validUser(name)) throw new Error('Usage: node update-card.js <username> [output.svg]');
  const { login, counts } = await readCounts(name);
  const earned = await readEarned(login);
  // The profile is the truth for one-time badges; estimates only fill in when it cannot be read.
  if (earned) for (const b of BADGES) if (b.oneOff) counts[b.id] = earned[b.id] ? 1 : 0;
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const svg = cardSvg(login, counts, date, earned);
  if (fs.existsSync(out) && sameCard(fs.readFileSync(out, 'utf8'), svg)) return console.log('No change.');
  fs.writeFileSync(out, svg);
  console.log(`Wrote ${out}`, counts, 'on profile:', earned);
}

module.exports = { sameCard };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
