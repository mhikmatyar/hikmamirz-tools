// Tes logika Pulse (aturan topik/tool, sinyal awal, fitur caption): node scripts/test-pulse.js
// Memuat js/tools/post-analytics.js apa adanya dan menguji fungsi pencocokan serta migrasi.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const file = path.join(__dirname, '..', 'js', 'tools', 'post-analytics.js');
let src = fs.readFileSync(file, 'utf8');
const end = src.lastIndexOf('})();');
src =
  src.slice(0, end) +
  ';globalThis.__pulse={parseTopics,topicsOf,migrateRules,DEFAULT_TOPICS,DEFAULT_TOOLS,LEGACY_DEFAULTS,earlySignal,captionFeatures,recordHistory,postKey,MIN_GROUP,topicStats};' +
  src.slice(end);
const ctx = { HTUtil: { icon() {}, escapeHtml: (x) => x }, HT: { register() {} }, localStorage: {}, Intl, console };
ctx.globalThis = ctx;
vm.runInNewContext(src, ctx);
const P = ctx.__pulse;

const tags = (caption, text, fb) => [...P.topicsOf({ caption }, P.parseTopics(text), fb)];
const T = (c) => tags(c, P.DEFAULT_TOPICS, 'Lainnya');
const L = (c) => tags(c, P.DEFAULT_TOOLS, 'Tidak ada sponsor');

// Tool: mention @handle / hashtag harus terdeteksi
assert.deepStrictEqual(L('Created with @dreamina_ai #dreaminacreators'), ['Dreamina']);
assert.deepStrictEqual(L('Made with Pollo AI @pollo.ai_official'), ['Pollo AI']);
assert.deepStrictEqual(L('Made with @wizstar.ai https://wizstar.pxf.io/x #WizstarPartner'), ['Wizstar']);
assert.deepStrictEqual(L('video oiioii.ai @oiioii_ai'), ['oiioii']);
assert.deepStrictEqual(L('Created by @pippitofficial'), ['Pippit']);
assert.deepStrictEqual(L('Created using @wavespeedai_official'), ['WaveSpeed']);
assert.deepStrictEqual(L('Created by @thexelta @xelta.creators'), ['Xelta']);
assert.deepStrictEqual(L('Powered by @elevenlabs @elevencreative'), ['ElevenLabs']);
assert.deepStrictEqual(L('Created using @flovaai @flovacreatorhub'), ['Flova']);
assert.deepStrictEqual(L('Tanpa tool sama sekali'), ['Tidak ada sponsor']);
assert.deepStrictEqual(L('Cut together in CapCut'), ['Tidak ada sponsor'], 'CapCut untuk edit bukan Dreamina');

// Topik: false positive lama harus hilang
assert.ok(!T('🇮🇩 Malam ini aku cetak gol. Liverpool lolos').includes('Timnas Indonesia'), 'bendera 🇮🇩 bukan Timnas');
assert.ok(!T('FOOTBALL RAGNAROK Wirtz vs Haaland').includes('Timnas Indonesia'), 'Ragnarok bukan Timnas');
// Topik: yang sebelumnya jatuh ke Lainnya
assert.ok(T('Yamal vs Cucurella, Barça 1-2 Madrid').includes('Real Madrid & Barcelona'));
assert.ok(T('Coach Carrick di Old Trafford #manchesterunited').includes('Man United'));
assert.ok(T('Wak Haji Ragnar #persib #persebaya').includes('Liga Indonesia'));
assert.ok(T('BALLON D\'OR 2026 : HARRY KANE #ballondor2026').includes('Ballon d\'Or'));
assert.ok(T('Fenerbahçe 3-2 Liverpool #ucl').includes('Liga Champions'));
assert.ok(T('Brentford 1-2 Liverpool Barcola').includes('Liverpool'));
assert.deepStrictEqual(T('Kosong tanpa kata kunci'), ['Lainnya']);

// Migrasi: bawaan lama diganti, suntingan sendiri dipertahankan + baris baru ditambahkan
assert.strictEqual(P.migrateRules(null, P.LEGACY_DEFAULTS.tool, P.DEFAULT_TOOLS), null);
assert.strictEqual(P.migrateRules(P.LEGACY_DEFAULTS.tool, P.LEGACY_DEFAULTS.tool, P.DEFAULT_TOOLS), null);
const custom = 'Syntx: syntx\nPunyaku: kata-ku';
const merged = P.migrateRules(custom, P.LEGACY_DEFAULTS.tool, P.DEFAULT_TOOLS);
assert.ok(merged.startsWith(custom), 'suntingan pengguna tetap di atas');
assert.ok(merged.includes('Dreamina:') && merged.includes('Wizstar:'), 'baris baru ditambahkan');
assert.strictEqual((merged.match(/^Syntx:/gm) || []).length, 1, 'tidak menduplikasi nama yang sudah ada');
assert.strictEqual(P.migrateRules(merged, P.LEGACY_DEFAULTS.tool, P.DEFAULT_TOOLS), merged, 'migrasi idempoten');

// ---------- sinyal awal ----------
const H = 36e5;
const t0 = Date.parse('2026-12-08T10:00:00Z');
const iso = (h) => new Date(t0 + h * H).toISOString();
const post = { date: iso(0), url: 'https://example.com/p1' };
const histWith = (snap) => ({ followers: [], snaps: { [P.postKey(post)]: [snap] } });
const sig = (snap, nowH, thr = 0.01) => P.earlySignal(histWith(snap), post, thr, t0 + nowH * H);

