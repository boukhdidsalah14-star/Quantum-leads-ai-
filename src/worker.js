// Quantum Leads AI — Cloudflare Worker
// Finder (public sources) + lead tracker + reply helper. Nothing is ever sent automatically.

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const now = () => new Date().toISOString();
const UA = 'Mozilla/5.0 (compatible; QuantumLeadsAI/2.0)';
const clip = (s, n) => String(s ?? '').slice(0, n);
const opt = (s, n) => (s === undefined || s === null ? null : clip(s, n));

/* ---------- schema (self-healing, so no manual migration is needed) ---------- */
let schemaReady = null;
function ensureSchema(env) {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    const run = sql => env.DB.prepare(sql).run();
    await run(`CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT DEFAULT '', email TEXT DEFAULT '', source TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'New', notes TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await run(`CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, audience TEXT DEFAULT '', message TEXT DEFAULT '', approved INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    await run(`CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, event TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT NOT NULL)`);
    await run(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')`);
    const { results } = await env.DB.prepare('PRAGMA table_info(leads)').all();
    const have = new Set(results.map(c => c.name));
    const add = {
      handle: "TEXT DEFAULT ''",
      url: "TEXT DEFAULT ''",
      snippet: "TEXT DEFAULT ''",
      topic: "TEXT DEFAULT ''",
      platform: "TEXT DEFAULT ''",
      score: 'INTEGER DEFAULT 0',
      contacted_at: "TEXT DEFAULT ''",
      reply_draft: "TEXT DEFAULT ''",
    };
    for (const [col, def] of Object.entries(add)) {
      if (!have.has(col)) await run(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
    }
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_url ON leads(url) WHERE url <> ''`);
  })().catch(e => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

async function log(env, event, detail = '') {
  await env.DB.prepare('INSERT INTO activity(id,event,detail,created_at) VALUES(?,?,?,?)')
    .bind(crypto.randomUUID(), event, clip(detail, 300), now())
    .run();
}

/* ---------- topic + intent scoring ---------- */
const TOPICS = [
  ['memecoin', /\b(meme ?coins?|pump\.?fun|solana|\bsol\b|dex ?screener|degen|100x|airdrop|shitcoin|raydium|jupiter|bonk|pepe|wif)\b/i],
  ['binary', /\b(binary options?|pocket ?option|iq ?option|quotex|deriv|olymp ?trade|binomo|expert ?option)\b/i],
  ['forex', /\b(forex|fx|pips?|eur ?usd|gbp ?usd|xau ?usd|gold trading|mt4|mt5|metatrader|scalping|prop firm)\b/i],
];
const INTENT = [
  [/\b(looking for|need|want|anyone know|any ?one know|recommend|suggest|which|best|help|how (do|to|can)|where (can|to)|beginner|new to|just started|starting|advice|tips?)\b/i, 18],
  [/\?/, 10],
  [/\b(signals?|bot|app|platform|tool|scanner|tracker|copy ?trad\w*|alerts?|screener)\b/i, 18],
  [/\b(lost|rugged|scammed|blew|liquidated)\b/i, 6],
];
const PROMOTER = /(dm me|join (my|our)|whatsapp|guaranteed|100% (profit|win)|risk[- ]free|vip (group|signals?)|t\.me\/|telegram\.me\/)/i;

function detectTopic(text) {
  for (const [name, re] of TOPICS) if (re.test(text)) return name;
  return '';
}
function scoreText(text) {
  let s = 0;
  for (const [re, pts] of INTENT) if (re.test(text)) s += pts;
  if (detectTopic(text)) s += 15;
  if (PROMOTER.test(text)) s -= 35;
  return Math.max(0, Math.min(100, s));
}
const stripHtml = h =>
  String(h || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/* ---------- public-source fetchers (no logins, no private data) ---------- */
async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json', ...headers }, cf: { cacheTtl: 120 } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function fromReddit(q) {
  let d;
  try {
    d = await getJson(`https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&sort=new&limit=40&t=month&raw_json=1`);
  } catch (e) {
    throw new Error(`Reddit refused the request (${e.message}). Reddit often blocks cloud servers; use Mastodon or Bluesky.`);
  }
  return (d.data?.children || [])
    .map(c => c.data)
    .filter(p => p && p.author && p.author !== '[deleted]' && p.author !== 'AutoModerator')
    .map(p => ({
      platform: 'Reddit',
      handle: 'u/' + p.author,
      url: 'https://www.reddit.com' + p.permalink,
      text: clip(`${p.title}. ${p.selftext || ''}`.replace(/\s+/g, ' '), 500),
      created: new Date(p.created_utc * 1000).toISOString(),
      context: 'r/' + p.subreddit,
    }));
}

async function fromMastodon(q) {
  const tags = [...new Set(q.toLowerCase().split(/[\s,#]+/).map(t => t.replace(/[^a-z0-9]/g, '')).filter(t => t.length > 2))].slice(0, 3);
  if (!tags.length) throw new Error('Add at least one keyword (it is searched as a hashtag).');
  const out = [];
  await Promise.all(
    tags.map(async tag => {
      try {
        const rows = await getJson(`https://mastodon.social/api/v1/timelines/tag/${tag}?limit=40`);
        for (const s of rows) {
          if (s.reblog || s.account?.bot) continue;
          out.push({
            platform: 'Mastodon',
            handle: '@' + s.account.acct,
            url: s.url,
            text: clip(stripHtml(s.content), 500),
            created: s.created_at,
            context: '#' + tag,
          });
        }
      } catch {}
    }),
  );
  if (!out.length) throw new Error('Mastodon returned nothing for those hashtags.');
  return out;
}

