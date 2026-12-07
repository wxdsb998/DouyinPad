/*
 * DouyinPad —— 平板控制入口（双策略）
 *
 * 策略A：抖音左下角齿轮弹出的自带设置面板（.coopPanel，登录后含「默认首页设置」
 *        等条目）底部追加「平板控制」分组。
 * 策略B：未登录 / 精选模式下抖音不渲染齿轮和面板 —— 直接在左侧栏底部注入一个
 *        与导航条同风格的「平板控制」入口，点击打开自己的深色菜单面板。
 *
 * 本模块与油猴脚本完全解耦：脚本出错不影响本入口。
 */
(function () {
  'use strict';

  if (window.__DP_SETTINGS_INSTALLED__) return;
  window.__DP_SETTINGS_INSTALLED__ = true;

  var STYLE_ID = 'dp-settings-style';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      /* 自带面板内追加的分组 */
      '.dp-section{border-top:1px solid rgba(255,255,255,.08);margin-top:6px;padding-top:4px}',
      '.dp-title{padding:3px 16px 2px;font-size:11px;line-height:16px;color:rgba(255,255,255,.35);',
      'letter-spacing:.5px}',
      '.dp-item{display:flex;align-items:center;gap:10px;height:36px;padding:0 16px;font-size:14px;',
      'color:rgba(255,255,255,.68);cursor:pointer;user-select:none;-webkit-user-select:none}',
      '.dp-item:hover{background:rgba(255,255,255,.06)}',
      '.dp-item:active{background:rgba(255,255,255,.1)}',
      '.dp-item svg{width:18px;height:18px;flex:0 0 18px;opacity:.75}',
      /* 侧栏入口 */
      '.dp-rail-entry{display:flex;flex-direction:column;align-items:center;gap:4px;width:52px;',
      'min-height:52px;padding:8px 0;margin:0 auto;cursor:pointer;flex:0 0 auto;',
      'color:rgba(255,255,255,.9);user-select:none;-webkit-user-select:none}',
      '.dp-rail-entry:hover{opacity:.85}',
      '.dp-rail-entry svg{width:24px;height:24px;opacity:.9}',
      '.dp-rail-entry span{font-size:12px;line-height:16px}',
      /* 自有菜单面板 */
      '.dp-panel{position:fixed;z-index:2147483000;background:#1d1d20;border-radius:12px;',
      'box-shadow:0 8px 32px rgba(0,0,0,.5);padding:6px 0 6px;min-width:208px;',
      'border:1px solid rgba(255,255,255,.08)}',
      '.dp-panel .dp-item{height:42px}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  var ICONS = {
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8l1.2 2.6a7 7 0 0 1 2.3.95l2.8-.7 '
      + '1.9 3.3-1.9 2.2a7 7 0 0 1 0 2.6l1.9 2.2-1.9 3.3-2.8-.7a7 7 0 0 1-2.3.95L12 21.2'
      + 'l-1.2-2.6a7 7 0 0 1-2.3-.95l-2.8.7-1.9-3.3 1.9-2.2a7 7 0 0 1 0-2.6L3.8 8.9l1.9-3.3 '
      + '2.8.7a7 7 0 0 1 2.3-.95z" stroke-linejoin="round"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/>'
      + '<line x1="4" y1="17" x2="20" y2="17"/>'
      + '<circle cx="9" cy="7" r="2" fill="currentColor" stroke="none"/>'
      + '<circle cx="15" cy="12" r="2" fill="currentColor" stroke="none"/>'
      + '<circle cx="7" cy="17" r="2" fill="currentColor" stroke="none"/></svg>',
    scripts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<path d="M8 7l-4 5 4 5M16 7l4 5-4 5M13 4l-2 16" stroke-linecap="round" '
      + 'stroke-linejoin="round"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" '
      + 'stroke-linejoin="round"/></svg>',
    reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" stroke-linecap="round" '
      + 'stroke-linejoin="round"/></svg>',
    diag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">'
      + '<circle cx="12" cy="12" r="8.5"/>'
      + '<path d="M12 10.5V16M12 7.5h.01" stroke-linecap="round"/></svg>'
  };

  var MENU_ITEMS = [
    ['settings', '打开脚本设置', '__dp_open_settings'],
    ['scripts', '脚本菜单', 'scriptsmenu'],
    ['back', '返回上一页', 'back'],
    ['home', '回到首页', 'home'],
    ['reload', '刷新页面', 'reload'],
    ['diag', '适配诊断', 'diag']
  ];

  function runAction(action) {
    if (action === '__dp_open_settings') {
      var opened = false;
      try {
        opened = !!(window.__DP_openScriptSettings && window.__DP_openScriptSettings());
      } catch (e) { /* ignore */ }
      if (!opened) {
        try {
          window.DouyinPadBridge && window.DouyinPadBridge.padAction('scriptsmenu');
        } catch (e2) { /* ignore */ }
      }
      return;
    }
    try {
      window.DouyinPadBridge
          && typeof window.DouyinPadBridge.padAction === 'function'
          && window.DouyinPadBridge.padAction(action);
    } catch (e) { /* ignore */ }
  }

  /* ---------------------------------------------------------------- *
   * 自有菜单面板（策略B/C 的弹出层）
   * ---------------------------------------------------------------- */
  var padPanel = null;

  function buildMenuPanel() {
    if (padPanel) return padPanel;
    padPanel = document.createElement('div');
    padPanel.className = 'dp-panel';
    padPanel.setAttribute('data-dp-panel', '1');
    var title = document.createElement('div');
    title.className = 'dp-title';
    title.textContent = '平板控制';
    padPanel.appendChild(title);
    MENU_ITEMS.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'dp-item';
      row.setAttribute('role', 'button');
      row.innerHTML = ICONS[item[0]] + '<span>' + item[1] + '</span>';
      row.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closePadPanel();
        runAction(item[2]);
      });
      padPanel.appendChild(row);
    });
    /* 阻断面板内部点击冒泡导致误关闭 */
    ['pointerdown', 'mousedown', 'mouseup', 'touchstart'].forEach(function (type) {
      padPanel.addEventListener(type, function (e) { e.stopPropagation(); });
    });
    document.body.appendChild(padPanel);
    return padPanel;
  }

  function closePadPanel() {
    if (padPanel && padPanel.parentNode) padPanel.parentNode.removeChild(padPanel);
  }

  function togglePadPanel(anchorRect) {
    if (padPanel && padPanel.parentNode) {
      closePadPanel();
      return;
    }
    var panel = buildMenuPanel();
    var bottom = Math.min(anchorRect ? anchorRect.bottom : window.innerHeight - 12,
        window.innerHeight - 12);
    panel.style.left = '64px';
    panel.style.top = '0px';
    panel.style.visibility = 'hidden';
    /* 等布局完成后定位 */
    requestAnimationFrame(function () {
      var h = panel.getBoundingClientRect().height;
      var top = Math.max(8, Math.min(bottom - h + 6, window.innerHeight - h - 8));
      panel.style.top = top + 'px';
      panel.style.visibility = 'visible';
    });
  }

  document.addEventListener('click', function (e) {
    if (padPanel && padPanel.parentNode) {
      var t = e.target;
      if (!(t && t.closest && t.closest('.dp-panel'))) closePadPanel();
    }
  }, true);

  /* ---------------------------------------------------------------- *
   * 策略B：往左侧栏底部注入「平板控制」入口
   * ---------------------------------------------------------------- */
  function findRail() {
    var candidates = document.querySelectorAll('div,nav,aside');
    /* 限幅：直播页 DOM 上万节点，扫描必须有上限，避免主线程抖动 */
    var limit = Math.min(candidates.length, 1500);
    for (var i = 0; i < limit; i++) {
      var el = candidates[i];
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.left > 110 || r.width > 100 || r.height < 120) continue;
      var text = el.textContent || '';
      if (text.indexOf('推荐') === -1) continue;
      if (el.querySelector('.dp-rail-entry')) return null; // 已注入过
      return el;
    }
    return null;
  }

  function buildRailEntry() {
    var entry = document.createElement('div');
    entry.className = 'dp-rail-entry';
    entry.setAttribute('data-dp-rail', '1');
    entry.innerHTML = ICONS.gear + '<span>平板控制</span>';
    entry.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      togglePadPanel(entry.getBoundingClientRect());
    });
    return entry;
  }

  var railEntryHost = null;
  var lastRailScan = 0;
  var railScanQueued = false;
  var railMiss = 0;
  var RAIL_SCAN_GAP = 2500;

  /* 轻量性能计数：适配诊断里可对比优化前后的扫描次数与长任务 */
  var perf = window.__DP_PERF__ || (window.__DP_PERF__ = {
    enhance: 0,
    railScan: 0,
    railScanMs: 0,
    panelScan: 0,
    panelScanMs: 0,
    longTasks: 0,
    longTaskMs: 0
  });
  if (!window.__DP_LONGTASK_HOOKED__ && typeof PerformanceObserver === 'function') {
    try {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          perf.longTasks++;
          perf.longTaskMs += Math.round(entry.duration || 0);
        });
      }).observe({ entryTypes: ['longtask'] });
      window.__DP_LONGTASK_HOOKED__ = true;
    } catch (e) { /* ignore */ }
  }

  /* 重扫描统一放到空闲帧：不与视频解码 / 合成抢主线程时间片 */
  function whenIdle(fn) {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(function () { fn(); }, { timeout: 1500 });
    } else {
      setTimeout(fn, 300);
    }
  }

  function nowMs() {
    return (window.performance && typeof window.performance.now === 'function')
        ? window.performance.now() : Date.now();
  }

  function installRailEntryNow() {
    railEntryHost = null;
    perf.railScan++;
    var t0 = nowMs();
    var rail = findRail();
    perf.railScanMs = Math.round(nowMs() - t0);
    if (!rail) return false;
    rail.appendChild(buildRailEntry());
    railEntryHost = rail;
    return true;
  }

  function scheduleRailInstall() {
    if (railEntryHost && railEntryHost.isConnected) return;
    railEntryHost = null;
    if (railScanQueued) return;
    /* 找不到侧栏的页面（如详情页）逐次退避，上限 6s，避免反复强制布局 */
    var gap = Math.min(RAIL_SCAN_GAP * (railMiss + 1), 6000);
    if (Date.now() - lastRailScan < gap) return;
    railScanQueued = true;
    whenIdle(function () {
      railScanQueued = false;
      if (document.hidden) return;
      lastRailScan = Date.now();
      try {
        if (installRailEntryNow()) railMiss = 0;
        else railMiss = Math.min(railMiss + 1, 3);
      } catch (e) { /* ignore */ }
    });
  }

  /* ---------------------------------------------------------------- *
   * 主循环
   * ---------------------------------------------------------------- */
  function enhance() {
    perf.enhance++;
    ensureStyle();
    enhanceNativePanel();
    scheduleRailInstall();
  }
  function isSettingsPanel(panel) {
    var text = panel.textContent || '';
    return text.indexOf('默认首页设置') !== -1
        || (text.indexOf('退出登录') !== -1 && text.indexOf('账号') !== -1)
        || text.indexOf('清除缓存') !== -1;
  }

  var lastFallbackScan = 0;
  var fallbackScanQueued = false;

  function decoratePanels(panels) {
    for (var j = 0; j < panels.length; j++) {
      var panel = panels[j];
      if (panel.querySelector('.dp-section')) continue;
      if (!isSettingsPanel(panel)) continue;
      ensureStyle();
      panel.appendChild(buildNativeSection());

      try {
        var rect = panel.getBoundingClientRect();
        var maxBottom = window.innerHeight - 8;
        if (rect.bottom > maxBottom) {
          var top = parseFloat(panel.style.top || '0') - (rect.bottom - maxBottom);
          panel.style.top = Math.max(8, top) + 'px';
        }
        if (rect.height > window.innerHeight - 16) {
          panel.style.maxHeight = (window.innerHeight - 16) + 'px';
          panel.style.overflowY = 'auto';
        }
      } catch (e) { /* ignore */ }
    }
  }

  function enhanceNativePanel() {
    var panels = null;
    try {
      panels = document.querySelectorAll('.coopPanel');
    } catch (e) { /* ignore */ }
    if (panels && panels.length) {
      decoratePanels(panels);
      return;
    }
    /* 类名改版兜底：全量 div 扫描会强制布局，直播页弹幕高频变化时必须
     * 放到空闲帧、限制候选数并降频（5s 一次），避免主线程抖动拖慢视频 */
    if (fallbackScanQueued || Date.now() - lastFallbackScan < 5000) return;
    fallbackScanQueued = true;
    whenIdle(function () {
      fallbackScanQueued = false;
      if (document.hidden) return;
      lastFallbackScan = Date.now();
      perf.panelScan++;
      var t0 = nowMs();
      var found = [];
      try {
        var all = document.querySelectorAll('div');
        for (var i = 0; i < all.length && i < 800 && found.length < 3; i++) {
          var el = all[i];
          if (!el.offsetWidth && !el.offsetHeight) continue;
          var r = el.getBoundingClientRect();
          if (r.width < 120 || r.width > 480 || r.height < 60 || r.height > 640) continue;
          var cs = window.getComputedStyle(el);
          if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
          if (isSettingsPanel(el)) found.push(el);
        }
      } catch (e) { /* ignore */ }
      perf.panelScanMs = Math.round(nowMs() - t0);
      if (found.length) decoratePanels(found);
    });
  }

  function buildNativeSection() {
    var section = document.createElement('div');
    section.className = 'dp-section';
    ['pointerdown', 'mousedown', 'mouseup', 'touchstart'].forEach(function (type) {
      section.addEventListener(type, function (e) { e.stopPropagation(); });
    });
    var title = document.createElement('div');
    title.className = 'dp-title';
    title.textContent = '平板控制';
    section.appendChild(title);
    MENU_ITEMS.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'dp-item';
      row.setAttribute('role', 'button');
      row.setAttribute('data-dp-action', item[2]);
      row.innerHTML = ICONS[item[0]] + '<span>' + item[1] + '</span>';
      row.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        runAction(item[2]);
      });
      section.appendChild(row);
    });
    return section;
  }

  /* ---------------------------------------------------------------- *
   * 主循环（唯一入口：自带面板注入 + 侧栏入口）
   * 直播页弹幕 DOM 高频变化，MutationObserver 回调里严禁同步做重扫描，
   * 这里合并为节流调度（400ms 尾沿），真正扫描交给 enhance()
   * ---------------------------------------------------------------- */
  var enhanceScheduled = false;

  function scheduleEnhance() {
    if (enhanceScheduled || document.hidden) return;
    enhanceScheduled = true;
    setTimeout(function () {
      enhanceScheduled = false;
      if (document.hidden) return;
      try { enhance(); } catch (e) { /* ignore */ }
    }, 400);
  }

  function start() {
    enhance();
    try {
      new MutationObserver(function () { scheduleEnhance(); }).observe(document.documentElement, {
        childList: true, subtree: true
      });
    } catch (e) { /* ignore */ }
    /* 观察器兜底心跳：从 1.2s 放宽到 5s；真正的重扫描已被空闲帧与限频约束 */
    setInterval(function () {
      if (document.hidden) return;
      try { enhance(); } catch (e) { /* ignore */ }
    }, 5000);
  }

  if (document.documentElement) {
    start();
  } else {
    var timer = setInterval(function () {
      if (document.documentElement) {
        clearInterval(timer);
        start();
      }
    }, 100);
  }
})();
