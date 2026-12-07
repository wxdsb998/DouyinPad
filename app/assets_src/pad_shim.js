/*
 * DouyinPad —— 油猴脚本运行时（全新实现）
 *
 * 在 document-start 阶段运行于页面主世界，职责：
 *   1. 提供完整的 GM_* API（存储 / 菜单 / 跨域请求 / 下载），供内置油猴脚本使用；
 *   2. 抹平 WebView 与桌面浏览器的能力差异（编解码能力诚实层，规避直播黑屏）；
 *   3. 汇报注入状态，供原生「适配诊断」展示。
 */
(function () {
  'use strict';

  if (window.__DP_GM_READY__) return;
  window.__DP_GM_READY__ = true;

  var SCRIPT_NAME = '抖音优化';
  var SCRIPT_VERSION = '2026.11.27';
  var APP_VERSION = '1.0.9';

  var native_ = null;
  try { native_ = window.DouyinPadBridge || null; } catch (e) { native_ = null; }

  var isTop = false;
  try { isTop = (window.top === window); } catch (e) { isTop = false; }

  function isDouyinHost() {
    try {
      var host = String(location.hostname || '').toLowerCase();
      return /(^|\.)douyin\.com$/.test(host) || /(^|\.)iesdouyin\.com$/.test(host);
    } catch (e) { return false; }
  }
  function isLiveHost() {
    try {
      return /(^|\.)live\.douyin\.com$/.test(String(location.hostname || '').toLowerCase());
    } catch (e) { return false; }
  }
  /* 信息流与直播一致：桌面 UA 会让抖音下发 AV1/HEVC，部分平板没有对应
   * 硬解或 GPU 合成路径，命中后只能软解，刷视频时表现为明显掉帧卡顿。
   * 因此所有抖音页面只上报可稳定呈现的 AVC（RTC 的 SDP 钳制仍只针对直播）。 */
  function preferHardwareAvc() {
    return isDouyinHost();
  }
  if (!isDouyinHost() || String(location.hostname).toLowerCase() === 'creator.douyin.com') {
    window.__DP_GM_READY__ = false; // 非目标站点，不注入
    return;
  }

  function logError(err) {
    try { console.error('[DouyinPad]', err); } catch (e) { /* ignore */ }
  }

  function notifyReady(state, detail) {
    window.__DP_STATE__ = { state: state, detail: detail || '', time: Date.now() };
    if (native_ && isTop) {
      try {
        native_.gmReady(JSON.stringify({ state: state, detail: detail || '' }));
      } catch (e) { logError(e); }
    }
  }

  /* ------------------------------------------------------------------ *
   * 编解码能力诚实层
   *
   * 部分机型的硬件解码器收得下 HEVC 流，但 WebView 的 GPU 合成路径呈现
   * 不出来：直播画面解码正常（帧计数前进）却整块发黑。所以直播页把
   * HEVC/AV1 一律按"不支持"上报，让抖音协商到本机可稳定呈现的 AVC 流，
   * 同时在 SDP 协商里剥离 H265/AV01 载荷并把 H.264 钳制到 720p 档。
   * ------------------------------------------------------------------ */
  var nativeMedia = {};
  try {
    nativeMedia.canPlayType = window.HTMLMediaElement
        && window.HTMLMediaElement.prototype.canPlayType;
    nativeMedia.isTypeSupported = window.MediaSource && window.MediaSource.isTypeSupported;
    nativeMedia.decodingInfo = window.MediaCapabilities
        && window.MediaCapabilities.prototype.decodingInfo;
  } catch (e) { /* ignore */ }

  function unreliableCodec(type) {
    if (!type) return false;
    var t = String(type).toLowerCase();
    return t.indexOf('hvc1') !== -1 || t.indexOf('hev1') !== -1
        || t.indexOf('hevc') !== -1 || t.indexOf('h265') !== -1
        || t.indexOf('dvh1') !== -1 || t.indexOf('dva1') !== -1
        || t.indexOf('av01') !== -1 || t.indexOf('av1') !== -1;
  }

  /* 记录真实硬件信息：用户脚本的「解锁更高画质」会伪装成 RTX 4080 / 16 核，
   * 抖音据此下发 2K/4K 高码率流。这里保留真实值，脚本执行后再还原。 */
  var realHints = {};
  try {
    realHints.hardwareConcurrency = navigator.hardwareConcurrency;
    realHints.deviceMemory = navigator.deviceMemory;
  } catch (e) { /* ignore */ }

  function restoreHardwareHints() {
    try {
      if (typeof realHints.hardwareConcurrency === 'number') {
        Object.defineProperty(navigator, 'hardwareConcurrency', {
          configurable: true,
          get: function () { return realHints.hardwareConcurrency; }
        });
      }
      if (typeof realHints.deviceMemory === 'number') {
        Object.defineProperty(navigator, 'deviceMemory', {
          configurable: true,
          get: function () { return realHints.deviceMemory; }
        });
      }
    } catch (e) { /* ignore */ }
  }

  function applyCodecHonesty() {
    try {
      if (nativeMedia.canPlayType && preferHardwareAvc()) {
        window.HTMLMediaElement.prototype.canPlayType = function (type) {
          if (unreliableCodec(type)) return '';
          return nativeMedia.canPlayType.call(this, type);
        };
      }
      if (nativeMedia.isTypeSupported && window.MediaSource && preferHardwareAvc()) {
        window.MediaSource.isTypeSupported = function (type) {
          if (unreliableCodec(type)) return false;
          return nativeMedia.isTypeSupported.call(window.MediaSource, type);
        };
      }
      if (nativeMedia.decodingInfo && preferHardwareAvc()) {
        window.MediaCapabilities.prototype.decodingInfo = function (config) {
          try {
            if (config && config.video && unreliableCodec(config.video.contentType)) {
              return Promise.resolve({ supported: false, smooth: false, powerEfficient: false });
            }
          } catch (e) { /* ignore */ }
          return nativeMedia.decodingInfo.call(this, config);
        };
      }
    } catch (e) { /* ignore */ }
  }

  applyCodecHonesty();

  /* RTC 能力过滤 + SDP 钳制（直播黑屏的关键修复） */
  try {
    ['RTCRtpReceiver', 'RTCRtpSender'].forEach(function (name) {
      var ctor = window[name];
      if (!ctor || typeof ctor.getCapabilities !== 'function') return;
      var orig = ctor.getCapabilities;
      ctor.getCapabilities = function (kind) {
        var caps = orig.call(this, kind);
        try {
          if (kind === 'video' && isLiveHost() && caps && caps.codecs) {
            var kept = [];
            for (var i = 0; i < caps.codecs.length; i++) {
              var mime = String(caps.codecs[i].mimeType || '').toLowerCase();
              if (mime.indexOf('h265') !== -1 || mime.indexOf('hevc') !== -1
                      || mime.indexOf('av01') !== -1) continue;
              kept.push(caps.codecs[i]);
            }
            caps.codecs = kept;
          }
        } catch (e) { /* ignore */ }
        return caps;
      };
    });
  } catch (e) { /* ignore */ }

  function mungeSdp(sdp) {
    try {
      if (!sdp) return sdp;
      var lines = String(sdp).split('\r\n');
      var banned = {};
      var haveBan = false;
      for (var i = 0; i < lines.length; i++) {
        var m = /^a=rtpmap:(\d+)\s+(H265|HEVC|AV01)\//i.exec(lines[i]);
        if (m) { banned[m[1]] = true; haveBan = true; }
      }
      var out = [];
      for (var j = 0; j < lines.length; j++) {
        var line = lines[j];
        if (/^m=video /.test(line)) {
          var parts = line.split(' ');
          var kept = [];
          for (var k = 0; k < parts.length; k++) {
            if (k < 3 || !banned[parts[k]]) kept.push(parts[k]);
          }
          out.push(kept.join(' '));
          continue;
        }
        var pt = /^a=(rtpmap|fmtp|rtcp-fb):(\d+)/.exec(line);
        if (haveBan && pt && banned[pt[2]]) continue;
        /* H.264 钳制到 720p 档（max-fs 3600 = 1280x720 像素数，max-mbps 108000） */
        if (/^a=fmtp:/.test(line) && /profile-level-id/i.test(line)) {
          if (/max-fs=/.test(line)) line = line.replace(/max-fs=\d+/, 'max-fs=3600');
          else line = line + ';max-fs=3600';
          if (/max-mbps=/.test(line)) line = line.replace(/max-mbps=\d+/, 'max-mbps=108000');
          else line = line + ';max-mbps=108000';
        }
        out.push(line);
      }
      return out.join('\r\n');
    } catch (e) { return sdp; }
  }

  try {
    if (window.RTCPeerConnection && window.RTCPeerConnection.prototype) {
      ['setRemoteDescription', 'setLocalDescription'].forEach(function (name) {
        var orig = window.RTCPeerConnection.prototype[name];
        if (typeof orig !== 'function') return;
        window.RTCPeerConnection.prototype[name] = function (desc) {
          try {
            if (desc && desc.sdp && isLiveHost()) {
              desc = { type: desc.type, sdp: mungeSdp(desc.sdp) };
            }
          } catch (e) { /* ignore */ }
          return orig.call(this, desc);
        };
      });
    }
  } catch (e) { /* ignore */ }

  /* ------------------------------------------------------------------ *
   * 平板伪装：桌面平台标识，让抖音网页版走桌面布局而不是弹"下载 App"
   * ------------------------------------------------------------------ */
  try {
    Object.defineProperty(navigator, 'platform', {
      get: function () { return 'Win32'; }, configurable: true
    });
  } catch (e) { /* ignore */ }
  try {
    if (navigator.userAgentData) {
      Object.defineProperty(navigator.userAgentData, 'platform', {
        get: function () { return 'Windows'; }, configurable: true
      });
      Object.defineProperty(navigator.userAgentData, 'mobile', {
        get: function () { return false; }, configurable: true
      });
    }
  } catch (e) { /* ignore */ }

  function injectShellStyle() {
    try {
      if (document.getElementById('dp-shell-style')) return;
      var css = [
        'html{-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}',
        '::-webkit-scrollbar{width:10px;height:10px}',
        '::-webkit-scrollbar-thumb{background:rgba(255,255,255,.24);border-radius:6px}',
        '::-webkit-scrollbar-track{background:transparent}',
        '[class*="openApp"],[class*="open-app"],[class*="downloadApp"],[class*="download-app"],',
        '[id*="openApp"],[id*="downloadApp"],[class*="appDownload"],[class*="app-download"]{display:none!important}'
      ].join('');
      var style = document.createElement('style');
      style.id = 'dp-shell-style';
      style.type = 'text/css';
      style.appendChild(document.createTextNode(css));
      (document.head || document.documentElement).appendChild(style);
    } catch (e) { logError(e); }
  }

  /* 直播页：装饰性动态背景画布在 WebView 里可能盖住视频层，直接隐藏 */
  function injectLiveStyle() {
    if (!isLiveHost()) return;
    try {
      if (document.getElementById('dp-live-style')) return;
      var style = document.createElement('style');
      style.id = 'dp-live-style';
      style.textContent = '.douyin-player-dynamic-background{display:none!important}';
      (document.head || document.documentElement).appendChild(style);
    } catch (e) { /* ignore */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      injectShellStyle();
      injectLiveStyle();
    }, { once: true });
  } else {
    injectShellStyle();
    injectLiveStyle();
  }

  /* ------------------------------------------------------------------ *
   * GM 存储（localStorage 直写 + 原生 SharedPreferences 持久化）
   * ------------------------------------------------------------------ */
  var LS_PREFIX = 'dp_gm_';

  function encodeValue(value) {
    try { return JSON.stringify({ __dp: 1, v: value }); }
    catch (e) { return JSON.stringify({ __dp: 1, v: String(value) }); }
  }
  function decodeValue(raw, fallback) {
    if (raw === null || raw === undefined) return fallback;
    try {
      var obj = JSON.parse(raw);
      if (obj && obj.__dp === 1 && Object.prototype.hasOwnProperty.call(obj, 'v')) return obj.v;
      return obj;
    } catch (e) { return raw; }
  }

  function lsGet(key) {
    try { return localStorage.getItem(LS_PREFIX + key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(LS_PREFIX + key, value); } catch (e) { /* ignore */ }
  }
  function lsDelete(key) {
    try { localStorage.removeItem(LS_PREFIX + key); } catch (e) { /* ignore */ }
  }

  function rawGet(key) {
    if (native_) { try { return native_.gmGetValue(String(key)); } catch (e) { logError(e); } }
    return lsGet(key);
  }
  function rawSet(key, value) {
    if (native_) { try { native_.gmSetValue(String(key), String(value)); return; } catch (e) { logError(e); } }
    lsSet(key, String(value));
  }
  function rawDelete(key) {
    if (native_) { try { native_.gmDeleteValue(String(key)); return; } catch (e) { logError(e); } }
    lsDelete(key);
  }
  function rawKeys() {
    if (native_) {
      try {
        var arr = JSON.parse(native_.gmListValues() || '[]');
        return arr.map(String);
      } catch (e) { logError(e); }
    }
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LS_PREFIX) === 0) out.push(k.slice(LS_PREFIX.length));
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  var valueListeners = Object.create(null);
  var valueListenerSeq = 0;

  function fireValueChange(key, oldValue, newValue) {
    var list = valueListeners[key];
    if (!list) return;
    list.slice().forEach(function (entry) {
      try { entry.cb(key, oldValue, newValue, false); } catch (e) { logError(e); }
    });
  }

  function GM_getValue(key, defaultValue) {
    return decodeValue(rawGet(String(key)), defaultValue);
  }
  function GM_setValue(key, value) {
    var k = String(key);
    var oldValue = decodeValue(rawGet(k), undefined);
    rawSet(k, encodeValue(value));
    fireValueChange(k, oldValue, value);
  }
  function GM_deleteValue(key) {
    var k = String(key);
    var oldValue = decodeValue(rawGet(k), undefined);
    rawDelete(k);
    fireValueChange(k, oldValue, undefined);
  }
  function GM_listValues() { return rawKeys(); }
  function GM_setValues(values) {
    if (!values || typeof values !== 'object') return;
    Object.keys(values).forEach(function (k) { GM_setValue(k, values[k]); });
  }
  function GM_addValueChangeListener(key, callback) {
    var k = String(key);
    var id = 'v' + (++valueListenerSeq);
    if (!valueListeners[k]) valueListeners[k] = [];
    valueListeners[k].push({ id: id, cb: callback });
    return id;
  }
  function GM_removeValueChangeListener(listenerId) {
    Object.keys(valueListeners).forEach(function (k) {
      valueListeners[k] = valueListeners[k].filter(function (entry) {
        return entry.id !== listenerId;
      });
      if (!valueListeners[k].length) delete valueListeners[k];
    });
  }

  /* ------------------------------------------------------------------ *
   * GM 菜单（脚本注册的命令，供「脚本菜单」和「打开脚本设置」调用）
   * ------------------------------------------------------------------ */
  var menuItems = [];
  var menuSeq = 0;

  function notifyMenu() {
    if (!native_ || !isTop) return;
    try {
      native_.gmMenuChanged(JSON.stringify(menuItems.map(function (item) {
        return { id: item.id, name: item.name };
      })));
    } catch (e) { logError(e); }
  }

  function GM_registerMenuCommand(name, callback) {
    var id = 'm' + (++menuSeq);
    menuItems.push({
      id: id,
      name: String(name == null ? '' : name),
      cb: typeof callback === 'function' ? callback : null
    });
    notifyMenu();
    return id;
  }
  function GM_unregisterMenuCommand(menuId) {
    for (var i = menuItems.length - 1; i >= 0; i--) {
      if (menuItems[i].id === menuId) menuItems.splice(i, 1);
    }
    notifyMenu();
  }

  window.__DP_runMenu = function (menuId) {
    var item = null;
    for (var i = 0; i < menuItems.length; i++) {
      if (menuItems[i].id === menuId) { item = menuItems[i]; break; }
    }
    if (item && item.cb) {
      try { item.cb({}); } catch (e) { logError(e); }
    }
    notifyMenu();
  };

  window.__DP_menuNames = function () {
    return menuItems.map(function (item) { return item.name; });
  };

  /* 直接唤出脚本设置面板：找脚本注册的「⚙ 设置」菜单命令并触发 */
  window.__DP_openScriptSettings = function () {
    var target = null;
    for (var i = 0; i < menuItems.length; i++) {
      var name = menuItems[i].name;
      if (name.indexOf('设置') !== -1 && name.indexOf('移动端') === -1
              && name.indexOf('Player') === -1) {
        target = menuItems[i];
        if (name.replace(/[^A-Za-z\u4e00-\u9fa5]/g, '') === '设置') break;
      }
    }
    if (target && target.cb) {
      try { target.cb({}); } catch (e) { logError(e); }
      return true;
    }
    return false;
  };

  /* ------------------------------------------------------------------ *
   * GM_xmlhttpRequest（原生 HttpURLConnection 后端，无跨域限制）
   * ------------------------------------------------------------------ */
  var xhrStore = Object.create(null);
  var requestSeq = 0;

  function b64ToBytes(b64) {
    var binary = atob(b64 || '');
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  function b64ToText(b64) {
    return new TextDecoder('utf-8').decode(b64ToBytes(b64));
  }

  function GM_xmlhttpRequest(details) {
    if (!details || !details.url) throw new Error('GM_xmlhttpRequest: url is required');
    var id = 'x' + (++requestSeq) + '_' + Date.now().toString(36);
    xhrStore[id] = details;
    var payload = {
      method: String(details.method || 'GET').toUpperCase(),
      url: String(details.url),
      headers: details.headers || null,
      data: details.data == null ? null
          : (typeof details.data === 'string' ? details.data : String(details.data)),
      timeout: Number(details.timeout) || 30000,
      responseType: details.responseType || 'text'
    };
    if (native_) {
      try {
        native_.gmXhr(id, JSON.stringify(payload));
      } catch (e) {
        delete xhrStore[id];
        throw e;
      }
    } else {
      fetchFallback(id, payload);
    }
    return {
      abort: function () { delete xhrStore[id]; }
    };
  }

  function fetchFallback(id, payload) {
    var options = { method: payload.method, headers: payload.headers || {}, credentials: 'include' };
    if (payload.data != null && payload.method !== 'GET') options.body = payload.data;
    fetch(payload.url, options).then(function (resp) {
      return resp.text().then(function (text) {
        var cb = xhrStore[id];
        if (!cb) return;
        delete xhrStore[id];
        if (typeof cb.onload === 'function') {
          cb.onload({
            readyState: 4, status: resp.status, statusText: resp.statusText,
            finalUrl: resp.url, responseHeaders: '', responseText: text, response: text
          });
        }
      });
    }).catch(function (err) {
      var cb = xhrStore[id];
      if (!cb) return;
      delete xhrStore[id];
      if (typeof cb.onerror === 'function') cb.onerror({ error: String(err), status: 0 });
    });
  }

  window.__DP_xhrCallback = function (id, payloadB64) {
    var details = xhrStore[id];
    if (!details) return;
    delete xhrStore[id];
    var payload;
    try {
      payload = JSON.parse(b64ToText(payloadB64));
    } catch (e) {
      if (typeof details.onerror === 'function') details.onerror({ error: 'invalid response' });
      return;
    }
    if (payload.error) {
      var errorObj = { error: String(payload.error), status: 0, statusText: '',
        responseText: '', responseHeaders: '' };
      if (typeof details.onerror === 'function') details.onerror(errorObj);
      return;
    }
    var response = {
      readyState: 4,
      status: Number(payload.status) || 0,
      statusText: payload.statusText || '',
      finalUrl: payload.finalUrl || '',
      responseHeaders: payload.headers || ''
    };
    if (payload.bodyB64 != null) {
      var buffer = b64ToBytes(payload.bodyB64).buffer;
      response.response = payload.responseType === 'blob'
          ? new Blob([buffer], { type: payload.mime || '' }) : buffer;
      response.responseText = '';
    } else {
      var text = payload.text == null ? '' : payload.text;
      response.responseText = text;
      response.response = text;
      if (payload.responseType === 'json') {
        try { response.response = JSON.parse(text); } catch (e) { response.response = null; }
      }
    }
    if (typeof details.onreadystatechange === 'function') {
      try {
        details.onreadystatechange({
          readyState: 4, status: response.status, statusText: response.statusText,
          responseHeaders: response.responseHeaders
        });
      } catch (e) { logError(e); }
    }
    if (typeof details.onload === 'function') details.onload(response);
  };

  /* ------------------------------------------------------------------ *
   * GM_download（原生 MediaStore 后端，保存到公共下载目录）
   * ------------------------------------------------------------------ */
  var downloadStore = Object.create(null);

  function GM_download(details) {
    if (!details || !details.url) throw new Error('GM_download: url is required');
    var id = 'd' + (++requestSeq) + '_' + Date.now().toString(36);
    downloadStore[id] = details;
    var payload = {
      url: String(details.url),
      name: details.name == null ? '' : String(details.name)
    };
    if (native_) {
      try {
        native_.gmDownload(id, JSON.stringify(payload));
      } catch (e) {
        delete downloadStore[id];
        throw e;
      }
    } else {
      var anchor = document.createElement('a');
      anchor.href = payload.url;
      if (payload.name) anchor.download = payload.name;
      anchor.target = '_blank';
      anchor.rel = 'noopener';
      anchor.click();
      setTimeout(function () {
        var cb = downloadStore[id];
        if (!cb) return;
        delete downloadStore[id];
        if (typeof cb.onload === 'function') cb.onload({ finalUrl: payload.url });
      }, 800);
    }
    return { abort: function () { delete downloadStore[id]; } };
  }

  window.__DP_downloadDone = function (id, payloadB64) {
    var details = downloadStore[id];
    if (!details) return;
    delete downloadStore[id];
    var payload;
    try { payload = JSON.parse(b64ToText(payloadB64)); }
    catch (e) { payload = { ok: false, error: 'invalid response' }; }
    if (payload.ok) {
      if (typeof details.onload === 'function') details.onload(payload);
    } else if (typeof details.onerror === 'function') {
      details.onerror({ error: payload.error || 'download failed' });
    }
  };

  /* ------------------------------------------------------------------ *
   * GM_info / unsafeWindow / 空实现
   * ------------------------------------------------------------------ */
  var GM_info = {
    script: {
      name: SCRIPT_NAME,
      version: SCRIPT_VERSION,
      description: '视频过滤，包括广告、直播或自定义规则，屏蔽登录弹窗、自定义视频清晰度等',
      author: 'WhiteSevs',
      license: 'GPL-3.0-only'
    },
    scriptHandler: 'DouyinPad WebView ' + APP_VERSION,
    version: APP_VERSION,
    scriptMetaStr: ''
  };

  window.unsafeWindow = window;
  window.GM_info = GM_info;
  window.GM_getValue = GM_getValue;
  window.GM_setValue = GM_setValue;
  window.GM_setValues = GM_setValues;
  window.GM_deleteValue = GM_deleteValue;
  window.GM_listValues = GM_listValues;
  window.GM_addValueChangeListener = GM_addValueChangeListener;
  window.GM_removeValueChangeListener = GM_removeValueChangeListener;
  window.GM_registerMenuCommand = GM_registerMenuCommand;
  window.GM_unregisterMenuCommand = GM_unregisterMenuCommand;
  window.GM_xmlhttpRequest = GM_xmlhttpRequest;
  window.GM_download = GM_download;
  window.GM_getResourceText = function () { return ''; };

  /* ------------------------------------------------------------------ *
   * 诊断数据（原生「适配诊断」对话框读取）
   * ------------------------------------------------------------------ */
  window.__DP_diag = function () {
    return JSON.stringify({
      injected: true,
      top: isTop,
      native: !!native_,
      state: (window.__DP_STATE__ || {}).state || 'bootstrap',
      script: SCRIPT_NAME,
      scriptVersion: SCRIPT_VERSION,
      appVersion: APP_VERSION,
      url: location.href,
      title: document.title,
      readyState: document.readyState,
      menuCount: menuItems.length,
      menus: menuItems.map(function (item) { return item.name; }),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio
      },
      videos: (function () {
        try {
          return Array.prototype.map.call(document.querySelectorAll('video'), function (v, i) {
            var r = v.getBoundingClientRect();
            var q = null;
            try {
              q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
            } catch (e) { /* ignore */ }
            return {
              i: i,
              rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
              wh: [v.videoWidth, v.videoHeight],
              readyState: v.readyState,
              paused: v.paused,
              webrtc: !!v.srcObject,
              frames: q ? q.totalVideoFrames : -1,
              dropped: q ? q.droppedVideoFrames : -1
            };
          });
        } catch (e) { return [{ error: String(e) }]; }
      })(),
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      perf: window.__DP_PERF__ || null
    });
  };

  notifyReady('bootstrap');

  /* ------------------------------------------------------------------ *
   * 启动油猴脚本：等 documentElement 就绪（document-start 时 <html> 可能
   * 还没解析出来，脚本内部的 DOMUtils 需要它）
   * ------------------------------------------------------------------ */
  function runWhenDocumentReady(fn) {
    if (document.documentElement) {
      fn();
      return;
    }
    var attempts = 0;
    var timer = setInterval(function () {
      attempts++;
      if (document.documentElement || attempts > 300) {
        clearInterval(timer);
        fn();
      }
    }, 16);
  }

  /* ------------------------------------------------------------------ *
   * 应用默认设置（仅当用户从未改过对应设置时写入，之后尊重用户选择）：
   * 1. 「解锁更高画质」默认关闭：它会伪装 GPU/CPU、并让抖音认为 HEVC/AV1
   *    可平滑硬解，从而下发 2K/4K 高码率流，平板只能软解 → 明显卡顿。
   * 2. 视频清晰度默认「智能」：脚本原默认是「超清 4K」，会持续把
   *    sessionStorage 的 MANUAL_SWITCH 写成最高档。
   * 3. 手机模式默认开启：平板竖屏下使用更接近原生的移动端布局。
   * ------------------------------------------------------------------ */
  function seedDefaultSettings() {
    var key = 'GM_Panel';
    var cfg = null;
    try { cfg = GM_getValue(key, null); } catch (e) { cfg = null; }
    if (!cfg || typeof cfg !== 'object') cfg = {};
    var changed = false;
    /* 「解锁更高画质」默认关闭 */
    if (!Object.prototype.hasOwnProperty.call(cfg, 'dy-hook-higher-quality')) {
      cfg['dy-hook-higher-quality'] = false;
      changed = true;
    }
    /* 视频清晰度默认「智能」(0)：脚本原默认 -2 是「超清 4K」，会持续把
     * MANUAL_SWITCH 写成最高档，平板解码高码率流会明显掉帧 */
    if (!Object.prototype.hasOwnProperty.call(cfg, 'chooseVideoDefinition')) {
      cfg['chooseVideoDefinition'] = 0;
      changed = true;
    }
    /* 手机模式默认开启 */
    if (!Object.prototype.hasOwnProperty.call(cfg, 'mobileMode')) {
      cfg['mobileMode'] = true;
      changed = true;
    }
    if (changed) {
      try { GM_setValue(key, cfg); } catch (e) { /* ignore */ }
    }
  }

  /* ------------------------------------------------------------------ *
   * 屏幕常亮看门狗：WebView 播放视频不会像浏览器那样持有唤醒锁，
   * 需要宿主设置 FLAG_KEEP_SCREEN_ON。事件驱动 + 低频轮询通知原生。
   * ------------------------------------------------------------------ */
  function startMediaWatchdog() {
    if (window.__DP_MEDIA_WATCHDOG__) return;
    window.__DP_MEDIA_WATCHDOG__ = true;
    var state = false;
    var check = function () {
      if (document.hidden) return;
      var playing = false;
      try {
        var vs = document.querySelectorAll('video');
        for (var i = 0; i < vs.length; i++) {
          var v = vs[i];
          if (!v.paused && !v.ended && v.readyState > 2 && v.videoWidth > 0) {
            playing = true;
            break;
          }
        }
      } catch (e) { /* ignore */ }
      if (playing === state) return;
      state = playing;
      try {
        var bridge = window.DouyinPadBridge;
        if (bridge && typeof bridge.setKeepScreenOn === 'function') {
          bridge.setKeepScreenOn(playing);
        }
      } catch (e) { /* ignore */ }
    };
    /* 事件驱动为主；3s 轮询只处理播放器内部状态变化，避免 1s 一次的常态唤醒 */
    setInterval(check, 3000);
    document.addEventListener('visibilitychange', check, true);
    ['play', 'playing', 'pause', 'ended'].forEach(function (type) {
      document.addEventListener(type, check, true);
    });
  }

  /* ------------------------------------------------------------------ *
   * 启动入口：暴露 __DP_start，由 bundle 末尾（用户脚本与菜单模块定义之后）
   * 统一调用。避免在 documentElement 已存在时，启动器先于后续定义执行。
   * ------------------------------------------------------------------ */
  window.__DP_start = function () {
    runWhenDocumentReady(function () {
      try { seedDefaultSettings(); } catch (err) { /* ignore */ }
      try {
        startMediaWatchdog();
      } catch (err) { /* ignore */ }
      try {
        if (typeof window.__DP_runUserScript === 'function') {
          window.__DP_runUserScript();
        }
      } catch (err) {
        logError(err);
        try {
          window.__DP_ERROR__ = String((err && err.stack) || err);
        } catch (e) { /* ignore */ }
        notifyReady('error', window.__DP_ERROR__);
      }
      /* 用户脚本可能再次覆盖能力检测（解锁更高画质），这里重新压一遍，
       * 保证 HEVC/AV1 不会被误报为可平滑硬解 */
      try {
        applyCodecHonesty();
        restoreHardwareHints();
      } catch (err) { /* ignore */ }
      /* 平板控制入口与油猴脚本解耦：脚本失败不影响菜单注入 */
      try {
        if (typeof window.__DP_runPadMenu === 'function') {
          window.__DP_runPadMenu();
        }
      } catch (err) {
        logError(err);
      }
      notifyReady('ready');
    });
  };
})();
