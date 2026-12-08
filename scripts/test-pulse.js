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
  ';globalThis.__pulse={parseTopics,topicsOf,migrateRules,DEFAULT_TOPICS,DEFAULT_TOOLS,LEGACY_DEFAULTS,earlySignal,captionFeatures,recordHistory,postKey,MIN_GROUP,topicStats,parseMatches,matchContext,matchBuckets,followRate,hookOf,buildSummary,timeSlots,parseRadar,radarStatus};' +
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

// ---------- jadwal laga ----------
const M = P.parseMatches('2026-12-03 02:00 | Liverpool vs Sunderland\nsampah\n2026-12-06 23:30 | Final\n 2026-12-01 20:00');
assert.strictEqual(M.length, 3, 'baris tidak valid diabaikan');
assert.strictEqual(M[0].end, Date.UTC(2026, 11, 1, 13, 0), 'WIB dikurangi 7 jam menjadi UTC');
assert.strictEqual(M[0].label, '', 'label opsional');
assert.strictEqual(M[1].label, 'Liverpool vs Sunderland');
assert.strictEqual(M[2].end, Date.UTC(2026, 11, 6, 16, 30));
const at = (utc) => ({ date: new Date(utc).toISOString() });
const LEND = Date.UTC(2026, 11, 2, 19, 0); // peluit akhir laga 03 Des 02:00 WIB
assert.strictEqual(P.matchContext(at(LEND + 2 * 3600e3), M).hours, 2);
assert.strictEqual(P.matchContext(at(LEND + 2 * 3600e3), M).match.label, 'Liverpool vs Sunderland');
assert.strictEqual(P.matchContext(at(LEND - 2 * 3600e3), M).hours, -2, 'upload ≤3 jam sebelum peluit akhir');
assert.strictEqual(P.matchContext(at(M[0].end - 5 * 3600e3), M), null, 'terlalu jauh sebelum laga');
assert.strictEqual(P.matchContext(at(LEND - 5 * 3600e3), M).match.end, M[0].end, 'dikaitkan ke laga sebelumnya (25 jam)');
assert.strictEqual(P.matchContext(at(LEND + 73 * 3600e3), M), null, 'lewat 72 jam tidak terkait');
assert.strictEqual(P.matchContext({}, M), null);
assert.strictEqual(P.matchContext(at(LEND), []), null);
assert.strictEqual(P.hookOf('\n  Baris pertama   rapi \nkedua'), 'Baris pertama rapi');
assert.strictEqual(P.hookOf('x'.repeat(150)).length, 100);

const mkp = (offH, views) => ({ ...at(LEND + offH * 3600e3), views, likes: views / 10 });
const posts = [mkp(1, 1000), mkp(1.5, 900), mkp(2, 1100), mkp(8, 300), mkp(9, 280), mkp(10, 320), mkp(200, 400), mkp(210, 380), mkp(220, 420)];
const bk = P.matchBuckets(posts, M, 500);
const byLabel = (re) => bk.find((b) => re.test(b.label));
assert.strictEqual(byLabel(/0–3 jam/).n, 3);
assert.strictEqual(byLabel(/0–3 jam/).median, 1000);
assert.strictEqual(byLabel(/0–3 jam/).verdict.label, 'Lebih unggul');
assert.strictEqual(byLabel(/6–12 jam/).verdict.label, 'Lebih lemah');
assert.strictEqual(byLabel(/Tidak terkait/).n, 3);
assert.strictEqual(P.matchBuckets(posts, [], 500).length, 0, 'tanpa jadwal tidak ada bucket');
assert.strictEqual(P.matchBuckets([mkp(1, 900)], M, 500)[0].verdict.label, 'Butuh data');

// ---------- konversi follower ----------
assert.strictEqual(P.followRate({ views: 2000, follows: 10 }), 5);
assert.strictEqual(P.followRate({ views: 2000 }), null, 'tanpa data follows tidak dihitung');
assert.strictEqual(P.followRate({ views: 0, follows: 3 }), null);
const fl = [1, 2, 3, 4, 5].map((i) => ({ caption: 'alpha ' + i, views: 1000, likes: 50, follows: i * 2 }));
const fst = P.topicStats(fl, P.parseTopics('Alpha: alpha'), 1000, 'Lainnya', '–');
assert.strictEqual(fst.find((r) => r.name === 'Alpha').follow, 6, 'median follow per 1.000 views');
assert.strictEqual(P.topicStats(hitList, rules, overallMed, 'Lainnya', '–')[0].follow, null, 'tanpa data follows = null');

// ---------- ringkasan untuk AI ----------
const sp = [
  { date: '2026-12-01T13:00:00Z', type: 'Reel', caption: 'Pipa | satu\nbaris dua', views: 1000, likes: 50, shares: 20, saves: 10 }, // 20:00 WIB Selasa
  { date: '2026-12-02T01:00:00Z', type: 'Reel', caption: 'Alpha kedua', views: 300, likes: 10, shares: 1, saves: 1 }, // 08:00 WIB Rabu
  { date: '2026-12-03T20:00:00Z', type: 'Reel', caption: 'Alpha ketiga', views: 500, likes: 20, shares: 5, saves: 2 }, // 03:00 WIB Jumat
];
const ts = P.timeSlots(sp, 500);
const slotN = (l) => ts.slots.find((r) => r.label === l)?.n;
assert.strictEqual(slotN('18–24 WIB'), 1, '13:00Z = 20:00 WIB');
assert.strictEqual(slotN('06–12 WIB'), 1, '01:00Z = 08:00 WIB');
assert.strictEqual(slotN('00–06 WIB'), 1, '20:00Z = 03:00 WIB hari berikutnya');
assert.strictEqual(slotN('12–18 WIB'), undefined, 'slot kosong tidak ditampilkan');
assert.deepStrictEqual([...ts.days.map((r) => r.label)], ['Selasa', 'Rabu', 'Jumat']);

