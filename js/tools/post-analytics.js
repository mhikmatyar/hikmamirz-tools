(function () {
  const { icon, escapeHtml } = HTUtil;
  const STORE_KEY = 'kf-pulse-posts';
  const LIVE_KEY = 'kf-pulse-live';
  const HIST_KEY = 'kf-pulse-history';
  const TOPIC_KEY = 'kf-pulse-topics';
  const TOOL_KEY = 'kf-pulse-tools';
  const SIGNAL_KEY = 'kf-pulse-signal';
  const SIGNAL_DEFAULT = 0.01; // share rate awal yang dianggap sinyal kuat (dugaan awal, bisa diubah di Pulse)
  const SIGNAL_MIN_VIEWS = 300; // di bawah ini terlalu sedikit untuk dibaca
  const SIGNAL_WINDOW_H = 24; // sinyal hanya untuk post yang masih baru
  const MIN_GROUP = 5; // minimal post di tiap sisi supaya perbandingan fitur caption dianggap cukup
  const LIVE_EVERY = 15 * 60 * 1000; // data live diperbarui tiap 15 menit selama halaman terbuka
  const HOUR = 36e5;
  const TRACK_HOURS = 72; // riwayat views per post direkam selama 72 jam pertama
  const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const OUTLIER = 2; // post dianggap menonjol kalau views-nya >= 2x median
  const METRICS = ['views', 'reach', 'likes', 'comments', 'shares', 'saves'];

  // Satu baris per topik: "Nama: kata kunci, kata kunci". Dicocokkan ke caption dan hashtag
  // (awal kata, jadi "dreamina" juga cocok dengan "#dreaminacreators").
  const RULES_VERSION = 2;
  const RULES_VER_KEY = 'kf-pulse-rules-v';

  const DEFAULT_TOPICS = [
    'Liverpool: liverpool, anfield, lfc, ynwa, arne slot, salah, jota, barcola, barkola, wirtz, isak, szoboszlai, alisson, mac allister, ngumoha, frimpong, kerkez, joe gomez',
    'Man United: man united, manchester united, manutd, mufc, old trafford, carrick, pochettino',
    'Arsenal & Man City: arsenal, manchester city, man city, mancity, haaland, guardiola',
    'Real Madrid & Barcelona: real madrid, madrid, mourinho, barcelona, barca, barça, raphinha, yamal, cucurella, vinicius, vini, mbapp',
    'Liga Champions: ucl, champions league, championsleague',
    'Ballon d\'Or: ballon, ballondor',
    'Antar-negara: world cup, piala dunia, england, germany, japan, uruguay, netherlands, brazil, argentina, france, spain, portugal, denmark, singapore',
    'Timnas Indonesia: timnas, garuda, pssi, paes, ragnar oratmangoen',
    'Liga Indonesia: persib, persebaya, bobotoh, bonek, liga 1, wak haji',
    'Non-bola & original: gta, ken arok, gandring, pasang pertama, low tide, grandma',
    'Komedi: 😂, 🤣, lol, funny, meme, found their true calling, parodi, parody, comedy, ngakak',
  ].join('\n');

  // Tool AI / sponsor (CPP) yang disebut di caption, format sama dengan topik.
  const DEFAULT_TOOLS = [
    'Syntx: syntx, @syntx_global, @syntx_creators, mirza15',
    'PixVerse: pixverse, @pixversecreators, @pixverse_official',
    'Dreamina: dreamina',
    'Wizstar: wizstar',
    'Pollo AI: pollo',
    'oiioii: oiioii',
    'Pippit: pippit',
    'WaveSpeed: wavespeed',
    'Xelta: xelta, thexelta',
    'ElevenLabs: elevenlabs, elevencreative',
    'Flova: flova',
    'Kling: kling',
    'Hailuo: hailuo, minimax',
    'Higgsfield: higgsfield',
    'Runway: runway',
  ].join('\n');

  // Daftar bawaan versi lama. Kalau yang tersimpan di browser masih persis ini,
  // otomatis diganti daftar baru; kalau sudah diubah sendiri, hanya baris baru yang ditambahkan.
  const LEGACY_DEFAULTS = {
    topic: [
      'Liverpool: liverpool, anfield, lfc, ynwa, arne slot, salah, jota',
      'Timnas Indonesia: indonesia, timnas, garuda, 🇮🇩, pssi, paes, ragnar',
      'Antar-negara: world cup, piala dunia, england, germany, japan, uruguay, netherlands, brazil, argentina, france, spain, portugal',
      'Real Madrid & Barcelona: real madrid, madrid, mourinho, barcelona, barca, raphinha',
      'Komedi: 😂, 🤣, lol, funny, meme, found their true calling',
    ].join('\n'),
    tool: [
      'Syntx: syntx, @syntx_global, @syntx_creators, mirza15',
      'PixVerse: pixverse, @pixversecreators, @pixverse_official',
      'Flova: flova',
      'Kling: kling',
      'Hailuo: hailuo, minimax',
      'Higgsfield: higgsfield',
      'Runway: runway',
    ].join('\n'),
  };

  // Gabungkan aturan tersimpan dengan bawaan baru tanpa menimpa suntingan pengguna.
  function migrateRules(saved, legacy, current) {
    if (saved == null) return null; // belum pernah disimpan: pakai bawaan baru
    if (saved.trim() === legacy.trim()) return null; // masih bawaan lama: pakai bawaan baru
    const have = new Set(parseTopics(saved).map((r) => r.name.toLowerCase()));
    const add = parseTopics(current)
      .filter((r) => !have.has(r.name.toLowerCase()))
      .map((r) => `${r.name}: ${r.words.join(', ')}`);
    return add.length ? `${saved.trim()}\n${add.join('\n')}` : saved;
  }

  const GROUPS = {
    topic: { label: 'Topik', noun: 'topik', key: TOPIC_KEY, def: DEFAULT_TOPICS, fallback: 'Lainnya', fallbackVerdict: '–' },
    tool: { label: 'Tool / Sponsor', noun: 'tool', key: TOOL_KEY, def: DEFAULT_TOOLS, fallback: 'Tidak ada sponsor', fallbackVerdict: 'Pembanding' },
  };

  // ---------- hitung ----------
  function median(nums) {
    const a = nums.filter((n) => n != null && Number.isFinite(n)).sort((x, y) => x - y);
    if (!a.length) return null;
    const mid = a.length >> 1;
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  const ratio = (a, b) => (a != null && b ? a / b : null);
  const interactions = (p) => (p.likes || 0) + (p.comments || 0) + (p.shares || 0) + (p.saves || 0);
  const RATES = {
    er: { label: 'Engagement', hint: '(likes + komentar + shares + saves) ÷ views', fn: (p) => (p.views ? interactions(p) / p.views : null), pct: true },
    share: { label: 'Share rate', hint: 'shares ÷ views, sinyal konten menyebar', fn: (p) => ratio(p.shares, p.views), pct: true },
    save: { label: 'Save rate', hint: 'saves ÷ views, sinyal konten layak ditonton ulang', fn: (p) => ratio(p.saves, p.views), pct: true },
    rewatch: { label: 'Rewatch', hint: 'views ÷ reach, rata-rata ditonton berapa kali per akun', fn: (p) => ratio(p.views, p.reach), pct: false },
  };
  const engagement = RATES.er.fn;
  const score = (p) => (p.views != null ? p.views : p.likes); // ukuran utama kalau views kosong

  const nf = new Intl.NumberFormat('id-ID');
  const cf = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });
  const fmt = (n) => (n == null ? '–' : Math.abs(n) >= 10000 ? cf.format(n) : nf.format(Math.round(n)));
  const times = (n) => (n == null ? '–' : n.toLocaleString('id-ID', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + '×');
  const pct = (n) => (n == null ? '–' : (n * 100).toLocaleString('id-ID', { maximumFractionDigits: n < 0.01 ? 2 : 1 }) + '%');
  const rateText = (key, v) => (RATES[key].pct ? pct(v) : times(v));
  const fdate = (iso) => (iso ? new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' }) : '–');
  const fdatetime = (iso) =>
    iso ? new Date(iso).toLocaleString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const fmt1 = (n) => (n == null ? '–' : n.toLocaleString('id-ID', { maximumFractionDigits: 2 }));
  // Follower baru per 1.000 views. Kosong kalau Instagram belum memberi angka follows untuk post itu.
  const followRate = (p) => (p.follows != null && p.views ? (p.follows / p.views) * 1000 : null);

  function shortCaption(p, n = 90) {
    const c = (p.caption || p.url || 'Tanpa keterangan').replace(/\s+/g, ' ').trim();
    return c.length > n ? c.slice(0, n - 1).trimEnd() + '…' : c;
  }

  function groupMedian(posts, keyFn, med) {
    const groups = new Map();
    for (const p of posts) {
      const k = keyFn(p);
      if (k == null) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(score(p));
    }
    return [...groups.entries()]
      .filter(([, v]) => v.length >= 2)
      .map(([k, v]) => ({ key: k, n: v.length, median: median(v), lift: med ? median(v) / med : null }))
      .sort((a, b) => b.median - a.median);
  }

  // ---------- topik ----------
  function parseTopics(text) {
    return String(text || '')
      .split('\n')
      .map((line) => {
        const i = line.indexOf(':');
        if (i < 1) return null;
        const words = line
          .slice(i + 1)
          .split(',')
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean);
        return words.length ? { name: line.slice(0, i).trim(), words } : null;
      })
      .filter(Boolean);
  }

  // Kata harus diawali batas kata ("slot" cocok dengan "#slot" dan "slots", tapi tidak dengan "timeslot").
  function hasWord(text, word) {
    if (!/[\p{L}\p{N}]/u.test(word)) return text.includes(word);
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}`, 'u').test(text);
  }

  function topicsOf(p, rules, fallback = 'Lainnya') {
    const text = (p.caption || '').toLowerCase();
    const hit = rules.filter((r) => r.words.some((w) => hasWord(text, w))).map((r) => r.name);
    return hit.length ? hit : [fallback];
  }

  function topicStats(list, rules, med, fallback = 'Lainnya', fallbackVerdict = '–') {
    const groups = new Map();
    for (const p of list) {
      for (const t of topicsOf(p, rules, fallback)) {
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t).push(p);
      }
    }
    const shareMed = median(list.map(RATES.share.fn));
    return [...groups.entries()]
      .map(([name, ps]) => {
        const m = median(ps.map(score));
        const lift = med ? m / med : null;
        const share = median(ps.map(RATES.share.fn));
        const hits = med ? ps.filter((p) => score(p) >= med * OUTLIER).length : 0; // post menonjol (>= OUTLIER x median)
        let verdict;
        if (name === fallback) verdict = { label: fallbackVerdict, cls: '' }; // kelompok sisa, bukan pilihan konten
        else if (ps.length < 2) verdict = { label: 'Butuh data', cls: '' };
        else if (lift >= 1.3 || (lift >= 1 && shareMed && share >= shareMed * 1.5)) verdict = { label: 'Lanjutkan', cls: 'badge-good' };
        else if (lift <= 0.7) verdict = { label: 'Kurangi', cls: 'badge-warn' };
        else verdict = { label: 'Uji lagi', cls: '' };
        return { name, n: ps.length, median: m, lift, hits, hitRate: ps.length ? hits / ps.length : null, follow: median(ps.map(followRate)), share, save: median(ps.map(RATES.save.fn)), er: median(ps.map(engagement)), verdict };
      })
      .sort((a, b) => (a.name === fallback) - (b.name === fallback) || b.median - a.median);
  }

  // ---------- riwayat (followers dan views per jam) ----------
  function recordHistory(hist, incoming, account, at) {
    const now = Date.parse(at);
    if (account?.followers != null) {
      const f = hist.followers;
      const last = f[f.length - 1];
      if (!last || last[1] !== account.followers || now - Date.parse(last[0]) > 6 * HOUR) f.push([at, account.followers]);
      if (f.length > 1500) f.splice(0, f.length - 1500);
    }
    for (const p of incoming) {
      if (p.views == null || !p.date) continue;
      const age = now - Date.parse(p.date);
      if (age < 0 || age > TRACK_HOURS * HOUR) continue;
      const s = (hist.snaps[postKey(p)] ||= []);
      const last = s[s.length - 1];
      const gap = age < 6 * HOUR ? 10 * 60e3 : 55 * 60e3; // rapat di jam-jam awal, lalu per jam
      if (last && now - Date.parse(last[0]) < gap) continue;
      s.push([at, p.views, p.likes ?? null, p.shares ?? null, p.saves ?? null]); // 3 kolom pertama sama seperti sebelumnya
    }
  }

  // Views sebuah post pada umur tertentu (jam), diinterpolasi dari snapshot. Saat diunggah views = 0.
  function viewsAt(snaps, p, ageH) {
    if (!snaps?.length || !p.date) return null;
    const t0 = Date.parse(p.date);
    const target = t0 + ageH * HOUR;
    let prev = [t0, 0];
    for (const s of snaps) {
      const t = Date.parse(s[0]);
      if (t >= target) {
        if (t - prev[0] > Math.max(HOUR, ageH * HOUR * 0.5)) return null; // celah terlalu lebar, tidak bisa ditaksir
        const f = t === prev[0] ? 1 : (target - prev[0]) / (t - prev[0]);
        return prev[1] + (s[1] - prev[1]) * f;
      }
      prev = [t, s[1]];
    }
    return null;
  }

  function typicalAt(hist, posts, ageH, exclude) {
    const vals = posts.filter((q) => q !== exclude).map((q) => viewsAt(hist.snaps[postKey(q)], q, ageH));
    return vals.filter((v) => v != null).length >= 2 ? median(vals) : null;
  }

  // Post termuda yang masih direkam, dibandingkan dengan post lain di umur yang sama.
  function velocity(hist, posts, p) {
    if (!p?.date || p.views == null) return null;
    const ageH = (Date.now() - Date.parse(p.date)) / HOUR;
    if (ageH <= 0 || ageH > TRACK_HOURS) return null;
    const snaps = hist.snaps[postKey(p)];
    const last = snaps?.[snaps.length - 1];
    if (!last) return null;
    const at = (Date.parse(last[0]) - Date.parse(p.date)) / HOUR;
    const typical = typicalAt(hist, posts, at, p);
    return typical ? { ageH: at, views: last[1], typical, lift: last[1] / typical } : null;
  }

  // Sinyal awal: share rate post terbaru dari snapshot terakhirnya (shares ÷ views) dibanding ambang.
  // Snapshot lama (sebelum shares direkam) tidak punya kolom shares, jadi tidak dinilai.
  function earlySignal(hist, p, threshold, now = Date.now()) {
    if (!p?.date || !(threshold > 0)) return null;
    const age = (now - Date.parse(p.date)) / HOUR;
    if (age <= 0 || age > SIGNAL_WINDOW_H) return null;
    const snaps = hist.snaps[postKey(p)];
    const last = snaps?.[snaps.length - 1];
    if (!last || last[3] == null || !last[1] || last[1] < SIGNAL_MIN_VIEWS) return null;
    const at = (Date.parse(last[0]) - Date.parse(p.date)) / HOUR;
    if (at < 0.5) return null; // terlalu awal untuk dibaca
    const rate = last[3] / last[1];
    const level = rate >= threshold ? 'hot' : rate >= threshold / 2 ? 'warm' : 'cold';
    const staleH = (now - Date.parse(last[0])) / HOUR;
    return { ageH: at, views: last[1], shares: last[3], rate, level, staleH: staleH > 2 ? staleH : 0 };
  }

  // ---------- fitur caption ----------
  const FEATURES = [
    {
      key: 'bilingual',
      label: 'Caption dwibahasa (EN + ID)',
      test: (p) => /^\s*-{3,}\s*$/m.test(p.caption || '') || ((p.caption || '').includes('🇬🇧') && (p.caption || '').includes('🇮🇩')),
    },
    {
      key: 'disclaimer',
      label: 'Disclaimer fan-made / fiksi',
      test: (p) => /fan-?made|fictional|fiksi|not official|bukan (konten )?resmi|bukan kejadian asli|ai-generated/i.test(p.caption || ''),
    },
    { key: 'question', label: 'Ada pertanyaan ke penonton', test: (p) => /\?/.test(p.caption || '') },
    { key: 'link', label: 'Ada link', test: (p) => /https?:\/\//i.test(p.caption || '') },
    { key: 'long', label: 'Caption panjang (> 400 karakter)', test: (p) => (p.caption || '').length > 400 },
    { key: 'tool', label: 'Menyebut tool AI / sponsor', test: (p, hasTool) => !!hasTool?.(p) },
  ];

  // Median views post dengan vs tanpa tiap fitur. Korelasi, bukan bukti sebab-akibat.
  function captionFeatures(list, hasTool) {
    return FEATURES.map((f) => {
      const w = [];
      const wo = [];
      for (const p of list) (f.test(p, hasTool) ? w : wo).push(score(p));
      const medWith = median(w);
      const medWithout = median(wo);
      const lift = medWith != null && medWithout ? medWith / medWithout : null;
      const enough = w.length >= MIN_GROUP && wo.length >= MIN_GROUP;
      let verdict;
      if (!enough) verdict = { label: 'Belum cukup data', cls: '' };
      else if (lift >= 1.3) verdict = { label: 'Lebih tinggi', cls: 'badge-good' };
      else if (lift <= 1 / 1.3) verdict = { label: 'Lebih rendah', cls: 'badge-warn' };
      else verdict = { label: 'Setara', cls: '' };
      return { key: f.key, label: f.label, nWith: w.length, nWithout: wo.length, medWith, medWithout, lift, verdict };
    });
  }

  // ---------- waktu terhadap laga ----------
  const MATCH_KEY = 'kf-pulse-matches';
  const MATCH_WINDOW_H = 72; // post lebih dari 72 jam setelah laga dianggap tidak terkait
  const MATCH_BUCKETS = [
    { label: 'Saat / menjelang laga (≤ 3 jam sebelum peluit akhir)', test: (h) => h < 0 },
    { label: '0–3 jam setelah laga', test: (h) => h >= 0 && h < 3 },
    { label: '3–6 jam setelah laga', test: (h) => h >= 3 && h < 6 },
    { label: '6–12 jam setelah laga', test: (h) => h >= 6 && h < 12 },
    { label: '12–24 jam setelah laga', test: (h) => h >= 12 && h < 24 },
    { label: '1–3 hari setelah laga', test: (h) => h >= 24 && h <= MATCH_WINDOW_H },
  ];
  const NO_MATCH = 'Tidak terkait laga';

  // Satu laga per baris: "2026-12-03 02:00 | Liverpool vs Sunderland" (jam peluit akhir, WIB). Baris lain diabaikan.
  function parseMatches(text) {
    const out = [];
    for (const line of String(text || '').split('\n')) {
      const m = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})\s*(?:[|;,]\s*(.*?))?\s*$/.exec(line);
      if (!m) continue;
      const end = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5]); // WIB = UTC+7
      if (Number.isFinite(end)) out.push({ end, label: (m[6] || '').trim() });
    }
    return out.sort((a, b) => a.end - b.end);
  }

  // Hubungan sebuah post dengan laga: jam sejak peluit akhir (negatif = diunggah sebelum peluit akhir).
  function matchContext(p, matches) {
    if (!p?.date || !matches?.length) return null;
    const t = Date.parse(p.date);
    if (!Number.isFinite(t)) return null;
    const next = matches.find((m) => m.end > t);
    if (next && (next.end - t) / HOUR <= 3) return { match: next, hours: (t - next.end) / HOUR };
    const prev = [...matches].reverse().find((m) => m.end <= t);
    if (prev && (t - prev.end) / HOUR <= MATCH_WINDOW_H) return { match: prev, hours: (t - prev.end) / HOUR };
    return null;
  }

  function matchBuckets(list, matches, med) {
    if (!matches.length) return [];
    const groups = new Map([...MATCH_BUCKETS.map((b) => [b.label, []]), [NO_MATCH, []]]);
    for (const p of list) {
      const c = matchContext(p, matches);
      const b = c && MATCH_BUCKETS.find((x) => x.test(c.hours));
      groups.get(b ? b.label : NO_MATCH).push(p);
    }
    return [...groups.entries()]
      .filter(([, ps]) => ps.length)
      .map(([label, ps]) => {
        const m = median(ps.map(score));
        const lift = med ? m / med : null;
        const hits = med ? ps.filter((p) => score(p) >= med * OUTLIER).length : 0;
        let verdict;
        if (ps.length < 3) verdict = { label: 'Butuh data', cls: '' };
        else if (lift >= 1.3) verdict = { label: 'Lebih unggul', cls: 'badge-good' };
        else if (lift <= 0.7) verdict = { label: 'Lebih lemah', cls: 'badge-warn' };
        else verdict = { label: 'Setara', cls: '' };
        return { label, n: ps.length, median: m, lift, hits, hitRate: hits / ps.length, verdict };
      });
  }

  const hoursText = (h) => (Math.abs(h) < 1 ? `${Math.round(Math.abs(h) * 60)} menit` : `${fmt1(Math.round(Math.abs(h) * 10) / 10)} jam`);
  const hookOf = (caption) => ((caption || '').split('\n').map((l) => l.trim()).find(Boolean) || '').replace(/\s+/g, ' ').slice(0, 100);

  // ---------- radar tren (diimpor dari riset luar, lalu dicocokkan dengan data akun) ----------
  const RADAR_KEY = 'kf-pulse-radar';
  const RADAR_STALE_DAYS = 3;

  // Terima JSON polos atau yang dibungkus ```json ... ```. Semua teks dipangkas; tidak ada yang dieksekusi.
  function parseRadar(text) {
    const raw = String(text || '');
    const a = raw.indexOf('{');
    const b = raw.lastIndexOf('}');
    if (a < 0 || b <= a) return { ok: false, error: 'Tidak ada JSON. Tempel hasil radar tren apa adanya.' };
    let j;
    try {
      j = JSON.parse(raw.slice(a, b + 1));
    } catch (_) {
      return { ok: false, error: 'JSON tidak valid. Pastikan seluruh hasil radar ikut tertempel.' };
    }
    const str = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
    const trends = (Array.isArray(j.trends) ? j.trends : [])
      .map((t) => ({
        title: str(t?.title, 120),
        note: str(t?.note, 240),
        keywords: (Array.isArray(t?.keywords) ? t.keywords : []).map((k) => str(k, 40)).filter(Boolean).slice(0, 10),
        source: str(t?.source, 60),
      }))
      .filter((t) => t.title)
      .slice(0, 12);
    const ideas = (Array.isArray(j.ideas) ? j.ideas : [])
      .map((i) => ({ title: str(i?.title, 120), hook: str(i?.hook, 200), why: str(i?.why, 240) }))
      .filter((i) => i.title)
      .slice(0, 8);
    const matches = (Array.isArray(j.matches) ? j.matches : [])
      .map((m) => ({ end: str(m?.end, 16), label: str(m?.label, 80) }))
      .filter((m) => parseMatches(m.end).length === 1)
      .slice(0, 20);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(str(j.date, 10)) ? str(j.date, 10) : '';
    if (!trends.length && !ideas.length && !matches.length) return { ok: false, error: 'Radar kosong: tidak ada tren, ide, atau laga.' };
    return { ok: true, data: { date, trends, ideas, matches } };
  }

  // Cocokkan sebuah tren dengan topik di akun: apakah topik itu sudah terbukti, belum dicoba, atau lemah.
  function radarStatus(trend, rows, rules, fallback) {
    const text = `${trend.title} ${trend.keywords.join(' ')}`;
    const names = topicsOf({ caption: text }, rules, fallback).filter((t) => t !== fallback);
    const hit = rows.filter((r) => names.includes(r.name)).sort((a, b) => (b.lift || 0) - (a.lift || 0))[0];
    if (!hit) return { label: 'Belum pernah dicoba', cls: '', topic: null };
    const base = { topic: hit.name, n: hit.n, lift: hit.lift };
    if (hit.verdict.label === 'Lanjutkan') return { ...base, label: 'Cocok dan terbukti', cls: 'badge-good' };
    if (hit.verdict.label === 'Kurangi') return { ...base, label: 'Lemah di akunmu', cls: 'badge-warn' };
    return { ...base, label: 'Uji dulu', cls: '' };
  }

  // ---------- ringkasan untuk AI (teks biasa, bisa ditempel ke AI mana pun) ----------
  const SLOTS = [
    ['00–06 WIB', (h) => h < 6],
    ['06–12 WIB', (h) => h >= 6 && h < 12],
    ['12–18 WIB', (h) => h >= 12 && h < 18],
    ['18–24 WIB', (h) => h >= 18],
  ];

  function timeSlots(list, med) {
    const slots = new Map(SLOTS.map(([l]) => [l, []]));
    const days = new Map();
    for (const p of list) {
      const t = p.date ? Date.parse(p.date) : NaN;
      if (!Number.isFinite(t)) continue;
      const w = new Date(t + 7 * HOUR); // WIB = UTC+7
      slots.get(SLOTS.find(([, f]) => f(w.getUTCHours()))[0]).push(score(p));
      const d = DAYS[w.getUTCDay()];
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(score(p));
    }
    const row = (label, v) => ({ label, n: v.length, median: median(v), lift: med ? median(v) / med : null });
    return {
      slots: [...slots.entries()].filter(([, v]) => v.length).map(([l, v]) => row(l, v)),
      days: DAYS.filter((d) => days.has(d)).map((d) => row(d, days.get(d))),
    };
  }

  // Semua angka ditulis polos (titik desimal, tanpa singkatan) supaya tidak ambigu bagi AI mana pun.
  function buildSummary(c) {
    const n0 = (n) => (n == null || !Number.isFinite(n) ? '-' : String(Math.round(n)));
    const n1 = (n) => (n == null || !Number.isFinite(n) ? '-' : String(Math.round(n * 10) / 10));
    const pc = (n) => (n == null || !Number.isFinite(n) ? '-' : (Math.round(n * 1000) / 10).toFixed(1) + '%');
    const x = (n) => (n == null || !Number.isFinite(n) ? '-' : n.toFixed(2) + 'x');
    const metric = c.hasViews ? 'views' : 'likes';
    const line = (...cols) => '| ' + cols.join(' | ') + ' |';
    const rule = (k) => '|' + ' --- |'.repeat(k);
    const cap = (p) => hookOf(p.caption).replace(/\|/g, '/') || '(tanpa caption)';
    const out = [];

    out.push('# Ringkasan performa Instagram @hikmamirz (dari dashboard Pulse)');
    out.push('');
    out.push(`Periode: ${c.rangeLabel}. Jumlah post: ${c.list.length}. Ukuran utama: ${metric}. Median ${metric}: ${n0(c.med)}.`);
    out.push(`Post "hit" = ${metric} minimal ${OUTLIER}x median. Kelompok dengan kurang dari ${MIN_GROUP} post (atau 3 untuk waktu laga) bukan bukti, hanya petunjuk.`);
    out.push(`Followers: ${n0(c.followers)}${c.f7 != null ? `, perubahan 7 hari: ${c.f7 > 0 ? '+' : ''}${n0(c.f7)}` : ''}. Hit rate akun: ${pc(c.hitRate)}. Median share rate: ${pc(c.shareMed)}.`);
    out.push('Niche akun: konten sepak bola anime hasil AI (fan-made). Semua data adalah statistik post publik; tidak ada data klien.');

    const groupTable = (title, rows, hasFollow) => {
      const r = rows.filter((t) => t.n);
      if (!r.length) return;
      out.push('', `## ${title}`);
      out.push(line('Kelompok', 'Post', `Median ${metric}`, 'vs median', 'Hit rate', 'Share rate', 'Save rate', ...(hasFollow ? ['Follow/1000 views'] : []), 'Label dashboard'));
      out.push(rule(8 + (hasFollow ? 1 : 0)));
      for (const t of r) {
        out.push(line(t.name, t.n, n0(t.median), x(t.lift), `${t.hits}/${t.n}`, pc(t.share), pc(t.save), ...(hasFollow ? [n1(t.follow)] : []), t.verdict.label));
      }
    };
    groupTable('Topik', c.topicRows, c.topicRows.some((t) => t.follow != null));
    groupTable('Tool / sponsor', c.toolRows, c.toolRows.some((t) => t.follow != null));

    if (c.featRows.length) {
      out.push('', `## Fitur caption${c.sameType ? ` (hanya jenis ${c.domType})` : ''}`);
      out.push(line('Fitur', 'Post dengan', 'Post tanpa', `Median dengan`, 'Median tanpa', 'Rasio', 'Label dashboard'));
      out.push(rule(7));
      for (const f of c.featRows) out.push(line(f.label, f.nWith, f.nWithout, n0(f.medWith), n0(f.medWithout), x(f.lift), f.verdict.label));
    }

    if (c.time.slots.length) {
      out.push('', '## Waktu upload (WIB)');
      out.push(line('Slot / hari', 'Post', `Median ${metric}`, 'vs median'));
      out.push(rule(4));
      for (const r of [...c.time.slots, ...c.time.days]) out.push(line(r.label, r.n, n0(r.median), x(r.lift)));
    }

    if (c.matchRows.length) {
      out.push('', '## Waktu upload terhadap laga (peluit akhir, WIB)');
      out.push(line('Kelompok', 'Post', `Median ${metric}`, 'vs median', 'Hit rate', 'Label dashboard'));
      out.push(rule(6));
      for (const r of c.matchRows) out.push(line(r.label, r.n, n0(r.median), x(r.lift), `${r.hits}/${r.n}`, r.verdict.label));
    }

    const postRows = (title, ps) => {
      if (!ps.length) return;
      out.push('', `## ${title}`);
      out.push(line('Tanggal (WIB)', 'Jenis', 'Hook (baris pertama caption)', metric, 'Share rate', 'Save rate', 'Follow/1000 views', 'Topik', 'Tool'));
      out.push(rule(9));
      for (const p of ps) {
        const t = Date.parse(p.date);
        const d = Number.isFinite(t) ? new Date(t + 7 * HOUR).toISOString().slice(0, 16).replace('T', ' ') : '-';
        out.push(line(d, p.type || '-', cap(p), n0(score(p)), pc(RATES.share.fn(p)), pc(RATES.save.fn(p)), n1(followRate(p)), c.topicOf(p), c.toolOf(p)));
      }
    };
    const byScore = [...c.list].sort((a, b) => score(b) - score(a));
    postRows('10 post terbaik', byScore.slice(0, 10));
    postRows('10 post terlemah', byScore.slice(-10).reverse().filter((p) => !byScore.slice(0, 10).includes(p)));

    out.push('', '## Yang saya minta dari kamu');
    out.push(c.question || 'Cari pola dari data di atas: (1) formula hook dan struktur cerita yang paling sering muncul di post terbaik tapi jarang di post terlemah, (2) topik dan tool yang layak dilanjutkan atau dikurangi, (3) jam dan hari upload terbaik, (4) tiga ide video berikutnya beserta alasannya.');
    out.push('');
    out.push('Aturan menjawab: bedakan temuan yang kuat (sampel besar) dari dugaan (sampel kecil), sebut jumlah post yang mendasarinya, jangan mengarang angka yang tidak ada di data, dan ingat ini korelasi, bukan sebab-akibat. Jawab dalam Bahasa Indonesia.');
    return out.join('\n');
  }

  // ---------- indikator "dibanding biasanya" (seperti Instagram Insights) ----------
  function quantile(sorted, q) {
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  // Kisaran biasanya = kuartil 25%–75% dari post pembanding. Butuh minimal 4 post.
  function typicalBand(values) {
    const a = values.filter((v) => v != null && Number.isFinite(v)).sort((x, y) => x - y);
    return a.length >= 4 ? { lo: quantile(a, 0.25), hi: quantile(a, 0.75), n: a.length } : null;
  }

  const LEVELS = {
    up: { label: 'Lebih tinggi dari biasanya', short: 'Di atas biasanya', cls: 'is-up', icon: 'arrowUp' },
    normal: { label: 'Normal', short: 'Sesuai biasanya', cls: 'is-normal', icon: 'minus' },
    down: { label: 'Lebih rendah dari biasanya', short: 'Di bawah biasanya', cls: 'is-down', icon: 'arrowDown' },
  };
  const levelOf = (v, band) => (v == null || !band ? null : v > band.hi ? 'up' : v < band.lo ? 'down' : 'normal');

  // Post pembanding: 30 post terbaru lain dengan jenis yang sama (kalau cukup), selain post itu sendiri.
  function peersOf(posts, p) {
    const others = posts.filter((q) => q !== p && q.date).sort((a, b) => b.date.localeCompare(a.date));
    const same = others.filter((q) => q.type && q.type === p.type);
    return (same.length >= 4 ? same : others).slice(0, 30);
  }

  // ---------- insight ----------
  function insights(ctx) {
    const { list, med, followers, hist, all } = ctx;
    const out = [];
    const metric = list.some((p) => p.views != null) ? 'views' : 'likes';
    const link = (p, n = 60) => `<button class="linkish" data-detail="${escapeHtml(postKey(p))}">“${escapeHtml(shortCaption(p, n))}”</button>`;

    const newest = [...all].filter((p) => p.date).sort((a, b) => b.date.localeCompare(a.date))[0];
    const sig = earlySignal(hist, newest, ctx.signal);
    if (sig) {
      const h = sig.ageH < 1 ? `${Math.round(sig.ageH * 60)} menit` : `${Math.round(sig.ageH)} jam`;
      const base = `${link(newest, 40)}: share rate <strong>${pct(sig.rate)}</strong> (${nf.format(sig.shares)} share dari ${fmt(sig.views)} views) di ${h} pertama`;
      const stale = sig.staleH ? ` Data terakhir ${Math.round(sig.staleH)} jam lalu; buka Pulse lagi untuk angka terbaru.` : '';
      if (sig.level === 'hot') {
        out.push(`<span class="badge badge-good">Sinyal awal kuat</span> ${base}, di atas ambang ${pct(ctx.signal)}. Layak didorong sekarang: balas komentar, bagikan ke Stories, dan pertimbangkan menunda upload berikutnya beberapa jam.${stale}`);
      } else if (sig.level === 'warm') {
        out.push(`<span class="badge">Sinyal awal sedang</span> ${base}, di bawah ambang ${pct(ctx.signal)}. Pantau lagi dalam 1–2 jam.${stale}`);
      } else {
        out.push(`<span class="badge badge-warn">Sinyal awal rendah</span> ${base}. Belum ada tanda menyebar; tidak perlu didorong, fokus ke post berikutnya.${stale}`);
      }
    }
    const v = velocity(hist, all, newest);
    if (v) {
      const h = v.ageH < 1 ? `${Math.round(v.ageH * 60)} menit` : `${Math.round(v.ageH)} jam`;
      const pace = v.lift >= 1.2 ? 'lebih cepat' : v.lift <= 0.8 ? 'lebih lambat' : 'setara';
      out.push(
        `Kecepatan awal ${link(newest, 40)}: <strong>${fmt(v.views)} views di ${h} pertama</strong>, ${pace} dari biasanya (${times(v.lift)}, rata-rata ${fmt(v.typical)}).`
      );
    }

    const top = list.filter((p) => score(p) >= med * OUTLIER);
    if (top.length) {
      out.push(`<strong>${top.length} dari ${list.length} post</strong> menembus ${OUTLIER}× median. Pelajari pola judul, hook, dan waktu unggahnya.`);
    }

    const best = (key) => list.filter((p) => RATES[key].fn(p) != null).sort((a, b) => RATES[key].fn(b) - RATES[key].fn(a))[0];
    const byShare = best('share');
    const shareMed = median(list.map(RATES.share.fn));
    if (byShare && list.filter((p) => RATES.share.fn(p) != null).length >= 3) {
      out.push(
        `Paling banyak dibagikan: ${link(byShare)} dengan share rate <strong>${pct(RATES.share.fn(byShare))}</strong> (${times(RATES.share.fn(byShare) / shareMed)} median). Share adalah sinyal terkuat supaya Reels didorong ke non-follower.`
      );
    }
    const bySave = best('save');
    if (bySave && bySave !== byShare && list.filter((p) => RATES.save.fn(p) != null).length >= 3) {
      out.push(`Paling banyak disimpan: ${link(bySave)} dengan save rate <strong>${pct(RATES.save.fn(bySave))}</strong>.`);
    }

    if (followers) {
      const beyond = list.filter((p) => p.reach > followers);
      if (beyond.length) {
        const b = beyond.sort((a, c) => c.reach - a.reach)[0];
        out.push(
          `<strong>${beyond.length} post</strong> menjangkau lebih banyak akun dari jumlah followers (${fmt(followers)}), artinya Instagram mendorongnya ke non-follower. Tertinggi: ${link(b, 40)} dengan ${times(b.reach / followers)} jumlah followers.`
        );
      } else if (list.some((p) => p.reach != null)) {
        out.push(`Belum ada post yang reach-nya melebihi jumlah followers (${fmt(followers)}). Jangkauan masih sebatas audiens sendiri.`);
      }
    }

    const withFollow = list.filter((p) => p.follows != null);
    if (withFollow.length >= 3) {
      const total = withFollow.reduce((t, p) => t + p.follows, 0);
      const topF = [...withFollow].sort((a, b) => b.follows - a.follows)[0];
      out.push(
        `Dari ${withFollow.length} post yang punya data follow: total <strong>${nf.format(total)} follower baru</strong>. Terbanyak dari ${link(topF, 40)} (${nf.format(topF.follows)} dari ${fmt(topF.views)} views).`
      );
      const rated = withFollow.filter((p) => p.views >= 1000);
      const medRate = median(rated.map(followRate));
      if (rated.length >= 3 && medRate) {
        const best = [...rated].sort((a, b) => followRate(b) - followRate(a))[0];
        out.push(
          `Konversi follower terbaik: ${link(best)} dengan <strong>${fmt1(followRate(best))} follow per 1.000 views</strong> (${times(followRate(best) / medRate)} median ${fmt1(medRate)}). Views besar belum tentu mengubah penonton jadi follower, jadi tiru post dengan konversi tinggi, bukan hanya reach tinggi.`
        );
      }
    }

    const rw = median(list.map(RATES.rewatch.fn));
    if (rw) {
      const byRw = best('rewatch');
      out.push(`Rewatch median <strong>${times(rw)}</strong> views per akun. Tertinggi ${times(RATES.rewatch.fn(byRw))} di ${link(byRw, 40)}; loop dan hook di video ini layak ditiru.`);
    }

    const days = groupMedian(list, (p) => (p.date ? new Date(p.date).getDay() : null), med);
    if (days.length >= 2) {
      const d = days[0];
      out.push(`Hari terbaik: <strong>${DAYS[d.key]}</strong>, median ${fmt(d.median)} ${metric} (${d.n} post, ${times(d.lift)} median keseluruhan).`);
    }

    const hours = groupMedian(list, (p) => (p.date ? Math.floor(new Date(p.date).getHours() / 3) : null), med);
    if (hours.length >= 2) {
      const h = hours[0].key * 3;
      out.push(`Jam unggah terbaik: <strong>${String(h).padStart(2, '0')}.00–${String(h + 3).padStart(2, '0')}.00</strong> (median ${fmt(hours[0].median)}, ${hours[0].n} post).`);
    }
    return out;
  }

  // ---------- grafik ----------
  function niceTicks(min, max, count = 4) {
    const span = max - min || Math.abs(max) || 1;
    const step0 = span / count;
    const mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
    const start = Math.floor(min / step) * step;
    const ticks = [];
    for (let v = start; v <= max + step * 0.001; v += step) ticks.push(v);
    if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
  }

  function drawBars(host, posts, med, log) {
    const W = Math.max(280, host.clientWidth);
    const H = 260;
    const pad = { t: 14, r: 12, b: 28, l: 52 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const max = Math.max(1, ...posts.map(score));
    const tf = log ? (v) => Math.log10(Math.max(1, v)) : (v) => v;
    let ticks;
    if (log) {
      ticks = [];
      for (let e = 0; 10 ** e <= max * 1.05; e++) ticks.push(10 ** e);
      if (ticks.length > 5) ticks = ticks.filter((_, i) => i % 2 === ticks.length % 2 || i === ticks.length - 1);
    } else {
      ticks = niceTicks(0, max);
    }
    const top = tf(log ? max * 1.05 : ticks[ticks.length - 1]) || 1;
    const y = (v) => pad.t + ih - (tf(v) / top) * ih;

    const slot = iw / posts.length;
    const bw = Math.max(1, Math.min(28, slot - 2));
    const bars = posts
      .map((p, i) => {
        const v = score(p) || 0;
        const x = pad.l + i * slot + (slot - bw) / 2;
        const yy = y(v);
        const h = Math.max(0, pad.t + ih - yy);
        const r = Math.min(4, bw / 2, h);
        const cls = med && v >= med * OUTLIER ? 'bar is-top' : 'bar';
        const path = `M${x},${pad.t + ih}V${yy + r}q0,-${r} ${r},-${r}H${x + bw - r}q${r},0 ${r},${r}V${pad.t + ih}Z`;
        return `<path class="${cls}" d="${path}"/><rect class="hit" data-i="${i}" x="${pad.l + i * slot}" y="${pad.t}" width="${slot}" height="${ih}"/>`;
      })
      .join('');
    const grid = ticks
      .map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${pad.l - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`)
      .join('');
    const medLine = med
      ? `<line class="median" x1="${pad.l}" x2="${W - pad.r}" y1="${y(med)}" y2="${y(med)}"/><text class="median-label" x="${W - pad.r}" y="${y(med) - 6}" text-anchor="end">median ${fmt(med)}</text>`
      : '';
    const axis = posts[0].date
      ? `<text class="tick" x="${pad.l}" y="${H - 8}">${fdate(posts[0].date)}</text><text class="tick" x="${W - pad.r}" y="${H - 8}" text-anchor="end">${fdate(posts[posts.length - 1].date)}</text>`
      : '';
    host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik ${posts.length} post, diurutkan dari yang terlama">${grid}${bars}${medLine}${axis}</svg><div class="pulse-tip" hidden></div>`;
  }

  // Grafik garis sederhana: points = [{x: angka, y: angka}], dengan garis pembanding opsional (putus-putus).
  function drawLine(host, points, { height = 180, xLabel, yLabel = fmt, compare = null, compareLabel = '' } = {}) {
    const W = Math.max(260, host.clientWidth);
    const H = height;
    const pad = { t: 12, r: 12, b: 26, l: 52 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const all = [...points, ...(compare || [])];
    const xs = all.map((p) => p.x);
    const ys = all.map((p) => p.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const ticks = niceTicks(Math.min(...ys), Math.max(...ys));
    const y0 = ticks[0];
    const y1 = ticks[ticks.length - 1];
    const X = (v) => pad.l + (x1 === x0 ? iw / 2 : ((v - x0) / (x1 - x0)) * iw);
    const Y = (v) => pad.t + ih - (y1 === y0 ? ih / 2 : ((v - y0) / (y1 - y0)) * ih);
    const path = (ps) => ps.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
    const grid = ticks
      .map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="tick" x="${pad.l - 8}" y="${Y(t) + 4}" text-anchor="end">${yLabel(t)}</text>`)
      .join('');
    const axis = `<text class="tick" x="${pad.l}" y="${H - 6}">${xLabel(x0)}</text><text class="tick" x="${W - pad.r}" y="${H - 6}" text-anchor="end">${xLabel(x1)}</text>`;
    const cmp = compare?.length > 1 ? `<path class="line-compare" d="${path(compare)}"/>` : '';
    const lastP = points[points.length - 1];
    const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(compareLabel || 'Grafik garis')}">${grid}${cmp}<path class="line" d="${path(points)}"/><circle class="line-end" cx="${X(lastP.x)}" cy="${Y(lastP.y)}" r="4"/><line class="cross" y1="${pad.t}" y2="${pad.t + ih}" hidden/><circle class="line-dot" r="5" hidden/>${axis}</svg><div class="pulse-tip" hidden></div>`;
    host.innerHTML = svg;
    return { X, Y, points, pad, W };
  }

  function bindLineHover(host, geo, tipHtml) {
    const svg = host.querySelector('svg');
    const tip = host.querySelector('.pulse-tip');
    const cross = svg.querySelector('.cross');
    const dot = svg.querySelector('.line-dot');
    svg.addEventListener('pointermove', (e) => {
      const box = svg.getBoundingClientRect();
      const mx = e.clientX - box.left;
      let best = geo.points[0];
      for (const p of geo.points) if (Math.abs(geo.X(p.x) - mx) < Math.abs(geo.X(best.x) - mx)) best = p;
      const cx = geo.X(best.x);
      cross.setAttribute('x1', cx);
      cross.setAttribute('x2', cx);
      cross.hidden = false;
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', geo.Y(best.y));
      dot.hidden = false;
      tip.innerHTML = tipHtml(best);
      tip.hidden = false;
      tip.style.left = Math.min(Math.max(8, cx - tip.offsetWidth / 2), box.width - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.max(0, geo.Y(best.y) - tip.offsetHeight - 14) + 'px';
    });
    svg.addEventListener('pointerleave', () => {
      cross.hidden = dot.hidden = tip.hidden = true;
    });
  }

  // Post yang sama dikenali dari shortcode Instagram (/p/ dan /reel/ bisa berbeda), atau dari link-nya.
  function postKey(p) {
    const ig = /instagram\.com\/(?:[\w.]+\/)?(?:p|reels?|tv)\/([\w-]+)/i.exec(p.url || '');
    return ig ? 'ig:' + ig[1] : p.url || `${p.date}|${(p.caption || '').slice(0, 40)}`;
  }

  // Nilai kosong di data baru tidak menimpa data lama.
  function mergePosts(posts, incoming) {
    const index = new Map(posts.map((p, i) => [postKey(p), i]));
    let added = 0;
    let updated = 0;
    for (const p of incoming) {
      const k = postKey(p);
      if (index.has(k)) {
        const next = { ...posts[index.get(k)] };
        for (const [f, v] of Object.entries(p)) if (v != null && v !== '') next[f] = v;
        posts[index.get(k)] = next;
        updated++;
      } else {
        index.set(k, posts.length);
        posts.push(p);
        added++;
      }
    }
    return { added, updated };
  }

  function ago(iso) {
    const min = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'baru saja';
    if (min < 60) return `${min} menit lalu`;
    const h = Math.floor(min / 60);
    return h < 24 ? `${h} jam lalu` : new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  const load = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch (_) {
      return fallback;
    }
  };
  const store = (key, value) => {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (_) {
      /* penyimpanan penuh atau mode privat: data tetap ada selama halaman terbuka */
    }
  };

  // ---------- tampilan ----------
  HT.register('post-analytics', {
    mount(el) {
      // Semua data dari Instagram live; sisa impor file lama dibuang.
      let posts = load(STORE_KEY, []).filter((p) => p.source === 'live');
      let hist = load(HIST_KEY, null) || { followers: [], snaps: {} };
      const ruleText = {};
      for (const [kind, g] of Object.entries(GROUPS)) {
        try {
          let saved = localStorage.getItem(g.key);
          if (saved != null && Number(localStorage.getItem(RULES_VER_KEY)) < RULES_VERSION) {
            const merged = migrateRules(saved, LEGACY_DEFAULTS[kind], g.def);
            store(g.key, merged); // null = hapus, supaya bawaan baru berlaku
            saved = merged;
          }
          ruleText[kind] = saved ?? g.def;
        } catch (_) {
          ruleText[kind] = g.def;
        }
      }
      store(RULES_VER_KEY, String(RULES_VERSION));
      const rulesFor = (kind) => parseTopics(ruleText[kind]);
      const groupsOf = (p, kind) => topicsOf(p, rulesFor(kind), GROUPS[kind].fallback);
      let matchText = '';
      try {
        matchText = localStorage.getItem(MATCH_KEY) || '';
      } catch (_) {
        /* mode privat: jadwal laga tidak tersimpan */
      }
      let radar = null;
      try {
        const r = parseRadar(localStorage.getItem(RADAR_KEY) || '');
        radar = r.ok ? r.data : null;
      } catch (_) {
        /* mode privat: radar tidak tersimpan */
      }
      let signal = load(SIGNAL_KEY, SIGNAL_DEFAULT);
      if (!(Number.isFinite(signal) && signal > 0 && signal <= 0.5)) signal = SIGNAL_DEFAULT;
      let live = load(LIVE_KEY, null); // { key, lastAt, account }
      if (live && !posts.length) live.lastAt = null; // ambil ulang segera kalau riwayat kosong
      let liveBusy = false;
      const state = { range: 'all', sort: 'date', dir: -1, log: false, group: 'topic', filter: null, rulesOpen: false, featTopic: 'all', matchOpen: false, radarOpen: false, radarError: '' }; // filter: { kind, name }
      const charts = [];

      el.innerHTML = `
        <div class="stack">
          ${HTUtil.block({
            icon: 'chart',
            title: 'Instagram',
            actions: `<button class="btn btn-ghost btn-sm" data-ref="copy-ai" hidden>${icon('copy', 16)} Salin ringkasan untuk AI</button>
                      <button class="btn btn-ghost btn-sm" data-ref="export" hidden>${icon('download', 16)} Unduh CSV</button>
                      <button class="btn btn-ghost btn-sm" data-ref="clear" hidden>${icon('trash', 16)} Hapus data</button>`,
            body: `<div data-ref="live"></div>
            <div data-ref="msg"></div>`,
          })}
          <div data-ref="dash"></div>
        </div>
        <dialog class="pulse-dialog" data-ref="dialog" aria-labelledby="pulse-dialog-title"></dialog>`;

      const $ = (r) => el.querySelector(`[data-ref="${r}"]`);
      const dash = $('dash');
      const dialog = $('dialog');

      const save = () => {
        store(STORE_KEY, posts);
        store(HIST_KEY, hist);
      };
      const saveLive = () => store(LIVE_KEY, live);

      function message(html, warn) {
        $('msg').innerHTML = html ? `<div class="notice ${warn ? 'notice-warn' : 'notice-ok'}">${html}</div>` : '';
      }

      // ---------- live ----------
      function renderLive() {
        const box = $('live');
        if (!live) {
          box.innerHTML = `
            <div class="pulse-live">
              <div class="pulse-live-text">
                <strong>Instagram live</strong>
                <span>Ambil data langsung dari akun Instagram dan perbarui otomatis tiap 15 menit.</span>
              </div>
              <form class="pulse-live-form" data-ref="live-form">
                <label class="control">${icon('shield', 18)}<input type="password" data-ref="live-key" placeholder="Kunci akses (PULSE_KEY)" autocomplete="current-password" required aria-label="Kunci akses"></label>
                <button class="btn btn-primary" type="submit">Sambungkan</button>
              </form>
            </div>`;
          box.querySelector('form').addEventListener('submit', (e) => {
            e.preventDefault();
            live = { key: $('live-key').value.trim(), lastAt: null, account: null };
            fetchLive(false, true);
          });
          return;
        }
        const acc = live.account;
        const status = liveBusy ? 'Mengambil data…' : live.lastAt ? `Diperbarui ${ago(live.lastAt)}` : 'Belum ada data';
        box.innerHTML = `
          <div class="pulse-live is-on">
            <span class="live-dot${liveBusy ? ' is-busy' : ''}" aria-hidden="true"></span>
            <div class="pulse-live-text">
              <strong>Live${acc?.username ? ` · @${escapeHtml(acc.username)}` : ''}</strong>
              <span>${acc?.followers != null ? `${fmt(acc.followers)} followers · ` : ''}${status}</span>
            </div>
            <div class="action-group">
              <button class="btn btn-secondary btn-sm" data-ref="live-refresh"${liveBusy ? ' disabled' : ''}>${icon('retry', 16)} Perbarui</button>
              <button class="btn btn-ghost btn-sm" data-ref="live-off">Putuskan</button>
            </div>
          </div>`;
        $('live-refresh').addEventListener('click', () => fetchLive(true));
        $('live-off').addEventListener('click', () => {
          live = null;
          saveLive();
          renderLive();
        });
      }

      async function fetchLive(force, connecting) {
        if (!live || liveBusy) return;
        liveBusy = true;
        renderLive();
        let fail = '';
        try {
          const res = await fetch('/api/instagram' + (force ? '?force=1' : ''), { headers: { 'x-pulse-key': live.key }, cache: 'no-store' });
          const body = await res.json().catch(() => null);
          if (!body || (res.status === 404 && !body.error)) {
            fail = 'Endpoint live belum tersedia. Fitur ini hanya jalan setelah di-deploy ke Vercel.';
          } else if (!res.ok) {
            fail = body.message || `Gagal mengambil data (HTTP ${res.status}).`;
            if (res.status === 401) live = null;
          } else {
            const incoming = (body.posts || []).map((p) => ({ ...p, source: 'live' }));
            const { added, updated } = mergePosts(posts, incoming);
            recordHistory(hist, incoming, body.account, body.fetchedAt);
            live.lastAt = body.fetchedAt;
            live.account = body.account;
            save();
            if (connecting || added) message(`Live tersambung: ${added} post baru, ${updated} diperbarui.`);
            else if (body.stale) message('Batas panggilan Instagram tercapai, jadi yang tampil data terakhir.', true);
            render();
          }
        } catch (_) {
          fail = 'Tidak bisa menghubungi server. Periksa koneksi internet.';
        }
        if (fail) {
          message(escapeHtml(fail), true);
          if (connecting) live = null;
        }
        liveBusy = false;
        saveLive();
        renderLive();
      }

      // Perbarui label "x menit lalu" tiap menit, dan ambil data baru kalau sudah lewat 15 menit.
      function tick() {
        if (!live || document.hidden) return;
        if (!live.lastAt || Date.now() - Date.parse(live.lastAt) >= LIVE_EVERY) fetchLive(false);
        else if (!liveBusy) renderLive();
      }
      const timer = setInterval(tick, 60 * 1000);
      document.addEventListener('visibilitychange', tick);

      $('clear').addEventListener('click', () => {
        if (!confirm('Hapus semua data post dan riwayat yang tersimpan di browser ini?')) return;
        posts = [];
        hist = { followers: [], snaps: {} };
        save();
        message('');
        render();
      });

      $('copy-ai').addEventListener('click', async () => {
        const list = visible();
        if (!list.length) return message('Tidak ada post pada periode ini.', true);
        const med = median(list.map(score));
        const toolRules = rulesFor('tool');
        const topicRules = rulesFor('topic');
        const hasTool = (p) => topicsOf(p, toolRules, GROUPS.tool.fallback)[0] !== GROUPS.tool.fallback;
        const counts = new Map();
        for (const p of list) counts.set(p.type || '', (counts.get(p.type || '') || 0) + 1);
        const [domType, domN] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
        const sameType = !!domType && domN / list.length >= 0.7 && domN < list.length;
        const base = sameType ? list.filter((p) => (p.type || '') === domType) : list;
        const followers = live?.account?.followers ?? hist.followers[hist.followers.length - 1]?.[1];
        const since = Date.now() - 7 * 864e5;
        const first = hist.followers.find((f) => Date.parse(f[0]) >= since);
        const text = buildSummary({
          list,
          med,
          hasViews: list.some((p) => p.views != null),
          rangeLabel: state.range === 'all' ? 'semua waktu' : `${state.range} hari terakhir`,
          followers,
          f7: first && followers != null ? followers - first[1] : null,
          hitRate: med ? list.filter((p) => score(p) >= med * OUTLIER).length / list.length : null,
          shareMed: median(list.map(RATES.share.fn)),
          topicRows: topicStats(list, topicRules, med, GROUPS.topic.fallback, GROUPS.topic.fallbackVerdict),
          toolRows: topicStats(list, toolRules, med, GROUPS.tool.fallback, GROUPS.tool.fallbackVerdict),
          featRows: captionFeatures(base, hasTool),
          domType,
          sameType,
          time: timeSlots(list, med),
          matchRows: matchBuckets(base, parseMatches(matchText), med),
          topicOf: (p) => topicsOf(p, topicRules, GROUPS.topic.fallback).join(', '),
          toolOf: (p) => topicsOf(p, toolRules, GROUPS.tool.fallback).join(', '),
        });
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.cssText = 'position:fixed;opacity:0';
          document.body.appendChild(ta);
          ta.select();
          try {
            ok = document.execCommand('copy');
          } catch (_e) {
            ok = false;
          }
          ta.remove();
        }
        message(
          ok
            ? `Ringkasan ${nf.format(text.length)} karakter (${list.length} post) sudah disalin. Tempel ke AI pilihanmu bersama pertanyaanmu.`
            : 'Gagal menyalin otomatis. Izinkan akses clipboard di browser lalu coba lagi.',
          !ok
        );
      });

      $('export').addEventListener('click', () => {
        const cols = [
          'date', 'caption', 'url', 'type', ...METRICS, 'share_rate', 'save_rate', 'rewatch', 'topics', 'tools',
          // kolom tambahan (di akhir supaya urutan kolom lama tidak berubah)
          'date_wib', 'hour_wib', 'weekday', 'hook', 'follows', 'profile_visits', 'avg_watch_sec', 'follow_per_1000_views',
          'lift_vs_median', 'hit', 'share_rate_pct', 'save_rate_pct', 'match', 'hours_after_match', 'caption_features',
        ];
        const allMed = median(posts.map(score));
        const matches = parseMatches(matchText);
        const toolOf = (p) => groupsOf(p, 'tool').some((t) => t !== GROUPS.tool.fallback);
        const pad2 = (n) => String(n).padStart(2, '0');
        const pctNum = (v) => (v == null ? '' : +(v * 100).toFixed(3));
        const row = (p) => {
          const t = p.date ? Date.parse(p.date) : NaN;
          const w = Number.isFinite(t) ? new Date(t + 7 * HOUR) : null; // WIB = UTC+7
          const mc = matchContext(p, matches);
          const lift = allMed ? score(p) / allMed : null;
          const fr = followRate(p);
          return {
            ...p,
            share_rate: RATES.share.fn(p),
            save_rate: RATES.save.fn(p),
            rewatch: RATES.rewatch.fn(p),
            topics: groupsOf(p, 'topic').join('; '),
            tools: groupsOf(p, 'tool').join('; '),
            date_wib: w ? `${w.getUTCFullYear()}-${pad2(w.getUTCMonth() + 1)}-${pad2(w.getUTCDate())} ${pad2(w.getUTCHours())}:${pad2(w.getUTCMinutes())}` : '',
            hour_wib: w ? w.getUTCHours() : '',
            weekday: w ? DAYS[w.getUTCDay()] : '',
            hook: hookOf(p.caption),
            profile_visits: p.visits ?? '',
            avg_watch_sec: p.watch ?? '',
            follow_per_1000_views: fr == null ? '' : +fr.toFixed(3),
            lift_vs_median: lift == null ? '' : +lift.toFixed(2),
            hit: lift == null ? '' : lift >= OUTLIER ? 1 : 0,
            share_rate_pct: pctNum(RATES.share.fn(p)),
            save_rate_pct: pctNum(RATES.save.fn(p)),
            match: mc ? mc.match.label : '',
            hours_after_match: mc ? +mc.hours.toFixed(1) : '',
            caption_features: FEATURES.filter((f) => f.test(p, toolOf)).map((f) => f.key).join('; '),
          };
        };
        const esc = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : v ?? '');
        const csv = [cols.join(','), ...posts.map(row).map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
        HTUtil.downloadBlob(new Blob(['﻿' + csv], { type: 'text/csv' }), `performa-post-${HTUtil.today()}.csv`);
      });

      // ---------- detail post ----------
      function openDetail(key) {
        const p = posts.find((q) => postKey(q) === key);
        if (!p) return;
        const list = visible();
        const med = median(list.map(score));
        const followers = live?.account?.followers;
        const snaps = hist.snaps[key];
        const peers = peersOf(posts, p);
        const ageH = p.date ? (Date.now() - Date.parse(p.date)) / HOUR : Infinity;
        const young = ageH < 48; // angka post baru masih bertambah

        // Post baru: views dibandingkan dengan post lain di umur yang sama (dari rekaman per jam), kalau ada.
        const lastSnap = snaps?.[snaps.length - 1];
        const snapAge = lastSnap && (Date.parse(lastSnap[0]) - Date.parse(p.date)) / HOUR;
        const viewsBandAtAge = young && lastSnap ? typicalBand(peers.map((q) => viewsAt(hist.snaps[postKey(q)], q, snapAge))) : null;

        const indicator = (v, band, show, note = '') => {
          const l = levelOf(v, band);
          if (!l) return { cls: '', html: `<span class="dim">${v == null ? '&nbsp;' : 'Belum cukup post pembanding'}</span>` };
          const L = LEVELS[l];
          return {
            l,
            cls: L.cls,
            html: `<span class="pd-level ${L.cls}">${icon(L.icon, 14)} ${L.label}</span><span class="dim">Biasanya ${show(band.lo)}–${show(band.hi)}${note}</span>`,
          };
        };
        const card = (label, value, ind, title = '') =>
          `<div class="stat pd-stat ${ind.cls}"${title ? ` title="${escapeHtml(title)}"` : ''}><span class="stat-label">${label}</span><span class="stat-val">${value}</span>${ind.html}</div>`;

        const levels = {};
        const metric = (label, f) => {
          const useAge = f === 'views' && viewsBandAtAge;
          const band = typicalBand(peers.map((q) => q[f]));
          let ind;
          if (useAge) ind = indicator(lastSnap[1], viewsBandAtAge, fmt, ` di umur ${Math.round(snapAge)} jam`);
          else if (young) ind = { cls: '', html: `<span class="dim">Masih bertambah${band ? ` · post lain ${fmt(band.lo)}–${fmt(band.hi)}` : ''}</span>` };
          else ind = indicator(p[f], band, fmt);
          levels[f] = ind.l;
          return card(label, fmt(p[f]), ind);
        };
        const rate = (key) => {
          const show = (v) => rateText(key, v);
          const ind = indicator(RATES[key].fn(p), typicalBand(peers.map(RATES[key].fn)), show);
          levels[key] = ind.l;
          return card(RATES[key].label, show(RATES[key].fn(p)), ind, RATES[key].hint);
        };
        const reachF = p.reach != null && followers ? p.reach / followers : null;
        const reachFInd = indicator(reachF, typicalBand(peers.map((q) => (q.reach != null && followers ? q.reach / followers : null))), times);
        const dimCard = (label, value, note, title = '') => card(label, value, { cls: '', html: `<span class="dim">${note || '&nbsp;'}</span>` }, title);
        const convCards = [
          p.follows != null ? dimCard('Follower baru', fmt(p.follows), p.views ? `${fmt1(followRate(p))} per 1.000 views` : '', 'Akun yang mulai mengikuti dari post ini') : '',
          p.visits != null ? dimCard('Kunjungan profil', fmt(p.visits), p.reach ? `${pct(p.visits / p.reach)} dari reach` : '') : '',
          p.follows != null && p.visits ? dimCard('Kunjungan → follow', pct(p.follows / p.visits), 'dari kunjungan profil') : '',
          p.watch != null ? dimCard('Rata-rata ditonton', `${fmt1(p.watch)} dtk`, 'per tayangan') : '',
        ].join('');
        const mctx = matchContext(p, parseMatches(matchText));
        const metricCards = ['Views:views', 'Reach:reach', 'Likes:likes', 'Komentar:comments', 'Shares:shares', 'Saves:saves'].map((s) => metric(...s.split(':'))).join('');
        const rateCards = ['er', 'share', 'save', 'rewatch'].map(rate).join('');
        const head = levels.views || levels.reach;
        const peerType = peers.length && peers.every((q) => q.type === p.type) && p.type ? `${p.type} ` : 'post ';
        const milestones = [1, 3, 24]
          .map((h) => ({ h, v: viewsAt(snaps, p, h), t: typicalAt(hist, posts, h, p) }))
          .filter((m) => m.v != null);

        dialog.innerHTML = `
          <div class="pd-head">
            <div>
              <p class="pd-kicker">${escapeHtml(p.type || 'Post')} · ${fdatetime(p.date)}</p>
              <h2 id="pulse-dialog-title">${escapeHtml(shortCaption(p, 80))}</h2>
            </div>
            <button class="icon-btn" data-close aria-label="Tutup">${icon('x', 20)}</button>
          </div>
          <div class="pd-body">
            <div class="pd-top">
              ${p.thumb ? `<img class="pd-thumb" src="${escapeHtml(p.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
              <div class="pd-caption">
                <p>${escapeHtml(p.caption || 'Tanpa caption')}</p>
                <div class="pd-tags">${groupsOf(p, 'topic')
                  .map((t) => `<span class="badge">${escapeHtml(t)}</span>`)
                  .join('')}${groupsOf(p, 'tool')
                  .map((t) => `<span class="badge badge-tool">${icon('sliders', 13)} ${escapeHtml(t)}</span>`)
                  .join('')}</div>
                ${mctx ? `<p class="dim">${mctx.hours < 0 ? `Diunggah ${hoursText(mctx.hours)} sebelum peluit akhir` : `${hoursText(mctx.hours)} setelah peluit akhir`}${mctx.match.label ? ` · ${escapeHtml(mctx.match.label)}` : ''}</p>` : ''}
                ${p.url ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${icon('external', 16)} Buka di Instagram</a>` : ''}
              </div>
            </div>
            ${
              head
                ? `<div class="pd-summary ${LEVELS[head].cls}">${icon(LEVELS[head].icon, 18)}<div><strong>${LEVELS[head].short}</strong><span>${
                    levels.views ? 'Views' : 'Reach'
                  } dibanding ${peers.length} ${escapeHtml(peerType)}terakhir. "Biasanya" = kisaran tengah (25%–75%) post pembanding.</span></div></div>`
                : ''
            }
            ${
              young
                ? `<p class="notice notice-warn pd-note">Post ini baru berumur ${ageH < 1 ? `${Math.round(ageH * 60)} menit` : `${Math.round(ageH)} jam`}, jadi jumlahnya masih bertambah dan belum diberi label. Rasio (share rate, save rate, dll.) sudah bisa dibandingkan${
                    viewsBandAtAge ? ', dan views dibandingkan dengan post lain di umur yang sama' : ''
                  }.</p>`
                : ''
            }
            <h3>Angka</h3>
            <div class="stats pd-stats">${metricCards}</div>
            <h3>Rasio</h3>
            <div class="stats pd-stats">
              ${rateCards}
              ${card('Reach vs followers', times(reachF), reachFInd.cls ? reachFInd : { cls: '', html: `<span class="dim">${reachF == null ? '&nbsp;' : reachF > 1 ? 'menembus non-follower' : 'sebatas followers'}</span>` }, 'reach ÷ followers; di atas 1× berarti menjangkau non-follower')}
              ${card('vs median views', times(med ? score(p) / med : null), { cls: '', html: `<span class="dim">median ${fmt(med)}</span>` })}
            </div>
            ${convCards ? `<h3>Konversi</h3><div class="stats pd-stats">${convCards}</div>` : ''}
            <h3>Kecepatan awal</h3>
            ${
              snaps?.length >= 2
                ? `<div class="pulse-chart" data-ref="pd-chart"></div>
                   ${milestones.length ? `<div class="pd-milestones">${milestones.map((m) => `<span><strong>${m.h} jam:</strong> ${fmt(m.v)} views${m.t ? ` (${times(m.v / m.t)} biasanya)` : ''}</span>`).join('')}</div>` : ''}`
                : `<p class="help">Riwayat views per jam direkam untuk post yang diunggah setelah Pulse tersambung, selama ${TRACK_HOURS} jam pertama. Post ini belum punya cukup rekaman.</p>`
            }
          </div>`;
        dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
        dialog.showModal();

        const host = dialog.querySelector('[data-ref="pd-chart"]');
        if (host) {
          const t0 = Date.parse(p.date);
          const pts = [{ x: 0, y: 0 }, ...snaps.map((s) => ({ x: (Date.parse(s[0]) - t0) / HOUR, y: s[1] }))].filter((q) => q.x >= 0);
          const maxH = pts[pts.length - 1].x;
          const cmp = [0, 0.5, 1, 2, 3, 6, 12, 24, 48, 72]
            .filter((h) => h <= maxH)
            .map((h) => ({ x: h, y: h === 0 ? 0 : typicalAt(hist, posts, h, p) }))
            .filter((q) => q.y != null);
          const hLabel = (h) => (h < 1 ? `${Math.round(h * 60)} mnt` : `${Math.round(h)} jam`);
          const geo = drawLine(host, pts, { height: 170, xLabel: hLabel, compare: cmp.length > 1 ? cmp : null, compareLabel: 'Views sejak diunggah' });
          bindLineHover(host, geo, (q) => `<strong>${fmt(q.y)} views</strong><span>${hLabel(q.x)} setelah diunggah</span>`);
          if (cmp.length > 1) host.insertAdjacentHTML('beforebegin', `<div class="pulse-legend"><span><i class="sw sw-line"></i>Post ini</span><span><i class="sw sw-med"></i>Biasanya (median post lain)</span></div>`);
        }
      }

      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) dialog.close(); // klik di luar panel
      });
      el.addEventListener('click', (e) => {
        const b = e.target.closest?.('[data-detail]');
        if (b) openDetail(b.dataset.detail);
      });

      // ---------- dashboard ----------
      function visible() {
        const since = state.range === 'all' ? 0 : Date.now() - Number(state.range) * 864e5;
        return posts.filter((p) => !since || (p.date && Date.parse(p.date) >= since)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      }

      function sorted(list) {
        const val = {
          date: (p) => p.date || '',
          views: score,
          likes: (p) => p.likes ?? -1,
          comments: (p) => p.comments ?? -1,
          shares: (p) => p.shares ?? -1,
          saves: (p) => p.saves ?? -1,
          er: (p) => engagement(p) ?? -1,
        }[state.sort];
        return [...list].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * state.dir);
      }

      function render() {
        $('clear').hidden = $('export').hidden = $('copy-ai').hidden = !posts.length;
        charts.length = 0;
        if (!posts.length) {
          dash.innerHTML = '';
          return;
        }

        const list = visible();
        const med = median(list.map(score));
        const hasViews = list.some((p) => p.views != null);
        const best = list.reduce((b, p) => (!b || score(p) > score(b) ? p : b), null);
        const ers = list.map(engagement).filter((n) => n != null);
        const sum = (f) => list.reduce((t, p) => t + (p[f] || 0), 0);
        const followers = live?.account?.followers ?? hist.followers[hist.followers.length - 1]?.[1];
        const f7 = (() => {
          const since = Date.now() - 7 * 864e5;
          const first = hist.followers.find((f) => Date.parse(f[0]) >= since);
          return first && followers != null ? followers - first[1] : null;
        })();
        const accountHits = med ? list.filter((p) => score(p) >= med * OUTLIER).length : 0;
        const accountHitRate = list.length ? accountHits / list.length : null;
        const G = GROUPS[state.group];
        const groupRows = topicStats(list, rulesFor(state.group), med, G.fallback, G.fallbackVerdict);
        const showFollow = groupRows.some((t) => t.follow != null);
        const tableList = state.filter ? list.filter((p) => groupsOf(p, state.filter.kind).includes(state.filter.name)) : list;
        const isActive = (name) => state.filter?.kind === state.group && state.filter.name === name;
        const shareMed = median(list.map(RATES.share.fn));

        const opt = (v, label, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label}</option>`;
        const th = (key, label, num) =>
          `<th${num ? ' class="num"' : ''}><button data-sort="${key}" aria-sort="${state.sort === key ? (state.dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}${
            state.sort === key ? (state.dir > 0 ? ' ↑' : ' ↓') : ''
          }</button></th>`;
        const followerChart = hist.followers.length >= 2 && Date.parse(hist.followers.at(-1)[0]) - Date.parse(hist.followers[0][0]) >= HOUR;
        const insightItems = list.length ? insights({ list, med, followers, hist, all: posts, signal }) : [];
        const toolRules = rulesFor('tool');
        const hasTool = (p) => topicsOf(p, toolRules, GROUPS.tool.fallback)[0] !== GROUPS.tool.fallback;
        // Bandingkan hanya satu jenis post kalau satu jenis mendominasi (>= 70%), supaya Foto/Carousel tidak mengacaukan Reels.
        const typeCount = new Map();
        for (const p of list) typeCount.set(p.type || '', (typeCount.get(p.type || '') || 0) + 1);
        const [domType, domN] = [...typeCount.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
        const sameType = !!domType && domN / list.length >= 0.7 && domN < list.length;
        const featBase = sameType ? list.filter((p) => (p.type || '') === domType) : list;
        const featTopics = topicStats(featBase, rulesFor('topic'), med, GROUPS.topic.fallback, GROUPS.topic.fallbackVerdict)
          .filter((t) => t.name !== GROUPS.topic.fallback && t.n >= 2 * MIN_GROUP)
          .map((t) => t.name);
        if (state.featTopic !== 'all' && !featTopics.includes(state.featTopic)) state.featTopic = 'all';
        const featList = state.featTopic === 'all' ? featBase : featBase.filter((p) => groupsOf(p, 'topic').includes(state.featTopic));
        const featRows = captionFeatures(featList, hasTool);
        const matches = parseMatches(matchText);
        const matchRows = matchBuckets(featBase, matches, med);
        const matchEditOpen = state.matchOpen || !matches.length;
        const topicRulesNow = rulesFor('topic');
        const radarRows = radar ? topicStats(list, topicRulesNow, med, GROUPS.topic.fallback, GROUPS.topic.fallbackVerdict) : [];
        const radarAgeDays = radar?.date ? Math.floor((Date.now() - Date.parse(radar.date + 'T00:00:00+07:00')) / 864e5) : null;
        const radarOpen = state.radarOpen || !radar;
        const knownEnds = new Set(parseMatches(matchText).map((m) => m.end));
        const newRadarMatches = radar ? radar.matches.filter((m) => !knownEnds.has(parseMatches(m.end)[0].end)) : [];

        dash.innerHTML = `
          <div class="stack">
            <div class="pulse-filters">
              <label class="control control-select">${icon('gauge', 18)}
                <select data-ref="range" aria-label="Periode">
                  ${opt('all', 'Semua waktu', state.range)}${opt('7', '7 hari terakhir', state.range)}${opt('30', '30 hari terakhir', state.range)}${opt('90', '90 hari terakhir', state.range)}
                </select>
              </label>
            </div>
            ${
              !list.length
                ? '<div class="notice notice-warn">Tidak ada post di filter ini.</div>'
                : `
            <div class="stats pulse-kpis">
              <div class="stat"><span class="stat-label">Followers</span><span class="stat-val">${fmt(followers)}</span>${
                f7 != null && hist.followers.length > 1 ? `<span class="dim">${signed(f7)} dalam 7 hari</span>` : ''
              }</div>
              <div class="stat"><span class="stat-label">Post</span><span class="stat-val">${nf.format(list.length)}</span></div>
              <div class="stat"><span class="stat-label">Total ${hasViews ? 'views' : 'likes'}</span><span class="stat-val">${fmt(sum(hasViews ? 'views' : 'likes'))}</span></div>
              <div class="stat"><span class="stat-label">Median per post</span><span class="stat-val">${fmt(med)}</span></div>
              <div class="stat"><span class="stat-label">Rata-rata engagement</span><span class="stat-val">${pct(ers.length ? ers.reduce((a, b) => a + b, 0) / ers.length : null)}</span></div>
              <div class="stat"><span class="stat-label">Median share rate</span><span class="stat-val">${pct(shareMed)}</span></div>
              <div class="stat" title="Persen post dengan views ≥ ${OUTLIER}× median"><span class="stat-label">Hit rate</span><span class="stat-val">${pct(accountHitRate)}</span><span class="dim">${accountHits} dari ${list.length} post</span></div>
            </div>
            ${HTUtil.block({
              icon: 'gauge',
              title: `${hasViews ? 'Views' : 'Likes'} per post`,
              actions: `<label class="check pulse-log"><input type="checkbox" data-ref="log"${state.log ? ' checked' : ''}> Skala log</label>`,
              body: `<div class="pulse-legend"><span><i class="sw sw-top"></i>≥ ${OUTLIER}× median</span><span><i class="sw"></i>Post lain</span><span><i class="sw sw-med"></i>Median</span><span class="dim">Klik batang untuk detail</span></div>
                     <div class="pulse-chart" data-ref="chart"></div>`,
            })}
            ${HTUtil.block({
              icon: 'eye',
              title: 'Insight',
              actions: `<label class="pulse-signal" title="Share rate awal post baru yang dianggap sinyal kuat">Ambang sinyal awal <input type="number" data-ref="signal" min="0.1" max="50" step="0.1" value="${(signal * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}" aria-label="Ambang sinyal awal, persen share rate"> %</label>`,
              body: `${
                insightItems.length
                  ? `<ul class="pulse-insights">${insightItems.map((t) => `<li>${t}</li>`).join('')}</ul>`
                  : '<p class="help">Insight muncul setelah ada cukup post untuk dibandingkan.</p>'
              }<p class="help pulse-note">Sinyal awal membaca share rate post terbaru selama ${SIGNAL_WINDOW_H} jam pertama (minimal ${SIGNAL_MIN_VIEWS} views) dan hanya muncul untuk post yang diunggah setelah Pulse tersambung. Ambang 1% masih dugaan dari data post yang sudah selesai; ubah sesuai pengamatanmu.</p>`,
            })}
            ${HTUtil.block({
              icon: 'eye',
              title: 'Radar tren',
              actions: `<button class="btn btn-ghost btn-sm" data-ref="radar-toggle" aria-expanded="${radarOpen}">${icon('upload', 16)} Impor radar</button>`,
              body: `
                <div class="pulse-rules" data-ref="radar-editor"${radarOpen ? '' : ' hidden'}>
                  <label class="help" for="pulse-radar-text">Tempel hasil riset tren (format JSON dari riset harian). Pulse mencocokkan tiap tren dengan topik di akunmu. Disimpan hanya di browser ini.</label>
                  <textarea id="pulse-radar-text" data-ref="radar-text" rows="6" spellcheck="false" placeholder='{"date":"2026-12-08","trends":[{"title":"...","keywords":["..."]}],"ideas":[],"matches":[]}'></textarea>
                  ${state.radarError ? `<p class="notice notice-warn">${escapeHtml(state.radarError)}</p>` : ''}
                  <div class="action-group">
                    <button class="btn btn-primary btn-sm" data-ref="radar-import">Impor</button>
                    ${radar ? '<button class="btn btn-ghost btn-sm" data-ref="radar-clear">Hapus radar</button>' : ''}
                  </div>
                </div>
                ${
                  radar
                    ? `<p class="help pulse-note">Radar ${radar.date ? escapeHtml(radar.date) : 'tanpa tanggal'}${
                        radarAgeDays != null && radarAgeDays > RADAR_STALE_DAYS ? ` · <strong>sudah ${radarAgeDays} hari, tren cepat basi</strong>` : ''
                      }.</p>
                      ${
                        radar.trends.length
                          ? `<div class="pulse-table-wrap"><table class="pulse-table">
                              <thead><tr><th>Tren</th><th>Topik di akunmu</th><th>Status</th></tr></thead>
                              <tbody>${radar.trends
                                .map((t) => {
                                  const st = radarStatus(t, radarRows, topicRulesNow, GROUPS.topic.fallback);
                                  return `<tr>
                                    <td><strong>${escapeHtml(t.title)}</strong>${t.note ? `<br><span class="dim">${escapeHtml(t.note)}</span>` : ''}${t.source ? `<br><span class="dim">Sumber: ${escapeHtml(t.source)}</span>` : ''}</td>
                                    <td>${st.topic ? `${escapeHtml(st.topic)}<br><span class="dim">${st.n} post · ${times(st.lift)} median</span>` : '–'}</td>
                                    <td><span class="badge ${st.cls}">${st.label}</span></td>
                                  </tr>`;
                                })
                                .join('')}</tbody>
                            </table></div>`
                          : ''
                      }
                      ${
                        radar.ideas.length
                          ? `<h3>Ide video</h3><ul class="pulse-insights">${radar.ideas
                              .map((i) => `<li><strong>${escapeHtml(i.title)}</strong>${i.hook ? `<br>Hook: ${escapeHtml(i.hook)}` : ''}${i.why ? `<br><span class="dim">${escapeHtml(i.why)}</span>` : ''}</li>`)
                              .join('')}</ul>`
                          : ''
                      }
                      ${
                        newRadarMatches.length
                          ? `<div class="action-group"><button class="btn btn-secondary btn-sm" data-ref="radar-addmatches">${icon('upload', 16)} Tambah ${newRadarMatches.length} laga ke jadwal</button></div>`
                          : ''
                      }
                      <p class="help pulse-note">"Cocok dan terbukti" berarti topik itu sudah Lanjutkan di datamu. Status ini membaca data akunmu, bukan meramal tren, dan tren cepat basi: pakai dalam 1–3 hari.</p>`
                    : '<p class="help pulse-note">Belum ada radar. Impor hasil riset tren harian untuk melihat mana yang cocok dengan topik terbukti di akunmu.</p>'
                }`,
            })}
            ${HTUtil.block({
              icon: 'tag',
              title: 'Kelompok post',
              actions: `<button class="btn btn-ghost btn-sm" data-ref="rules-toggle" aria-expanded="${state.rulesOpen}">${icon('sliders', 16)} Atur ${G.noun}</button>`,
              body: `
                <div class="pulse-tabs" role="tablist" aria-label="Kelompokkan berdasarkan">
                  ${Object.entries(GROUPS)
                    .map(([kind, g]) => `<button role="tab" data-group="${kind}" aria-selected="${state.group === kind}">${g.label}</button>`)
                    .join('')}
                </div>
                <div class="pulse-rules" data-ref="rules"${state.rulesOpen ? '' : ' hidden'}>
                  <label class="help" for="pulse-rules-text">Satu ${G.noun} per baris: <code>Nama: kata kunci, kata kunci</code>. Dicocokkan ke caption dan hashtag; satu post bisa masuk beberapa ${G.noun}. Post tanpa kecocokan masuk ke “${G.fallback}”.</label>
                  <textarea id="pulse-rules-text" data-ref="rules-text" rows="7" spellcheck="false">${escapeHtml(ruleText[state.group])}</textarea>
                  <div class="action-group">
                    <button class="btn btn-primary btn-sm" data-ref="rules-save">Simpan</button>
                    <button class="btn btn-ghost btn-sm" data-ref="rules-reset">Kembalikan bawaan</button>
                  </div>
                </div>
                <div class="pulse-table-wrap"><table class="pulse-table pulse-topics">
                  <thead><tr><th>${G.label}</th><th class="num">Post</th><th class="num">Median views</th><th class="num">vs median</th><th class="num" title="Persen post di kelompok ini yang views-nya ≥ ${OUTLIER}× median keseluruhan">Hit rate</th><th class="num">Share rate</th><th class="num">Save rate</th>${showFollow ? '<th class="num" title="Median follower baru per 1.000 views">Follow/1rb</th>' : ''}<th>Saran</th></tr></thead>
                  <tbody>${groupRows
                    .map(
                      (t) => `<tr class="${isActive(t.name) ? 'is-active' : ''}">
                        <td><button class="linkish" data-filter="${escapeHtml(t.name)}" title="Tampilkan post di kelompok ini">${escapeHtml(t.name)}</button></td>
                        <td class="num">${t.n}</td>
                        <td class="num">${fmt(t.median)}</td>
                        <td class="num">${times(t.lift)}</td>
                        <td class="num" title="${t.hits} dari ${t.n} post menembus ${OUTLIER}× median">${t.hits}/${t.n} · ${pct(t.hitRate)}</td>
                        <td class="num">${pct(t.share)}</td>
                        <td class="num">${pct(t.save)}</td>
                        ${showFollow ? `<td class="num">${fmt1(t.follow)}</td>` : ''}
                        <td><span class="badge ${t.verdict.cls}">${t.verdict.label}</span></td>
                      </tr>`
                    )
                    .join('')}</tbody>
                </table></div>
                <p class="help pulse-note"><strong>Hit rate</strong> = persen post di kelompok yang views-nya ≥ ${OUTLIER}× median keseluruhan (angka akun: ${pct(accountHitRate)}). Median bisa menutupi satu-dua post yang meledak, hit rate menunjukkan seberapa sering kelompok itu menghasilkan post menonjol. Kelompok kecil gampang meleset, jadi lihat juga jumlah post-nya. <strong>Lanjutkan</strong>: median views ≥ 1,3× keseluruhan, atau setara tapi share rate ≥ 1,5× median. <strong>Kurangi</strong>: ≤ 0,7×. <strong>Uji lagi</strong>: di antaranya. Butuh minimal 2 post per kelompok. “${G.fallback}” ${
                  state.group === 'tool' ? 'jadi pembanding untuk melihat apakah post dengan tool/sponsor lebih baik' : 'berisi post yang tidak cocok dengan topik mana pun'
                }.</p>`,
            })}
            ${HTUtil.block({
              icon: 'fileText',
              title: 'Fitur caption',
              actions: `<label class="control control-select">${icon('tag', 18)}
                <select data-ref="feat-topic" aria-label="Bandingkan di dalam">
                  ${opt('all', 'Semua post', state.featTopic)}${featTopics.map((t) => `<option value="${escapeHtml(t)}"${t === state.featTopic ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                </select>
              </label>`,
              body: `<div class="pulse-table-wrap"><table class="pulse-table pulse-features">
                  <thead><tr><th>Fitur</th><th class="num">Dengan</th><th class="num">Median ${hasViews ? 'views' : 'likes'}</th><th class="num">Tanpa</th><th class="num">Median ${hasViews ? 'views' : 'likes'}</th><th class="num">Selisih</th><th>Hasil</th></tr></thead>
                  <tbody>${featRows
                    .map(
                      (f) => `<tr>
                        <td>${escapeHtml(f.label)}</td>
                        <td class="num">${f.nWith}</td>
                        <td class="num">${fmt(f.medWith)}</td>
                        <td class="num">${f.nWithout}</td>
                        <td class="num">${fmt(f.medWithout)}</td>
                        <td class="num">${times(f.lift)}</td>
                        <td><span class="badge ${f.verdict.cls}">${f.verdict.label}</span></td>
                      </tr>`
                    )
                    .join('')}</tbody>
                </table></div>
                <p class="help pulse-note">Membandingkan median post dengan dan tanpa tiap fitur${sameType ? `, hanya untuk ${escapeHtml(domType)} (${featBase.length} post) supaya tidak tercampur format lain` : ''}. Hasil baru dianggap cukup kalau tiap sisi minimal ${MIN_GROUP} post. Pilih satu topik di kanan atas untuk menyingkirkan pengaruh topik (misalnya Liverpool umumnya lebih ramai dari topik lain). Ini korelasi, bukan bukti sebab-akibat; uji dulu dengan beberapa post sebelum dijadikan aturan.</p>`,
            })}
            ${HTUtil.block({
              icon: 'gauge',
              title: 'Waktu terhadap laga',
              actions: `<button class="btn btn-ghost btn-sm" data-ref="match-toggle" aria-expanded="${matchEditOpen}">${icon('sliders', 16)} Atur jadwal laga</button>`,
              body: `
                <div class="pulse-rules" data-ref="match-editor"${matchEditOpen ? '' : ' hidden'}>
                  <label class="help" for="pulse-match-text">Satu laga per baris: <code>YYYY-MM-DD HH:MM | Nama laga</code>, jam peluit akhir dalam WIB. Pulse mencocokkan tiap post ke laga yang berakhir sebelumnya (maks. ${MATCH_WINDOW_H} jam) atau yang segera berakhir (≤ 3 jam). Jadwal hanya tersimpan di browser ini.</label>
                  <textarea id="pulse-match-text" data-ref="match-text" rows="7" spellcheck="false" placeholder="2026-12-03 02:00 | Liverpool vs Sunderland">${escapeHtml(matchText)}</textarea>
                  <div class="action-group">
                    <button class="btn btn-primary btn-sm" data-ref="match-save">Simpan</button>
                    <button class="btn btn-ghost btn-sm" data-ref="match-clear">Kosongkan</button>
                  </div>
                </div>
                ${
                  matches.length
                    ? `<div class="pulse-table-wrap"><table class="pulse-table pulse-matchtime">
                        <thead><tr><th>Waktu upload</th><th class="num">Post</th><th class="num">Median ${hasViews ? 'views' : 'likes'}</th><th class="num">vs median</th><th class="num">Hit rate</th><th>Hasil</th></tr></thead>
                        <tbody>${matchRows
                          .map(
                            (r) => `<tr>
                              <td>${escapeHtml(r.label)}</td>
                              <td class="num">${r.n}</td>
                              <td class="num">${fmt(r.median)}</td>
                              <td class="num">${times(r.lift)}</td>
                              <td class="num">${r.hits}/${r.n} · ${pct(r.hitRate)}</td>
                              <td><span class="badge ${r.verdict.cls}">${r.verdict.label}</span></td>
                            </tr>`
                          )
                          .join('')}</tbody>
                      </table></div>
                      <p class="help pulse-note">Membandingkan kapan upload relatif terhadap peluit akhir${sameType ? `, hanya ${escapeHtml(domType)}` : ''}. Butuh minimal 3 post per kelompok. Hasil ini korelasi: laga besar dan upload cepat sering datang bersamaan.</p>`
                    : '<p class="help pulse-note">Isi jadwal laga (jam peluit akhir, WIB) untuk melihat apakah upload 1–3 jam setelah laga lebih unggul dari upload yang terlambat.</p>'
                }`,
            })}
            ${
              followerChart
                ? HTUtil.block({
                    icon: 'users',
                    title: 'Pertumbuhan followers',
                    body: `<div class="pulse-chart" data-ref="followers-chart"></div>
                           <p class="help pulse-note">Direkam setiap kali Pulse mengambil data (maks. tiap 15 menit selama halaman terbuka).</p>`,
                  })
                : ''
            }
            ${HTUtil.block({
              icon: 'fileText',
              title: 'Semua post',
              ref: 'posts-block',
              actions: state.filter
                ? `<button class="btn btn-secondary btn-sm" data-filter-clear>${icon('x', 16)} ${GROUPS[state.filter.kind].label}: ${escapeHtml(state.filter.name)}</button>`
                : '',
              body: `<div class="pulse-table-wrap"><table class="pulse-table">
                <thead><tr>${th('date', 'Tanggal')}<th>Post</th>${th('views', hasViews ? 'Views' : 'Likes', true)}${th('likes', 'Likes', true)}${th(
                  'comments',
                  'Komentar',
                  true
                )}${th('shares', 'Shares', true)}${th('saves', 'Saves', true)}${th('er', 'Engagement', true)}<th class="num">vs median</th><th><span class="sr-only">Detail</span></th></tr></thead>
                <tbody>${sorted(tableList)
                  .map((p) => {
                    const lift = med ? score(p) / med : null;
                    const badge = lift == null ? '–' : `<span class="badge${lift >= OUTLIER ? ' badge-good' : ''}">${times(lift)}</span>`;
                    const cap = escapeHtml(shortCaption(p));
                    const key = escapeHtml(postKey(p));
                    return `<tr>
                      <td class="nowrap">${fdate(p.date)}</td>
                      <td class="cap"><span class="plat">${escapeHtml([p.type, ...groupsOf(p, 'tool').filter((t) => t !== GROUPS.tool.fallback)].filter(Boolean).join(' · '))}</span>${p.url ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${cap}</a>` : cap}</td>
                      <td class="num">${fmt(score(p))}</td>
                      <td class="num">${fmt(p.likes)}</td>
                      <td class="num">${fmt(p.comments)}</td>
                      <td class="num">${fmt(p.shares)}</td>
                      <td class="num">${fmt(p.saves)}</td>
                      <td class="num">${pct(engagement(p))}</td>
                      <td class="num">${badge}</td>
                      <td><button class="icon-btn" data-detail="${key}" aria-label="Detail post" title="Detail">${icon('eye', 18)}</button></td>
                    </tr>`;
                  })
                  .join('')}</tbody></table></div>`,
            })}`
            }
          </div>`;

        dash.querySelector('[data-ref="range"]').addEventListener('change', (e) => {
          state.range = e.target.value;
          render();
        });
        if (!list.length) return;

        dash.querySelector('[data-ref="log"]').addEventListener('change', (e) => {
          state.log = e.target.checked;
          barChart();
        });
        dash.querySelectorAll('[data-sort]').forEach((b) =>
          b.addEventListener('click', () => {
            const k = b.dataset.sort;
            state.dir = state.sort === k ? -state.dir : -1;
            state.sort = k;
            render();
          })
        );
        dash.querySelectorAll('[data-filter]').forEach((b) =>
          b.addEventListener('click', () => {
            state.filter = isActive(b.dataset.filter) ? null : { kind: state.group, name: b.dataset.filter };
            render();
            if (state.filter) $('posts-block')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          })
        );
        dash.querySelector('[data-filter-clear]')?.addEventListener('click', () => {
          state.filter = null;
          render();
        });
        dash.querySelectorAll('[data-group]').forEach((b) =>
          b.addEventListener('click', () => {
            state.group = b.dataset.group;
            render();
          })
        );
        $('rules-toggle').addEventListener('click', () => {
          state.rulesOpen = !state.rulesOpen;
          $('rules').hidden = !state.rulesOpen;
          $('rules-toggle').setAttribute('aria-expanded', state.rulesOpen);
        });
        $('rules-save').addEventListener('click', () => {
          ruleText[state.group] = $('rules-text').value.trim() || G.def;
          store(G.key, ruleText[state.group]);
          state.filter = null;
          render();
        });
        $('signal').addEventListener('change', (e) => {
          const v = parseFloat(e.target.value) / 100;
          if (Number.isFinite(v) && v > 0 && v <= 0.5) {
            signal = v;
            store(SIGNAL_KEY, v);
          }
          render();
        });
        $('radar-toggle').addEventListener('click', () => {
          state.radarOpen = !state.radarOpen;
          render();
        });
        $('radar-import').addEventListener('click', () => {
          const r = parseRadar($('radar-text').value);
          if (!r.ok) {
            state.radarError = r.error;
            state.radarOpen = true;
            return render();
          }
          radar = r.data;
          state.radarError = '';
          state.radarOpen = false;
          store(RADAR_KEY, JSON.stringify(radar));
          render();
        });
        $('radar-clear')?.addEventListener('click', () => {
          radar = null;
          state.radarError = '';
          store(RADAR_KEY, null);
          render();
        });
        $('radar-addmatches')?.addEventListener('click', () => {
          const add = newRadarMatches.map((m) => `${m.end} | ${m.label}`.trim());
          matchText = [matchText.trim(), ...add].filter(Boolean).join('\n');
          store(MATCH_KEY, matchText);
          render();
        });
        $('match-toggle').addEventListener('click', () => {
          state.matchOpen = !state.matchOpen;
          render();
        });
        $('match-save').addEventListener('click', () => {
          matchText = $('match-text').value.trim();
          store(MATCH_KEY, matchText || null);
          render();
        });
        $('match-clear').addEventListener('click', () => {
          matchText = '';
          store(MATCH_KEY, null);
          render();
        });
        $('feat-topic').addEventListener('change', (e) => {
          state.featTopic = e.target.value;
          render();
        });
        $('rules-reset').addEventListener('click', () => {
          ruleText[state.group] = G.def;
          store(G.key, null);
          state.filter = null;
          render();
        });

        // Grafik views per post, dengan tooltip dan klik untuk detail.
        const host = $('chart');
        function barChart() {
          drawBars(host, list, med, state.log);
        }
        charts.push(barChart);
        barChart();
        host.addEventListener('pointermove', (e) => {
          const tip = host.querySelector('.pulse-tip');
          const hit = e.target.closest?.('.hit');
          host.querySelectorAll('.bar.is-hover').forEach((b) => b.classList.remove('is-hover'));
          if (!hit) {
            tip.hidden = true;
            return;
          }
          const p = list[+hit.dataset.i];
          hit.previousElementSibling.classList.add('is-hover');
          tip.innerHTML = `<strong>${fmt(score(p))} ${hasViews ? 'views' : 'likes'}</strong><span>${fdate(p.date)}${p.type ? ` · ${escapeHtml(p.type)}` : ''}</span><span>${escapeHtml(
            shortCaption(p, 70)
          )}</span><span>${fmt(p.likes)} likes · ${fmt(p.shares)} shares · ${fmt(p.saves)} saves</span>`;
          tip.hidden = false;
          const box = host.getBoundingClientRect();
          const x = e.clientX - box.left;
          tip.style.left = Math.min(Math.max(8, x - tip.offsetWidth / 2), box.width - tip.offsetWidth - 8) + 'px';
          tip.style.top = Math.max(0, e.clientY - box.top - tip.offsetHeight - 14) + 'px';
        });
        host.addEventListener('pointerleave', () => {
          const tip = host.querySelector('.pulse-tip');
          if (tip) tip.hidden = true;
          host.querySelectorAll('.bar.is-hover').forEach((b) => b.classList.remove('is-hover'));
        });
        host.addEventListener('click', (e) => {
          const hit = e.target.closest?.('.hit');
          if (hit) openDetail(postKey(list[+hit.dataset.i]));
        });

        const fHost = $('followers-chart');
        if (fHost) {
          const pts = hist.followers.map(([t, n]) => ({ x: Date.parse(t), y: n }));
          const fChart = () => {
            const geo = drawLine(fHost, pts, { xLabel: (t) => fdate(new Date(t).toISOString()), compareLabel: 'Pertumbuhan followers' });
            bindLineHover(fHost, geo, (q) => `<strong>${nf.format(q.y)} followers</strong><span>${fdatetime(new Date(q.x).toISOString())}</span>`);
          };
          charts.push(fChart);
          fChart();
        }
      }

      // Gambar ulang grafik saat lebar berubah.
      let width = dash.clientWidth;
      const resize = new ResizeObserver(() => {
        if (Math.abs(dash.clientWidth - width) > 4) {
          width = dash.clientWidth;
          charts.forEach((c) => c());
        }
      });
      resize.observe(dash);

      render();
      renderLive();
      tick();

      return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', tick);
        resize.disconnect();
        if (dialog.open) dialog.close();
      };
    },
  });
})();