async function fromBluesky(q) {
  let d;
  try {
    d = await getJson(`https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&limit=40&sort=latest`);
  } catch (e) {
    throw new Error(`Bluesky search was refused (${e.message}). Try again later or use Mastodon.`);
  }
  return (d.posts || []).map(p => ({
    platform: 'Bluesky',
    handle: '@' + p.author.handle,
    url: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split('/').pop()}`,
    text: clip(p.record?.text || '', 500),
    created: p.record?.createdAt || p.indexedAt,
    context: '',
  }));
}

async function fromTelegram(q) {
  const names = [...new Set(q.split(/[\s,]+/).map(x => x.replace(/^.*t\.me\/(s\/)?/i, '').replace(/^@/, '').replace(/[^\w]/g, '')).filter(Boolean))].slice(0, 3);
  if (!names.length) throw new Error('Enter public channel names, for example: @channelname');
  const out = [];
  await Promise.all(
    names.map(async name => {
      try {
        const r = await fetch(`https://t.me/s/${name}`, { headers: { 'user-agent': UA } });
        if (!r.ok) return;
        const html = await r.text();
        for (const block of html.split('tgme_widget_message_wrap').slice(1)) {
          const post = block.match(/data-post="([^"]+)"/)?.[1];
          const text = block.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];
          const when = block.match(/datetime="([^"]+)"/)?.[1];
          if (!post || !text) continue;
          out.push({ platform: 'Telegram', handle: '@' + name, url: 'https://t.me/' + post, text: clip(stripHtml(text), 500), created: when || '', context: 'public channel' });
        }
      } catch {}
    }),
  );
  if (!out.length) throw new Error('No public posts found. The channel must be public and have a web preview.');
  return out;
}

const SOURCES = { reddit: fromReddit, mastodon: fromMastodon, bluesky: fromBluesky, telegram: fromTelegram };

/* ---------- reply helper ---------- */
async function getSettings(env) {
  const { results } = await env.DB.prepare('SELECT key,value FROM settings').all();
  return Object.fromEntries(results.map(r => [r.key, r.value]));
}

