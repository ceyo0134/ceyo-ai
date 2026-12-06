// llama-server'ın önünde çalışan küçük proxy: /search (internet araması) + geri kalan her şeyi llama-server'a aktarır.
// Her istek CHAT_KEY ile korunur.
const http = require('http');
const KEY = process.env.CHAT_KEY || '';
const PORT = +(process.env.PROXY_PORT || 8081);
const UP = +(process.env.UP_PORT || 8080);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const dec = s => s
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, ' ').trim();

async function get(url, ms = 7000) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8', Accept: 'text/html,*/*' },
    signal: AbortSignal.timeout(ms),
    redirect: 'follow',
  });
  return { status: r.status, text: await r.text() };
}

async function ddg(q) {
  const { status, text } = await get('https://html.duckduckgo.com/html/?kl=tr-tr&q=' + encodeURIComponent(q));
  const out = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(text)) && out.length < 6) {
    let u = m[1];
    const g = /uddg=([^&]+)/.exec(u);
    if (g) u = decodeURIComponent(g[1]);
    else if (u.startsWith('//')) u = 'https:' + u;
    out.push({ t: dec(m[2]), u, s: dec(m[3]) });
  }
  return { out, status };
}

async function bing(q) {
  const { status, text } = await get('https://www.bing.com/search?setlang=tr&cc=TR&q=' + encodeURIComponent(q));
  const out = [];
  const blocks = text.split('<li class="b_algo"').slice(1);
  for (const b of blocks) {
    if (out.length >= 6) break;
    const a = /<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b);
    if (!a) continue;
    let u = a[1].replace(/&amp;/g, '&');
    const g = /[?&]u=a1([A-Za-z0-9_\-]+)/.exec(u);
    if (g) { try { u = Buffer.from(g[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch (_) {} }
    const p = /<p[^>]*>([\s\S]*?)<\/p>/.exec(b);
    out.push({ t: dec(a[2]), u, s: p ? dec(p[1]) : '' });
  }
  return { out, status };
}

async function pageText(u) {
  try {
    const { text } = await get(u, 5000);
    return dec(text.replace(/<(script|style|noscript|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')).slice(0, 600);
  } catch (_) { return ''; }
}

async function search(q) {
  let res = [], note = '';
  for (const fn of [ddg, bing]) {
    try {
      const r = await fn(q);
      note += fn.name + ':' + r.status + ':' + r.out.length + ' ';
      if (r.out.length) { res = r.out; break; }
    } catch (e) { note += fn.name + ':hata(' + (e.name || e.message) + ') '; }
  }
  if (res[0]) res[0].p = await pageText(res[0].u);
  return { results: res, note: note.trim() };
}

const collect = st => new Promise(r => { const c = []; st.on('data', d => c.push(d)); st.on('end', () => r(Buffer.concat(c))); });

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if ((req.headers.authorization || '') !== 'Bearer ' + KEY) {
    res.writeHead(401, CORS); return res.end('{"error":"yetkisiz"}');
  }
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/search') {
    const q = (url.searchParams.get('q') || '').slice(0, 200);
    try {
      const r = q ? await search(q) : { results: [], note: 'bos sorgu' };
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(r));
    } catch (e) {
      res.writeHead(500, CORS); res.end(JSON.stringify({ error: String(e) }));
    }
    return;
  }
  const body = req.method === 'POST' ? await collect(req) : null;
  const headers = { ...req.headers };
  if (body) headers['content-length'] = body.length;
  let stream = false;
  try { stream = JSON.parse(body).stream === true; } catch (_) {}
  const opt = { host: '127.0.0.1', port: UP, path: req.url, method: req.method, headers };
  if (stream) {
    // Model ilk kelimeyi üretene kadar tünelin bağlantıyı kesmemesi için hemen başlık + canlı tutma satırı gönder.
    res.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.write(': ok\n\n');
    const ka = setInterval(() => res.write(': ka\n\n'), 10000);
    const preq = http.request(opt, pr => {
      if (pr.statusCode !== 200) {
        collect(pr).then(b => { clearInterval(ka); res.write('data: ' + JSON.stringify({ error: b.toString().slice(0, 300) }) + '\n\n'); res.end(); });
        return;
      }
      pr.on('data', d => res.write(d));
      pr.on('end', () => { clearInterval(ka); res.end(); });
    });
    preq.on('error', e => { clearInterval(ka); res.write('data: ' + JSON.stringify({ error: String(e.message) }) + '\n\n'); res.end(); });
    res.on('close', () => { clearInterval(ka); preq.destroy(); });
    preq.end(body);
    return;
  }
  const preq = http.request(opt, pr => { res.writeHead(pr.statusCode, pr.headers); pr.pipe(res); });
  preq.on('error', () => { try { res.writeHead(502, CORS); res.end(); } catch (_) {} });
  res.on('close', () => preq.destroy());
  preq.end(body);
}).listen(PORT, '0.0.0.0', () => console.log('proxy ' + PORT));