assert.strictEqual(sig([iso(2), 2000, 100, 40, 10], 2.1).level, 'hot', '2% >= 1%');
assert.strictEqual(sig([iso(2), 2000, 100, 14, 10], 2.1).level, 'warm', '0,7% di antara setengah ambang dan ambang');
assert.strictEqual(sig([iso(2), 2000, 100, 4, 10], 2.1).level, 'cold', '0,2% < setengah ambang');
assert.strictEqual(sig([iso(2), 2000, 100], 2.1), null, 'snapshot lama tanpa shares tidak dinilai');
assert.strictEqual(sig([iso(2), 200, 10, 8, 1], 2.1), null, 'views < 300 terlalu sedikit');
assert.strictEqual(sig([iso(0.2), 2000, 100, 40, 10], 0.3), null, 'terlalu awal (< 30 menit)');
assert.strictEqual(sig([iso(2), 2000, 100, 40, 10], 30), null, 'post sudah lewat 24 jam');
assert.strictEqual(sig([iso(2), 2000, 100, 40, 10], 2.1, 0), null, 'ambang tidak valid');
assert.ok(sig([iso(3), 2000, 100, 40, 10], 6).staleH >= 2.9, 'data lama ditandai');
assert.strictEqual(sig([iso(3), 2000, 100, 40, 10], 3.5).staleH, 0, 'data segar tidak ditandai');
assert.ok(Math.abs(sig([iso(2), 2000, 100, 40, 10], 2.1).rate - 0.02) < 1e-9);

// recordHistory sekarang menyimpan shares dan saves; tiga kolom pertama tetap
const h = { followers: [], snaps: {} };
P.recordHistory(h, [{ ...post, views: 900, likes: 50, shares: 18, saves: 7 }], null, iso(1));
const rec = h.snaps[P.postKey(post)][0];
assert.strictEqual(rec.length, 5);
assert.strictEqual(rec[1], 900);
assert.strictEqual(rec[2], 50);
assert.strictEqual(rec[3], 18);
assert.strictEqual(rec[4], 7);

// ---------- fitur caption ----------
const mk = (n, views, caption) => Array.from({ length: n }, (_, i) => ({ views, caption: `${caption} ${i}` }));
const rows = P.captionFeatures(
  [...mk(6, 60000, 'Cerita. Fan-made AI anime, bukan resmi'), ...mk(6, 8000, 'Cerita biasa')],
  () => false
);
const f = (k) => rows.find((r) => r.key === k);
assert.strictEqual(f('disclaimer').nWith, 6);
assert.strictEqual(f('disclaimer').nWithout, 6);
assert.strictEqual(f('disclaimer').verdict.label, 'Lebih tinggi');
assert.strictEqual(f('disclaimer').lift, 7.5);

const few = P.captionFeatures([...mk(3, 60000, 'Fan-made'), ...mk(3, 8000, 'biasa')], () => false);
assert.strictEqual(few.find((r) => r.key === 'disclaimer').verdict.label, 'Belum cukup data', '3 vs 3 < minimal 5');

const lower = P.captionFeatures([...mk(6, 1000, 'Lihat https://x.id/a'), ...mk(6, 9000, 'Tanpa tautan')], () => false);
assert.strictEqual(lower.find((r) => r.key === 'link').verdict.label, 'Lebih rendah');

const same = P.captionFeatures([...mk(6, 5000, 'Apa pendapatmu?'), ...mk(6, 5100, 'Pernyataan')], () => false);
assert.strictEqual(same.find((r) => r.key === 'question').verdict.label, 'Setara');

const det = (caption, key) => P.captionFeatures([{ views: 1, caption }], (p) => /@tool/.test(p.caption)).find((r) => r.key === key).nWith === 1;
assert.ok(det('Inggris\n-----\nIndonesia', 'bilingual'));
assert.ok(det('🇬🇧 English\n🇮🇩 Indonesia', 'bilingual'));
assert.ok(!det('Satu bahasa saja', 'bilingual'));
assert.ok(det('x'.repeat(401), 'long'));
assert.ok(!det('x'.repeat(400), 'long'));
assert.ok(det('Dibuat dengan @tool', 'tool'));
assert.ok(!det('Tanpa apa-apa', 'tool'));

// ---------- hit rate ----------
// median keseluruhan 1000; hit = views >= 2000
const hp = (views, caption) => ({ views, caption });
const hitList = [
  hp(1000, 'netral'), hp(900, 'netral'), hp(1100, 'netral'), hp(1000, 'netral'), hp(800, 'netral'), hp(1200, 'netral'),
  hp(5000, 'alpha'), hp(4000, 'alpha'), hp(900, 'alpha'), hp(800, 'alpha'),
  hp(3000, 'beta'), hp(900, 'beta'),
];
const rules = P.parseTopics('Alpha: alpha\nBeta: beta');
const overall = [...hitList.map((q) => q.views)].sort((a, b) => a - b);
const overallMed = (overall[5] + overall[6]) / 2;
const st = P.topicStats(hitList, rules, overallMed, 'Lainnya', '–');
const g = (n) => st.find((r) => r.name === n);
assert.strictEqual(g('Alpha').n, 4);
assert.strictEqual(g('Alpha').hits, 2);
assert.strictEqual(g('Alpha').hitRate, 0.5);
assert.strictEqual(g('Beta').hits, 1);
assert.strictEqual(g('Beta').hitRate, 0.5);
assert.strictEqual(g('Lainnya').hits, 0, 'kelompok sisa tanpa post menonjol');
assert.strictEqual(g('Lainnya').hitRate, 0);
assert.strictEqual(P.topicStats(hitList, rules, null, 'Lainnya', '–')[0].hits, 0, 'tanpa median tidak ada hit');

console.log('pulse OK');