function templateReply(lead, s, tone) {
  const app = s.app_name || 'my app';
  const link = s.link ? ` Here it is if you want to look: ${s.link}` : '';
  const who = (lead.handle || '').replace(/^u\//, '');
  const hello = tone === 'short' ? `Hey ${who},` : `Hi ${who}, saw your post and thought this might help.`;
  const pitch = s.pitch ? s.pitch.trim().replace(/\.?$/, '.') : '';
  const angle =
    pitch ||
    {
      memecoin: 'It helps you track new memecoins and wallets so you can see what is moving before you decide.',
      forex: 'It keeps forex charts and signals in one place.',
      binary: 'It puts charts and signals in one place, mainly for learning how the markets move.',
    }[lead.topic] ||
    'It might fit what you are looking for.';
  return `${hello} I'm the developer of ${app}. ${angle}${link}\n\nNo pressure at all, and trading is risky so never put in more than you can afford to lose.`;
}

async function makeReply(env, lead, tone) {
  const s = await getSettings(env);
  if (env.AI) {
    try {
      const out = await env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
        messages: [
          {
            role: 'system',
            content:
              'You write short, friendly, human replies to a public social media post for the developer of a trading app. Rules: disclose that you are the developer; never promise profits or guaranteed returns; never pressure; no hype or emojis spam; max 70 words; include the link only if one is provided; mention that trading is risky only if it fits naturally; output only the reply text.',
          },
          {
            role: 'user',
            content: `My app: ${s.app_name || 'trading app'}\nWhat it does: ${s.pitch || 'memecoin tracking, forex and binary trading tools'}\nLink: ${s.link || '(none)'}\nTone: ${tone || 'friendly'}\n\nTheir public post (${lead.platform}):\n"${clip(lead.snippet, 400)}"`,
          },
        ],
      });
      const text = String(out.response || '').trim();
      if (text) return { reply: text, mode: 'ai' };
    } catch {}
  }
  return { reply: templateReply(lead, s, tone), mode: 'template' };
}

