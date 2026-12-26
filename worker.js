/**
 * Cloudflare Worker —— letter 站点访问统计中转
 *
 * 作用：接收网页 POST 过来的访问记录，用环境变量里的 GitHub token
 *      写进私有仓库 letter-visits。网页源码里不含任何密钥。
 *
 * 需要配置的环境变量（在 Cloudflare 控制台 Variables and Secrets 里加）：
 *   GH_TOKEN   = GitHub 细粒度令牌（只授 letter-visits 的 Contents: Read and write）
 *   GH_REPO    = nhp1001194/letter-visits
 *   ALLOW_ORIGIN = https://nhp1001194.github.io   （可选，默认值就是它）
 */

export default {
  async fetch(request, env) {
    const origin = env.ALLOW_ORIGIN || 'https://nhp1001194.github.io';
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'method not allowed' }, 405, cors);
    }

    // 只接受自己站点的请求
    const ref = request.headers.get('Origin') || request.headers.get('Referer') || '';
    if (ref && !ref.startsWith(origin) && !ref.startsWith('http://localhost') && !ref.startsWith('http://127.0.0.1')) {
      return json({ ok: false, error: 'origin not allowed' }, 403, cors);
    }

    let body;
    try {
      body = await request.json();
    } catch (e) {
      return json({ ok: false, error: 'bad json' }, 400, cors);
    }

    const rec = body && body.rec;
    if (!rec || typeof rec !== 'object') {
      return json({ ok: false, error: 'no record' }, 400, cors);
    }

    // 简单限流：单条记录不超过 8KB
    const text = JSON.stringify(rec, null, 2);
    if (text.length > 8000) {
      return json({ ok: false, error: 'too large' }, 413, cors);
    }

    const now = new Date(Date.now() + 8 * 3600e3);
    const p = (n) => String(n).padStart(2, '0');
    const date = `${now.getUTCFullYear()}-${p(now.getUTCMonth() + 1)}-${p(now.getUTCDate())}`;
    const stamp = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
    const rnd = Math.random().toString(36).slice(2, 6);
    const ev = String(rec.event || 'event').replace(/[^a-zA-Z_]/g, '');
    const path = `visits/${date}/${stamp}_${ev}_${rnd}.json`;

    const repo = env.GH_REPO || 'nhp1001194/letter-visits';
    const url = `https://api.github.com/repos/${repo}/contents/${path}`;

    const ghResp = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'letter-visit-worker',
      },
      body: JSON.stringify({
        message: `${ev} ${date} ${stamp}`,
        content: btoa(unescape(encodeURIComponent(text))),
        branch: 'main',
      }),
    });

    if (!ghResp.ok) {
      const errText = await ghResp.text();
      return json({ ok: false, error: `github ${ghResp.status}`, detail: errText.slice(0, 300) }, 502, cors);
    }

    return json({ ok: true, path }, 200, cors);
  },
};

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json' }, extra || {}),
  });
}
