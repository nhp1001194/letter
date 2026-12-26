/* 访问记录脚本：把每次访问/解锁/离开写成 JSON 提交到私有日志仓库。
 * 配置在页面里的 window.__VISIT_CFG = { repo, token, page }。
 * token 未填时只在控制台打印，不影响页面。
 * 自己测试不想被记录：访问一次 页面地址?notrack=1 即可（本浏览器永久关闭上报）。
 */
(function () {
  var C = window.__VISIT_CFG || {};
  if (!C.repo) return;

  try {
    if (/[?&]notrack=1/.test(location.search)) localStorage.setItem('_lv_off', '1');
    if (localStorage.getItem('_lv_off') === '1') {
      window.__visit = function (e, x) { console.info('[visit:off]', e, x || {}); };
      return;
    }
  } catch (e) {}

  var TOKEN = C.token || '';
  var enabled = TOKEN && TOKEN.indexOf('PASTE_') !== 0;
  var API = 'https://api.github.com/repos/' + C.repo + '/contents/';
  var PAGE = C.page || 'page';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function cnParts() {
    var d = new Date(Date.now() + 8 * 3600e3); // 北京时间
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds()),
      stamp: pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds())
    };
  }
  function rand(n) { return Math.random().toString(36).slice(2, 2 + n); }

  var vid = 'na';
  try {
    vid = localStorage.getItem('_lv_vid');
    if (!vid) { vid = rand(8); localStorage.setItem('_lv_vid', vid); }
  } catch (e) {}
  var sid = rand(6);
  var t0 = Date.now();
  var geo = null;
  var leftSent = false;
  var visitSent = false;

  function device() {
    var ua = navigator.userAgent, m, os = 'Unknown', br = 'Unknown';
    if (/iPhone|iPad|iPod/.test(ua)) { m = /OS (\d+[_\d]*)/.exec(ua); os = 'iOS ' + (m ? m[1].replace(/_/g, '.') : ''); }
    else if ((m = /Android ([\d.]+)/.exec(ua))) os = 'Android ' + m[1];
    else if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
    else if ((m = /Windows NT ([\d.]+)/.exec(ua))) os = 'Windows NT ' + m[1];
    else if ((m = /Mac OS X ([\d_]+)/.exec(ua))) os = 'macOS ' + m[1].replace(/_/g, '.');
    else if (/Linux/.test(ua)) os = 'Linux';
    if ((m = /MicroMessenger\/([\d.]+)/.exec(ua))) br = 'WeChat ' + m[1];
    else if ((m = /QQ\/([\d.]+)/.exec(ua))) br = 'QQ ' + m[1];
    else if ((m = /Edg\/([\d.]+)/.exec(ua))) br = 'Edge ' + m[1];
    else if ((m = /OPR\/([\d.]+)/.exec(ua))) br = 'Opera ' + m[1];
    else if ((m = /Firefox\/([\d.]+)/.exec(ua))) br = 'Firefox ' + m[1];
    else if ((m = /Chrome\/([\d.]+)/.exec(ua))) br = 'Chrome ' + m[1];
    else if ((m = /Version\/([\d.]+).*Safari/.exec(ua))) br = 'Safari ' + m[1];
    return { os: os, browser: br };
  }
  var dev = device();

  function loadGeo() {
    fetch('https://ipwho.is/').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ip) throw 0;
      geo = { ip: j.ip, country: j.country, region: j.region, city: j.city, isp: j.connection && j.connection.isp };
    }).catch(function () {
      fetch('https://ipapi.co/json/').then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ip) throw 0;
        geo = { ip: j.ip, country: j.country_name, region: j.region, city: j.city, isp: j.org };
      }).catch(function () { geo = { error: 'ip lookup failed' }; });
    });
  }

  function b64(s) { return btoa(unescape(encodeURIComponent(s))); }

  var queue = [];
  try {
    var old = JSON.parse(localStorage.getItem('_lv_pending') || '[]');
    if (old && old.length) queue = old.slice(-30);
  } catch (e) {}

  function persist() {
    try { localStorage.setItem('_lv_pending', JSON.stringify(queue.slice(-30))); } catch (e) {}
  }

  function put(item) {
    return fetch(API + item.path, {
      method: 'PUT',
      keepalive: true,
      headers: {
        'Authorization': 'Bearer ' + TOKEN,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ message: item.msg, content: item.content, branch: C.branch || 'main' })
    }).then(function (r) {
      if (r.ok) return true;
      if (r.status === 401 || r.status === 403 || r.status === 404) {
        enabled = false; // token 失效/仓库不存在：停止上传，避免刷错误
        console.warn('[visit] 上传被拒(' + r.status + ')，检查 token 与日志仓库名');
        return true; // 丢弃，不再重试
      }
      if (r.status === 409 || r.status === 422) return true; // 路径已存在（重复提交），当作成功
      return false;
    }).catch(function () { return false; });
  }

  function flush() {
    if (!queue.length) return;
    if (!enabled) { queue.forEach(function (it) { console.info('[visit]', it.msg); }); queue = []; persist(); return; }
    var batch = queue.slice();
    Promise.all(batch.map(put)).then(function (rs) {
      queue = queue.filter(function (_, i) { return !rs[i]; });
      persist();
    });
  }

  function record(event, extra) {
    var p = cnParts();
    var rec = {
      page: PAGE,
      event: event,
      time: p.date + ' ' + p.time + ' +08:00',
      visitor: vid,
      session: sid,
      device: dev,
      ua: navigator.userAgent,
      screen: screen.width + 'x' + screen.height + '@' + (window.devicePixelRatio || 1) + 'x',
      viewport: window.innerWidth + 'x' + window.innerHeight,
      lang: navigator.language,
      tz: (Intl.DateTimeFormat().resolvedOptions().timeZone) || '',
      referrer: document.referrer || '(direct)',
      geo: geo,
      staySec: Math.round((Date.now() - t0) / 1000)
    };
    if (extra) for (var k in extra) rec[k] = extra[k];
    queue.push({
      path: 'visits/' + p.date + '/' + p.stamp + '_' + event + '_' + sid + rand(3) + '.json',
      msg: event + ' ' + PAGE + ' ' + p.date + ' ' + p.time,
      content: b64(JSON.stringify(rec, null, 2))
    });
    persist();
    flush();
  }

  window.__visit = function (event, extra) { try { record(event, extra); } catch (e) {} };

  function sendLeave() {
    if (leftSent) return;
    leftSent = true;
    if (!visitSent) { visitSent = true; record('visit', { quick: true }); }
    record('leave');
  }

  loadGeo();
  // 等 IP 归属地最多 2.5 秒再记 visit；提前离开则在 pagehide 里立即补发
  var geoWait = setInterval(function () {
    if (geo || Date.now() - t0 > 2500) {
      clearInterval(geoWait);
      if (!visitSent && !leftSent) { visitSent = true; record('visit'); }
    }
  }, 200);

  window.addEventListener('pagehide', sendLeave);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') sendLeave();
  });

  flush(); // 补传上次没发出去的记录
})();