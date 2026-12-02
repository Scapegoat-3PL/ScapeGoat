/**
 * Scapegoat remote embed loader.
 * Served at https://scapegoat3plwarehouserates.com/embed.js
 *
 * Paste a mount element and this script. The loader fills each mount with the
 * quote card. Warehouse pages keep a static attribution link outside the mount.
 *
 * ES5, no dependencies. Safe to include more than once, including after a
 * caching plugin defers, combines, or injects the markup late.
 */
(function () {
  'use strict';

  if (window.ScapeGoatEmbed && window.ScapeGoatEmbed._booted) {
    try {
      window.ScapeGoatEmbed.scan();
    } catch (err) {}
    return;
  }

  var CONFIG_URL = 'https://scapegoat3plwarehouserates.com/embed-config.json';
  var HANDLER_SRC = 'https://cdn.jotfor.ms/s/umd/latest/for-form-embed-handler.js';
  var JOTFORM_ORIGIN = 'https://form.jotform.com/';
  var DEFAULT_TITLE = 'Instant 3PL Warehouse Rate Quote';
  var DEFAULT_HEIGHT = 1020;
  var DEFAULT_MOBILE_HEIGHT = 1080;
  var STYLE_ID = 'sg-embed-styles';
  var CACHE_WINDOW_MS = 60000;
  var CONFIG_TIMEOUT_MS = 8000;

  var configState = 'idle';
  var configData = null;
  var configWaiters = [];
  var handlerQueue = [];
  var handlerLoading = false;
  var scanQueued = false;
  var watching = false;
  var frameSeq = 0;

  var api = window.ScapeGoatEmbed = {
    _booted: true,
    scan: function () {}
  };

  function trim(value) {
    return String(value == null ? '' : value).replace(/^\s+|\s+$/g, '');
  }

  function cleanSlug(value) {
    var slug = trim(value).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return '';
    return slug;
  }

  function cleanFormId(value) {
    var id = trim(value);
    if (!/^[0-9]{6,24}$/.test(id)) return '';
    return id;
  }

  function cleanUrl(value) {
    var url = trim(value);
    if (!url || !/^https:\/\/[^\s"'<>\\]+$/.test(url)) return '';
    return url;
  }

  function cleanTitle(value) {
    var title = trim(value);
    if (!title) return DEFAULT_TITLE;
    if (title.length > 180) title = title.substring(0, 180);
    return title;
  }

  function positiveInt(value, fallback) {
    var n = parseInt(value, 10);
    if (isNaN(n) || n < 200 || n > 4000) return fallback;
    return n;
  }

  function isPlainObject(value) {
    return !!value && Object.prototype.toString.call(value) === '[object Object]';
  }

  function inDocument(el) {
    var root = document.documentElement;
    if (!el || !root) return false;
    if (el === root) return true;
    return !!(root.contains && root.contains(el));
  }

  function addClass(el, name) {
    if (el.classList) {
      el.classList.add(name);
      return;
    }
    var current = el.className;
    if (typeof current !== 'string') current = '';
    if ((' ' + current + ' ').indexOf(' ' + name + ' ') === -1) {
      el.className = current ? current + ' ' + name : name;
    }
  }

  function setVars(el, height, mobileHeight) {
    if (!el.style || !el.style.setProperty) return;
    el.style.setProperty('--sg-height', height + 'px');
    el.style.setProperty('--sg-mobile-height', mobileHeight + 'px');
  }

  function findFrame(el) {
    var child = el.firstChild;
    while (child) {
      if (child.nodeType === 1 && String(child.tagName || '').toLowerCase() === 'iframe') {
        return child;
      }
      child = child.nextSibling;
    }
    return null;
  }

  function clearChildren(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function signature(opts) {
    return [opts.formId, opts.url, opts.height, opts.mobileHeight, opts.title].join('\n');
  }

  function cssText() {
    return [
      '.sg-embed-card{',
      'width:100%;',
      'height:var(--sg-height,1020px);',
      'padding:20px;',
      'background-color:#FFFFFF;',
      'border:4px solid #1A202C;',
      'box-shadow:10px 10px 0px #1A202C;',
      'box-sizing:border-box;',
      'overflow:hidden;',
      '}',
      '.sg-embed-card > iframe{',
      'width:100%!important;',
      'min-width:100%!important;',
      'height:100%!important;',
      'border:none!important;',
      '}',
      '@media (max-width:768px){',
      '.sg-embed-card{',
      'height:var(--sg-mobile-height,1080px);',
      'padding:12px 8px;',
      'border-width:3px;',
      'box-shadow:5px 5px 0px #1A202C;',
      '}',
      '}'
    ].join('');
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.type = 'text/css';
    if (style.styleSheet) {
      style.styleSheet.cssText = cssText();
    } else {
      style.appendChild(document.createTextNode(cssText()));
    }
    var parent = document.head || document.getElementsByTagName('head')[0] || document.documentElement;
    if (parent) parent.appendChild(style);
  }

  function fromElement(el) {
    return {
      formId: cleanFormId(el.getAttribute('data-sg-form')),
      url: cleanUrl(el.getAttribute('data-sg-url')),
      height: positiveInt(el.getAttribute('data-sg-height'), DEFAULT_HEIGHT),
      mobileHeight: positiveInt(el.getAttribute('data-sg-mobile-height'), DEFAULT_MOBILE_HEIGHT),
      title: cleanTitle(el.getAttribute('data-sg-title'))
    };
  }

  function fromConfig(entry) {
    return {
      formId: cleanFormId(entry.formId),
      url: cleanUrl(entry.url),
      height: positiveInt(entry.height, DEFAULT_HEIGHT),
      mobileHeight: positiveInt(entry.mobileHeight, DEFAULT_MOBILE_HEIGHT),
      title: cleanTitle(entry.title)
    };
  }

  function usable(opts) {
    return !!(opts && (opts.formId || opts.url));
  }

  function readEntry(cfg, slug) {
    if (!isPlainObject(cfg) || !slug) return null;
    if (!Object.prototype.hasOwnProperty.call(cfg, slug)) return null;
    if (!isPlainObject(cfg[slug])) return null;
    return cfg[slug];
  }

  function uniqueFrameId(formId, el) {
    var base = 'JotFormIFrame-' + formId;
    var existing = document.getElementById(base);
    if (!existing || (el && findFrame(el) === existing)) return base;
    var n = 2;
    var id = base + '-' + n;
    existing = document.getElementById(id);
    while (existing && !(el && findFrame(el) === existing)) {
      n += 1;
      id = base + '-' + n;
      existing = document.getElementById(id);
      if (n > 50) break;
    }
    return id;
  }

  function nextCustomId() {
    frameSeq += 1;
    var id = 'sg-embed-frame-' + frameSeq;
    while (document.getElementById(id)) {
      frameSeq += 1;
      id = 'sg-embed-frame-' + frameSeq;
    }
    return id;
  }

  function isJotformSrc(src) {
    return src.indexOf(JOTFORM_ORIGIN) === 0;
  }

  function flushHandlerQueue() {
    if (typeof window.jotformEmbedHandler !== 'function') return false;
    var queue = handlerQueue.slice();
    handlerQueue = [];
    handlerLoading = false;
    for (var i = 0; i < queue.length; i++) {
      try {
        queue[i]();
      } catch (err) {}
    }
    return true;
  }

  function whenHandler(fn) {
    if (typeof window.jotformEmbedHandler === 'function') {
      fn();
      return;
    }
    handlerQueue.push(fn);
    if (handlerLoading) return;
    handlerLoading = true;

    var scripts = document.getElementsByTagName('script');
    var existing = null;
    var i;
    for (i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('for-form-embed-handler.js') !== -1) {
        existing = scripts[i];
        break;
      }
    }

    var script = existing;
    if (!script) {
      script = document.createElement('script');
      script.src = HANDLER_SRC;
      script.async = true;
      script.setAttribute('data-cfasync', 'false');
      script.setAttribute('data-noptimize', '1');
      script.setAttribute('data-no-optimize', '1');
      script.setAttribute('nowprocket', '');
      var parent = document.head || document.getElementsByTagName('head')[0] || document.body || document.documentElement;
      if (parent) parent.appendChild(script);
    }

    var tries = 0;
    var timer = setInterval(function () {
      tries += 1;
      if (flushHandlerQueue() || tries > 50) {
        clearInterval(timer);
        if (typeof window.jotformEmbedHandler !== 'function') {
          handlerQueue = [];
          handlerLoading = false;
        }
      }
    }, 100);

    if (script.addEventListener) {
      script.addEventListener('load', function () {
        flushHandlerQueue();
      });
      script.addEventListener('error', function () {
        clearInterval(timer);
        handlerQueue = [];
        handlerLoading = false;
      });
    }
  }

  function bindHandler(frameId) {
    var selector = "iframe[id='" + frameId + "']";
    whenHandler(function () {
      window.jotformEmbedHandler(selector, JOTFORM_ORIGIN);
    });
  }

  function markDone(el) {
    el.setAttribute('data-sg-loaded', 'true');
    el.removeAttribute('data-sg-pending');
  }

  function showUnavailable(el) {
    if (!inDocument(el) || el.getAttribute('data-sg-loaded') === 'true') return;
    clearChildren(el);
    var message = document.createElement('p');
    message.className = 'sg-embed-message';
    message.appendChild(document.createTextNode('Quote form is temporarily unavailable.'));
    el.appendChild(message);
    markDone(el);
  }

  function paint(el, opts) {
    if (!inDocument(el) || !usable(opts)) return;

    ensureStyles();
    var sig = signature(opts);
    var src = opts.url || (JOTFORM_ORIGIN + opts.formId + '?nojump');
    var frame = findFrame(el);

    if (el.getAttribute('data-sg-sig') === sig && frame && frame.getAttribute('src') === src) {
      markDone(el);
      return;
    }

    addClass(el, 'sg-embed-card');
    setVars(el, opts.height, opts.mobileHeight);

    if (frame && frame.getAttribute('src') === src) {
      frame.setAttribute('title', opts.title);
      if ('title' in frame) frame.title = opts.title;
      el.setAttribute('data-sg-sig', sig);
      markDone(el);
      return;
    }

    var frameId = opts.formId ? uniqueFrameId(opts.formId, el) : nextCustomId();
    clearChildren(el);

    frame = document.createElement('iframe');
    frame.id = frameId;
    frame.setAttribute('id', frameId);
    frame.setAttribute('title', opts.title);
    if ('title' in frame) frame.title = opts.title;
    frame.setAttribute('src', src);
    frame.setAttribute('allowtransparency', 'true');
    frame.setAttribute('frameborder', '0');
    frame.setAttribute('scrolling', 'no');
    frame.setAttribute('style', 'width:100%!important;min-width:100%!important;height:100%!important;border:none!important;');
    el.appendChild(frame);

    el.setAttribute('data-sg-sig', sig);
    markDone(el);

    if (isJotformSrc(src)) bindHandler(frameId);
  }

  function finishConfig(data) {
    configData = data;
    configState = data ? 'ready' : 'failed';
    var waiters = configWaiters.slice();
    configWaiters = [];
    for (var i = 0; i < waiters.length; i++) {
      try {
        waiters[i](configData);
      } catch (err) {}
    }
  }

  function loadConfig(callback) {
    if (configState === 'ready' || configState === 'failed') {
      callback(configData);
      return;
    }
    configWaiters.push(callback);
    if (configState === 'loading') return;
    configState = 'loading';

    var settled = false;
    function settle(data) {
      if (settled) return;
      settled = true;
      finishConfig(data);
    }

    var xhr;
    try {
      xhr = new XMLHttpRequest();
    } catch (err) {
      settle(null);
      return;
    }

    var bust = Math.floor(new Date().getTime() / CACHE_WINDOW_MS);
    try {
      xhr.open('GET', CONFIG_URL + '?v=' + bust, true);
    } catch (openErr) {
      settle(null);
      return;
    }

    try {
      xhr.timeout = CONFIG_TIMEOUT_MS;
    } catch (timeoutErr) {}
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || settled) return;
      if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {
        try {
          var parsed = JSON.parse(xhr.responseText);
          if (isPlainObject(parsed)) {
            settle(parsed);
            return;
          }
        } catch (parseErr) {}
      }
      settle(null);
    };
    xhr.onerror = function () { settle(null); };
    xhr.ontimeout = function () { settle(null); };

    try {
      xhr.send();
    } catch (sendErr) {
      settle(null);
    }
  }

  function applyRemote(el, slug, direct) {
    loadConfig(function (cfg) {
      if (!inDocument(el) || el.getAttribute('data-sg-loaded') === 'true') return;
      try {
        var entry = readEntry(cfg, slug);
        var remote = entry ? fromConfig(entry) : null;
        if (remote && usable(remote)) {
          paint(el, remote);
          return;
        }
        if (usable(direct)) {
          paint(el, direct);
          return;
        }
        showUnavailable(el);
      } catch (err) {
        if (el.getAttribute('data-sg-loaded') === 'true') return;
        if (usable(direct)) paint(el, direct);
        else showUnavailable(el);
      }
    });
  }

  function init(el) {
    if (!el || el.getAttribute('data-sg-loaded') === 'true') return;
    if (el.getAttribute('data-sg-pending') === 'true') return;
    if (findFrame(el)) {
      markDone(el);
      return;
    }

    var slug = cleanSlug(el.getAttribute('data-sg-warehouse'));
    var direct = fromElement(el);

    if (!slug) {
      if (usable(direct)) paint(el, direct);
      return;
    }

    // Slug lookup wins. A data-sg-form value is only the fallback.
    el.setAttribute('data-sg-pending', 'true');
    applyRemote(el, slug, direct);
  }

  function scan() {
    ensureStyles();
    var nodes;
    try {
      nodes = document.querySelectorAll('[data-sg-warehouse], [data-sg-form]');
    } catch (err) {
      return;
    }
    for (var i = 0; i < nodes.length; i++) {
      try {
        init(nodes[i]);
      } catch (mountErr) {}
    }
  }

  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(function () {
      scanQueued = false;
      scan();
    }, 0);
  }

  function watch() {
    if (watching || !window.MutationObserver || !document.body) return;
    watching = true;
    var observer = new MutationObserver(function () {
      scheduleScan();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function onReady() {
    scan();
    watch();
  }

  api.scan = scan;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReady);
  } else {
    onReady();
  }

  if (window.addEventListener) {
    window.addEventListener('load', scheduleScan);
    window.addEventListener('pageshow', scheduleScan);
  }
  setTimeout(scheduleScan, 1200);
})();
