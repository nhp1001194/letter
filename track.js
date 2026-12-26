/* 访问记录脚本：把访问/解锁/离开事件 POST 给 Cloudflare Worker，
 * 由 Worker 用它的环境密钥写进私有日志仓库。页面里不含任何密钥。
 *
 * 配置在页面的 window.__VISIT_CFG = { endpoint: '...', page: 'letter' }
 * endpoint 未配置时只在控制台打印，不影响页面显示。
 *
 * 自己测试不想被记录：访问一次 页面地址?notrack=1（本浏览器永久关闭上报）
 */
(function () {
  var C = window.__VISIT_CFG || {};
  var ENDPOINT = C.endpoint || '';
  var ENABLED = !!ENDPOINT && ENDPOINT.indexOf('PASTE_') !== 0;

  try {
    if (/[?&]notrack=1/.test(location.search)) localStorage.setItem('_lv_off', '1');
    if (localStorage.getItem('_lv_off') === '1') {
      window.__visit = function (e, x) { console.info('[visit:off]', e, x || {}); };
      return;
    }
  } catch (e) {}

  var PAGE = C.page || 'page';

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function cnNow() {
    var d = new Date(Date.now() + 8 * 3600e3);
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds())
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
  var sentVisit = false;
  var sentLeave = false;

  function device() {
    var ua = navigator.userAgent, m, os = 'Unknown', br = 'Unknown';
    if (/iPhone|iPad|iPod/.test(ua)) { m = /OS (\d+[_\d]*)/.exec(ua); os = 'iOS ' + (m ? m[1].replace(/_/g, '.') : ''); }
    else if ((m = /Android ([\d.]+)/.exec(ua))) os = 'Android ' + m[1];
    else if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
    else if ((m = /Windows NT ([\d.]+)/.exec(ua))) os = 'Windows NT ' + m[1];
    else if ((m = /Mac OS X ([\d_.]+)/.exec(ua))) os = 'macOS ' + m[1].replace(/_/g, '.');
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

  var queue = [];
  try { queue = JSON.parse(localStorage.getItem('_lv_pending') || '[]').slice(-20); } catch (e) {}
  function persist() { try { localStorage.setItem('_lv_pending', JSON.stringify(queue.slice(-20))); } catch (e) {} }

  function send(rec) {
    if (!ENABLED) { console.info('[visit]', rec.event, rec); return; }
    fetch(ENDPOINT, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ rec: rec })
    }).catch(function () { /* 失败就算了，不打扰访客 */ });
  }

  function flush() {
    if (!queue.length) return;
    var batch = queue.slice();
    queue = [];
    persist();
    batch.forEach(send);
  }

  function record(event, extra) {
    var p = cnNow();
    var rec = {
      page: PAGE,
      event: event,
      time: p.date + ' ' + p.time + ' +08:00',
      visitor: vid,
      session: sid,
      os: dev.os,
      browser: dev.browser,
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
    send(rec);
  }

  window.__visit = function (event, extra) { try { record(event, extra); } catch (e) {} };

  function onLeave() {
    if (sentLeave) return;
    sentLeave = true;
    if (!sentVisit) { sentVisit = true; record('visit', { quick: true }); }
    record('leave');
  }

  loadGeo();
  // 等 IP 归属地最多 2.5 秒；提前离开就在 pagehide 补发
  var timer = setInterval(function () {
    if (geo || Date.now() - t0 > 2500) {
      clearInterval(timer);
      if (!sentVisit && !sentLeave) { sentVisit = true; record('visit'); }
    }
  }, 200);

  window.addEventListener('pagehide', onLeave);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') onLeave();
  });

  flush();
})();