/* ---------- routes ---------- */
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const p = u.pathname;
    const m = req.method;

    if (p === '/api/health' && m === 'GET')
      return json({ ok: true, app: 'Quantum Leads AI', database: !!env.DB, ai: !!env.AI, locked: !!env.APP_KEY, version: 'cloudflare-2' });
    if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);

    if (env.APP_KEY && req.headers.get('x-app-key') !== env.APP_KEY) return json({ error: 'Access key required.' }, 401);

    try {
      await ensureSchema(env);
      const body = () => req.json().catch(() => ({}));

      /* finder */
      if (p === '/api/finder' && m === 'POST') {
        const x = await body();
        const q = clip(x.q, 120).trim();
        if (!q) return json({ error: 'Type what to search for.' }, 400);
        let raw;
        if (x.source === 'all') {
          const runs = await Promise.allSettled(['mastodon', 'bluesky', 'reddit'].map(k => SOURCES[k](q)));
          raw = runs.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
          if (!raw.length) return json({ error: 'No source returned posts. Try different keywords.' }, 502);
        } else {
          const fn = SOURCES[x.source];
          if (!fn) return json({ error: 'Unknown source.' }, 400);
          raw = await fn(q);
        }
        const { results } = await env.DB.prepare("SELECT url FROM leads WHERE url<>''").all();
        const saved = new Set(results.map(r => r.url));
        const seen = new Set();
        const items = raw
          .filter(r => r.url && r.text && !seen.has(r.url) && seen.add(r.url))
          .map(r => ({ ...r, topic: detectTopic(r.text), score: scoreText(r.text), saved: saved.has(r.url) }))
          .sort((a, b) => b.score - a.score);
        return json({ items });
      }
      if (p === '/api/finder/save' && m === 'POST') {
        const x = await body();
        const items = (x.items || []).slice(0, 100);
        if (!items.length) return json({ error: 'Nothing to save.' }, 400);
        const t = now();
        const stmt = env.DB.prepare(
          'INSERT OR IGNORE INTO leads(id,name,company,email,source,status,notes,created_at,updated_at,handle,url,snippet,topic,platform,score) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        );
        const res = await env.DB.batch(
          items.map(i => stmt.bind(crypto.randomUUID(), clip(i.handle, 80) || 'unknown', '', '', clip(i.platform, 30), 'New', '', t, t, clip(i.handle, 80), clip(i.url, 400), clip(i.text, 500), clip(i.topic, 20), clip(i.platform, 30), Number(i.score) || 0)),
        );
        const added = res.reduce((n, r) => n + (r.meta?.changes || 0), 0);
        await log(env, 'finder.saved', `${added} new leads`);
        return json({ added, skipped: items.length - added });
      }

      /* leads */
      if (p === '/api/leads' && m === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 1500').all();
        return json(results);
      }
      if (p === '/api/leads' && m === 'POST') {
        const x = await body();
        const name = (x.name || x.handle || '').trim();
        if (!name) return json({ error: 'Lead name is required.' }, 400);
        const id = crypto.randomUUID();
        const t = now();
        await env.DB.prepare(
          'INSERT INTO leads(id,name,company,email,source,status,notes,created_at,updated_at,handle,url,snippet,topic,platform,score) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        )
          .bind(id, clip(name, 120), clip(x.company, 120), clip(x.email, 160), clip(x.source, 60), x.status || 'New', clip(x.notes, 2000), t, t, clip(x.handle, 80), clip(x.url, 400), clip(x.snippet, 500), clip(x.topic, 20), clip(x.platform, 30), Number(x.score) || 0)
          .run();
        await log(env, 'lead.created', name);
        return json({ id }, 201);
      }
      const lm = p.match(/^\/api\/leads\/([\w-]+)$/);
      if (lm) {
        const id = lm[1];
        if (m === 'PUT') {
          const x = await body();
          const t = now();
          const contacted = x.status === 'Contacted' ? `CASE WHEN contacted_at='' THEN '${t}' ELSE contacted_at END` : 'contacted_at';
          await env.DB.prepare(
            `UPDATE leads SET name=COALESCE(NULLIF(?,''),name),company=COALESCE(?,company),email=COALESCE(?,email),source=COALESCE(?,source),status=?,notes=COALESCE(?,notes),topic=COALESCE(?,topic),reply_draft=COALESCE(?,reply_draft),contacted_at=${contacted},updated_at=? WHERE id=?`,
          )
            .bind(clip(x.name, 120), opt(x.company, 120), opt(x.email, 160), opt(x.source, 60), x.status || 'New', opt(x.notes, 2000), opt(x.topic, 20), opt(x.reply_draft, 2000), t, id)
            .run();
          return json({ ok: true });
        }
        if (m === 'DELETE') {
          await env.DB.prepare('DELETE FROM leads WHERE id=?').bind(id).run();
          await log(env, 'lead.deleted', id);
          return json({ ok: true });
        }
      }
      const rm = p.match(/^\/api\/leads\/([\w-]+)\/reply$/);
      if (rm && m === 'POST') {
        const x = await body();
        const lead = await env.DB.prepare('SELECT * FROM leads WHERE id=?').bind(rm[1]).first();
        if (!lead) return json({ error: 'Lead not found.' }, 404);
        const out = await makeReply(env, lead, x.tone);
        await env.DB.prepare('UPDATE leads SET reply_draft=?,updated_at=? WHERE id=?').bind(out.reply, now(), lead.id).run();
        return json(out);
      }

      /* settings */
      if (p === '/api/settings' && m === 'GET') return json(await getSettings(env));
      if (p === '/api/settings' && m === 'PUT') {
        const x = await body();
        const stmt = env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
        await env.DB.batch(['app_name', 'pitch', 'link'].map(k => stmt.bind(k, clip(x[k], 400))));
        return json({ ok: true });
      }

      /* campaigns (kept from v1) */
      if (p === '/api/campaigns' && m === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM campaigns ORDER BY created_at DESC').all();
        return json(results);
      }
      if (p === '/api/campaigns' && m === 'POST') {
        const x = await body();
        if (!x.name?.trim()) return json({ error: 'Campaign name is required.' }, 400);
        const id = crypto.randomUUID();
        const t = now();
        await env.DB.prepare('INSERT INTO campaigns(id,name,audience,message,approved,created_at,updated_at) VALUES(?,?,?,?,0,?,?)').bind(id, clip(x.name, 120), clip(x.audience, 500), clip(x.message, 2000), t, t).run();
        return json({ id }, 201);
      }
      const cm = p.match(/^\/api\/campaigns\/([\w-]+)\/(approve|delete)$/);
      if (cm && m === 'POST') {
        if (cm[2] === 'approve') {
          await env.DB.prepare('UPDATE campaigns SET approved=1,updated_at=? WHERE id=?').bind(now(), cm[1]).run();
          return json({ ok: true });
        }
        await env.DB.prepare('DELETE FROM campaigns WHERE id=?').bind(cm[1]).run();
        return json({ ok: true });
      }

      if (p === '/api/activity' && m === 'GET') {
        const { results } = await env.DB.prepare('SELECT * FROM activity ORDER BY created_at DESC LIMIT 50').all();
        return json(results);
      }

      return json({ error: 'API route not found.' }, 404);
    } catch (e) {
      return json({ error: e.message || 'Server error.' }, 500);
    }
  },
};