const sumRules = P.parseTopics('Alpha: alpha');
const sumCtx = {
  list: sp, med: 500, hasViews: true, rangeLabel: 'semua waktu', followers: 900, f7: 12, hitRate: 1 / 3, shareMed: 0.01,
  topicRows: P.topicStats(sp, sumRules, 500, 'Lainnya', '–'), toolRows: [], featRows: [], domType: 'Reel', sameType: false,
  time: ts, matchRows: [], topicOf: (p) => P.topicsOf(p, sumRules, 'Lainnya').join(', '), toolOf: () => 'Tidak ada sponsor',
};
const txt = P.buildSummary(sumCtx);
assert.ok(txt.includes('Jumlah post: 3'));
assert.ok(txt.includes('Median views: 500'));
assert.ok(txt.includes('perubahan 7 hari: +12'));
assert.ok(txt.includes('## Topik') && txt.includes('| Alpha | 2 |'), 'tabel topik');
assert.ok(txt.includes('## Waktu upload (WIB)'));
assert.ok(txt.includes('Pipa / satu baris dua') === false, 'hook hanya baris pertama');
assert.ok(txt.includes('Pipa / satu'), 'tanda | di caption diganti agar tabel tidak rusak');
assert.ok(!txt.includes('## Fitur caption') && !txt.includes('## Tool / sponsor') && !txt.includes('terhadap laga'), 'bagian kosong dilewati');
assert.ok(!/https?:\/\//.test(txt), 'tanpa URL');
assert.ok(txt.includes('## Yang saya minta dari kamu') && txt.includes('jangan mengarang angka'));
assert.ok(P.buildSummary({ ...sumCtx, question: 'Apa saja?' }).includes('Apa saja?'));
assert.ok(!/NaN|undefined|Infinity/.test(txt), 'tidak ada nilai rusak');

// ---------- radar tren ----------
const radarJson = {
  date: '2026-12-08',
  trends: [
    { title: 'Liverpool vs Sunderland hype', note: 'Ramai di X', keywords: ['liverpool', 'anfield'], source: 'X' },
    { title: 'Topik baru tak dikenal', keywords: ['zzz'] },
    { title: 'Komedi pelatih', keywords: ['komedi'] },
    { title: '', keywords: [] },
  ],
  ideas: [{ title: 'Ide A', hook: 'Hook A', why: 'Alasan' }, { hook: 'tanpa judul' }],
  matches: [{ end: '2026-12-09 02:00', label: 'Laga X' }, { end: 'bukan tanggal', label: 'rusak' }],
};
const rr = P.parseRadar('Ini hasilnya:\n```json\n' + JSON.stringify(radarJson) + '\n```\nselesai');
assert.ok(rr.ok, 'JSON dalam code fence diterima');
assert.strictEqual(rr.data.trends.length, 3, 'tren tanpa judul dibuang');
assert.strictEqual(rr.data.ideas.length, 1, 'ide tanpa judul dibuang');
assert.strictEqual(rr.data.matches.length, 1, 'laga dengan tanggal rusak dibuang');
assert.strictEqual(rr.data.date, '2026-12-08');
assert.strictEqual(P.parseRadar('bukan json').ok, false);
assert.strictEqual(P.parseRadar('{"a": ').ok, false);
assert.strictEqual(P.parseRadar('{"trends":[]}').ok, false, 'radar kosong ditolak');
const longTitle = P.parseRadar(JSON.stringify({ trends: [{ title: 'x'.repeat(500), keywords: Array(30).fill('k') }] }));
assert.strictEqual(longTitle.data.trends[0].title.length, 120);
assert.strictEqual(longTitle.data.trends[0].keywords.length, 10);
assert.strictEqual(P.parseRadar(JSON.stringify({ trends: Array(40).fill({ title: 't' }) })).data.trends.length, 12);
assert.ok(P.parseRadar('{"trends":[{"title":"<img src=x onerror=alert(1)>"}]}').ok, 'HTML dibiarkan sebagai teks; di-escape saat render');

const rrules = P.parseTopics('Liverpool: liverpool, anfield\nKomedi: komedi\nLemah: lemahkata');
const rrows = [
  { name: 'Liverpool', n: 10, lift: 2, verdict: { label: 'Lanjutkan' } },
  { name: 'Komedi', n: 2, lift: 1, verdict: { label: 'Uji lagi' } },
  { name: 'Lemah', n: 6, lift: 0.3, verdict: { label: 'Kurangi' } },
];
assert.strictEqual(P.radarStatus(rr.data.trends[0], rrows, rrules, 'Lainnya').label, 'Cocok dan terbukti');
assert.strictEqual(P.radarStatus(rr.data.trends[0], rrows, rrules, 'Lainnya').topic, 'Liverpool');
assert.strictEqual(P.radarStatus(rr.data.trends[1], rrows, rrules, 'Lainnya').label, 'Belum pernah dicoba');
assert.strictEqual(P.radarStatus(rr.data.trends[2], rrows, rrules, 'Lainnya').label, 'Uji dulu');
assert.strictEqual(P.radarStatus({ title: 'x', keywords: ['lemahkata'] }, rrows, rrules, 'Lainnya').label, 'Lemah di akunmu');

console.log('pulse OK');
