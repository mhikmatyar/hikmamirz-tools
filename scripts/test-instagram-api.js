// Tes api/instagram.js dengan Instagram API palsu: node scripts/test-instagram-api.js
const assert = require('assert');
process.env.IG_ACCESS_TOKEN = 'fake';
process.env.PULSE_KEY = 'k';
const api = require('../api/instagram.js');

const realNow = Date.now.bind(Date);
let skew = 0;
Date.now = () => realNow() + skew;

const day = 864e5;
const media = [
  { id: 'r1', media_type: 'VIDEO', media_product_type: 'REELS', timestamp: new Date(realNow() - 1 * day).toISOString(), permalink: 'https://instagram.com/reel/r1/', caption: 'Reel', like_count: 10, comments_count: 1 },
  { id: 'f1', media_type: 'IMAGE', media_product_type: 'FEED', timestamp: new Date(realNow() - 2 * day).toISOString(), permalink: 'https://instagram.com/p/f1/', caption: 'Foto', like_count: 5, comments_count: 0 },
];

let calls = [];
let mode = 'normal'; // normal | ratelimit | expired
const err = (code, message) => ({ ok: false, status: 400, json: async () => ({ error: { code, message } }) });
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const d = (name, value) => ({ name, values: [{ value }] });

global.fetch = async (url) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/v[\d.]+/, '');
  if (path === '/me') return ok({ username: 'u', followers_count: 900, media_count: 2 });
  if (path === '/me/media') return ok({ data: media });
  const m = /^\/(\w+)\/insights$/.exec(path);
  const id = m[1];
  const metrics = u.searchParams.get('metric').split(',');
  calls.push({ id, metrics });
  const isExtra = metrics.some((x) => ['follows', 'profile_visits', 'ig_reels_avg_watch_time'].includes(x));
  if (!isExtra) return ok({ data: metrics.map((x) => d(x, { views: 1000, reach: 800, saved: 7, shares: 20 }[x])) });
  if (mode === 'expired') return err(190, 'token');
  if (mode === 'ratelimit') return err(4, 'rate');
  if (id === 'r1') return ok({ data: metrics.map((x) => d(x, { follows: 12, profile_visits: 90, ig_reels_avg_watch_time: 4560 }[x])) });
  // Foto: profile_visits tidak didukung (kode 100)
  if (metrics.includes('profile_visits')) return err(100, 'metric not supported');
  return ok({ data: metrics.map((x) => d(x, { follows: 3 }[x])) });
};

const extraCalls = (id) => calls.filter((c) => c.id === id && c.metrics.some((x) => ['follows', 'profile_visits', 'ig_reels_avg_watch_time'].includes(x)));

(async () => {
  // 1. pemuatan pertama: data dasar tetap ada, metrik tambahan terpasang
  api._reset();
  let out = await api._load();
  const r1 = out.posts.find((p) => p.url.includes('r1'));
  const f1 = out.posts.find((p) => p.url.includes('f1'));
  assert.strictEqual(r1.views, 1000);
  assert.strictEqual(r1.shares, 20);
  assert.strictEqual(r1.saves, 7);
  assert.strictEqual(r1.follows, 12);
  assert.strictEqual(r1.visits, 90);
  assert.strictEqual(r1.watch, 4.6, 'ms -> detik, satu desimal');
  assert.strictEqual(f1.follows, 3, 'metrik yang didukung tetap diambil walau profile_visits ditolak');
  assert.strictEqual(f1.visits, null);
  assert.strictEqual(f1.watch, null, 'watch time hanya untuk Reel');
  assert.ok(!extraCalls('f1').some((c) => c.metrics.includes('ig_reels_avg_watch_time')), 'Foto tidak meminta watch time');

  // 2. pemuatan kedua dalam TTL: metrik tambahan tidak diminta ulang
  calls = [];
  out = await api._load();
  assert.strictEqual(extraCalls('r1').length, 0, 'dipakai dari cache');
  assert.strictEqual(extraCalls('f1').length, 0);
  assert.strictEqual(out.posts.find((p) => p.url.includes('r1')).follows, 12, 'nilai cache tetap tampil');

  // 3. cache kedaluwarsa (> 3 jam): minta lagi, dan metrik yang pernah ditolak tidak dicoba lagi
  skew = 4 * 3600e3;
  calls = [];
  await api._load();
  assert.strictEqual(extraCalls('r1').length, 1);
  const again = extraCalls('f1');
  assert.strictEqual(again.length, 1);
  assert.deepStrictEqual(again[0].metrics, ['follows'], 'profile_visits sudah diketahui tidak didukung');
  skew = 0;

  // 4. kena batas panggilan: data dasar tetap kembali, tidak melempar
  api._reset();
  mode = 'ratelimit';
  for (let i = 0; i < 10; i++) {
    media.push({ id: `q${i}`, media_type: 'VIDEO', media_product_type: 'REELS', timestamp: new Date(realNow() - day).toISOString(), permalink: `https://instagram.com/reel/q${i}/`, caption: 'x', like_count: 0, comments_count: 0 });
  }
  calls = [];
  out = await api._load();
  assert.strictEqual(out.posts.length, 12);
  assert.ok(out.posts.every((p) => p.views === 1000), 'data dasar utuh');
  assert.ok(out.posts.every((p) => p.follows === null), 'tanpa metrik tambahan');
  const wasted = calls.filter((c) => c.metrics.includes('follows')).length;
  assert.ok(wasted <= 3, `berhenti setelah batas terdeteksi (maks. sebanyak konkurensi 3, terjadi ${wasted})`);
  media.length = 2;

  // 5. token kedaluwarsa di metrik tambahan dilempar supaya handler bisa menampilkan pesan yang benar
  api._reset();
  mode = 'expired';
  await assert.rejects(() => api._load(), (e) => e.code === 190);

  console.log('instagram api OK');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
