// Tes aturan topik/tool Pulse: node scripts/test-pulse-rules.js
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
  ';globalThis.__pulse={parseTopics,topicsOf,migrateRules,DEFAULT_TOPICS,DEFAULT_TOOLS,LEGACY_DEFAULTS};' +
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

console.log('pulse rules OK');
