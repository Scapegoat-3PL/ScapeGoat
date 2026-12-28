/* Scapegoat shared site script: mobile menu, form scroll, regional waitlist */
(function () {
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    var setOpen = function (open) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      nav.classList.toggle('is-open', open);
    };
    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setOpen(false);
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 1020) setOpen(false);
    });
  }

  // Pulse the form card when a same-page CTA points at it
  var formCard = document.getElementById('test-lead-form');
  if (formCard) {
    document.querySelectorAll('a[href="#test-lead-form"], a[href="/#test-lead-form"]').forEach(function (link) {
      link.addEventListener('click', function () {
        formCard.classList.remove('flash');
        void formCard.offsetWidth;
        formCard.classList.add('flash');
        if (window.innerWidth <= 600) settleOnForm();
      });
    });
  }

  // Phones: the pinned walkthrough changes the page height while the long smooth scroll to the form is running,
  // so the scroll can stop a few px off. Once it stops, put the form heading on its exact spot (the section's
  // scroll margin). A touch or wheel during the scroll cancels the correction.
  function settleOnForm() {
    var last = -1, still = 0, ticks = 0, cancelled = false;
    function cancel() { cancelled = true; }
    window.addEventListener('touchstart', cancel, { once: true, passive: true });
    window.addEventListener('wheel', cancel, { once: true, passive: true });
    (function poll() {
      if (cancelled) return;
      var y = window.pageYOffset;
      still = Math.abs(y - last) < 0.5 ? still + 1 : 0;
      last = y;
      ticks += 1;
      if (still >= 3 || ticks > 40) {
        var root = document.documentElement;
        var prev = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        formCard.scrollIntoView(true);
        root.style.scrollBehavior = prev;
        return;
      }
      setTimeout(poll, 100);
    })();
  }

  // Regional waitlist. Set data-endpoint (POST JSON) or data-mailto on the form to go live.
  var waitlist = document.getElementById('regional-waitlist-form');
  if (waitlist) {
    var status = document.getElementById('regional-waitlist-status');
    var button = waitlist.querySelector('button[type="submit"]');
    waitlist.addEventListener('submit', function (e) {
      e.preventDefault();
      var city = waitlist.elements.city.value.trim();
      var email = waitlist.elements.email.value.trim();
      if (!city || !email || !waitlist.checkValidity()) {
        status.className = 'form-status is-error';
        status.textContent = 'Add your city or region and a valid work email.';
        return;
      }
      var endpoint = waitlist.getAttribute('data-endpoint');
      var mailto = waitlist.getAttribute('data-mailto');
      var done = function () {
        status.className = 'form-status';
        status.textContent = "You're on the regional waitlist. We're opening one market at a time and will reach out when your region opens.";
        waitlist.reset();
      };
      if (endpoint) {
        button.disabled = true;
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ city: city, email: email, list: 'outside-socal-regional-waitlist', website: waitlist.elements.website ? waitlist.elements.website.value : '', page: location.pathname, timestamp: new Date().toISOString() })
        }).then(function (res) {
          if (!res.ok) throw new Error(String(res.status));
          done();
        }).catch(function () {
          status.className = 'form-status is-error';
          status.textContent = 'That did not go through. Please try again.';
        }).finally(function () { button.disabled = false; });
      } else if (mailto) {
        window.location.href = 'mailto:' + mailto + '?subject=' + encodeURIComponent('Regional waitlist: ' + city) + '&body=' + encodeURIComponent('City / Region: ' + city + '\nWork email: ' + email);
        done();
      } else {
        status.className = 'form-status';
        status.textContent = 'The regional waitlist opens shortly. Check back soon.';
      }
    });
  }
})();


/* Homepage 3-step story: tabs swap Submission, Brief, and Rate Card.
   Autoplay follows the approved walkthrough timeline once per page load.
   Only runs where .sg-story exists (index.html). Without JS the beats stack in normal flow. */
(function () {
  var story = document.querySelector('.sg-story');
  if (!story) return;

  var pills = story.querySelectorAll('.sg-pill');
  var captions = story.querySelectorAll('.sg-caption');
  var beats = story.querySelectorAll('.sg-beat');
  var screen = story.querySelector('.sg-screen');
  var marks = story.querySelector('.sg-marks');
  var leadCallout = story.querySelector('.sg-callout--lead');
  var leadArrow = story.querySelector('.sg-arrow--lead');
  var revCallout = story.querySelector('.sg-callout--rev');
  var revArrow = story.querySelector('.sg-arrow--rev');
  var row = story.querySelector('.sg-mail--new');
  var quote = story.querySelector('.sg-act--quote');
  var rowTap = row ? row.querySelector('.sg-tap') : null;
  var quoteTap = quote ? quote.querySelector('.sg-tap') : null;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var deskMQ = window.matchMedia('(min-width: 1024px)');
  var count = beats.length;
  var current = 0;
  var played = [false, false, false];
  var state = ['unseen', 'unseen', 'unseen'];
  var timers = [];
  var fitWidth = 0;
  var fitHeight = 0;
  var framing = false;
  var frameGen = 0;
  var pendingPlay = false;
  var frameCleanup = null;
  var autoplay = !reduce;
  var autoplayLive = false;
  var programmaticUntil = 0;
  var lastAutoY = 0;
  var clock0 = 0;
  var raf = 0;
  var manualClock0 = 0;
  var manualStep = -1;
  var slideGen = 0;
  var slideAnim = null;
  var lastPulse = -1;
  var REV = [
    ['total', 'Total Monthly Revenue'],
    ['inbound', 'Inbound Revenue'],
    ['storage', 'Storage Revenue'],
    ['outbound', 'Outbound Revenue']
  ];
  var CALL_WINS = [
    [12.2, 13.8, 14.0],
    [14.0, 15.6, 15.8],
    [15.8, 17.4, 17.6],
    [17.6, 19.2, 19.32]
  ];

  story.classList.add('is-live');

  function later(fn, ms) {
    var id = setTimeout(function () {
      timers = timers.filter(function (t) { return t !== id; });
      fn();
    }, ms);
    timers.push(id);
    return id;
  }
  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
  }
  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }
  function easeOut(x) { return 1 - Math.pow(1 - x, 3); }
  function easeInOut(x) { return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2; }

  function visualHeight(el) {
    if (!el) return 0;
    return el.getBoundingClientRect().height;
  }

  function clearCardScale() {
    story.querySelectorAll('.sg-fit, .sg-brief, .sg-card').forEach(function (el) {
      el.style.transform = '';
      el.style.marginBottom = '';
      el.style.zoom = '';
      el.style.width = '';
    });
  }

  function stableViewport() {
    var w = window.innerWidth || 390;
    var h = window.innerHeight || 844;
    if (!fitHeight || w !== fitWidth) {
      fitWidth = w;
      fitHeight = h;
    }
    return { w: fitWidth, h: fitHeight };
  }

  function maxRailHeight() {
    var rail = story.querySelector('.sg-story__rail');
    var capBox = story.querySelector('.sg-captions');
    if (!rail || !capBox) return 180;
    var maxCap = 0;
    captions.forEach(function (cap) {
      var prevDisplay = cap.style.display;
      var prevPos = cap.style.position;
      var prevVis = cap.style.visibility;
      var prevW = cap.style.width;
      cap.style.display = 'block';
      cap.style.position = 'absolute';
      cap.style.visibility = 'hidden';
      cap.style.width = capBox.clientWidth + 'px';
      maxCap = Math.max(maxCap, cap.offsetHeight);
      cap.style.display = prevDisplay;
      cap.style.position = prevPos;
      cap.style.visibility = prevVis;
      cap.style.width = prevW;
    });
    return rail.offsetHeight - capBox.offsetHeight + maxCap;
  }

  function fitStoryCards() {
    clearCardScale();
    if (deskMQ.matches) return;
    var view = stableViewport();
    var headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 68;
    var storyPad = parseFloat(getComputedStyle(story).paddingTop) || 28;
    var railH = maxRailHeight();
    var gap = 24;
    var cardTop = headerH + storyPad + railH + gap;
    var availH = Math.max(220, view.h - cardTop - 8);
    var availW = Math.max(220, (screen ? screen.clientWidth : 360) - 32);
    story.querySelectorAll('.sg-beat[data-beat="1"] .sg-brief, .sg-beat[data-beat="2"] .sg-card').forEach(function (el) {
      var h = el.offsetHeight;
      var w = el.offsetWidth;
      if (!h || !w) return;
      var s = Math.min(1, availW / w);
      if (h * s > availH) s = Math.max(availH / h, Math.min(s, 0.92));
      if (s < 0.7) s = 0.7;
      if (s > 1) s = 1;
      if (s < 0.999) {
        el.style.transform = 'scale(' + s.toFixed(3) + ')';
        el.style.marginBottom = (-h * (1 - s)).toFixed(1) + 'px';
      }
    });
  }

  function lockHeight() {
    if (!screen) return;
    fitStoryCards();
    var active = beats[current];
    var pad = parseFloat(getComputedStyle(screen).paddingTop) || 0;
    var h = active ? visualHeight(active) : 0;
    screen.style.minHeight = (h + pad) + 'px';
    story.style.minHeight = '';
    var capBox = story.querySelector('.sg-captions');
    if (capBox) capBox.style.minHeight = '';
  }

  function hideMarks() {
    [leadCallout, revCallout].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-on', 'is-pop');
      el.style.opacity = '';
      el.style.transform = '';
    });
    [leadArrow, revArrow].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-on', 'is-draw', 'is-nudge');
      el.style.opacity = '';
      el.style.transform = '';
      el.querySelectorAll('path').forEach(function (path) {
        path.style.strokeDasharray = '';
        path.style.strokeDashoffset = '';
        path.style.opacity = '';
      });
    });
  }

  function relBox(el) {
    var a = el.getBoundingClientRect();
    var b = marks.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height, cx: a.left - b.left + a.width / 2, cy: a.top - b.top + a.height / 2 };
  }

  function pathLen(el) {
    try { return el.getTotalLength(); } catch (e) { return 24; }
  }

  function drawArrow(svg, d, x2, y2) {
    if (!svg) return;
    var line = svg.querySelector('.sg-arrow__line');
    var head1 = svg.querySelector('.sg-arrow__head1');
    var head2 = svg.querySelector('.sg-arrow__head2');
    line.setAttribute('d', d);
    var len = 240;
    try { len = line.getTotalLength(); } catch (e) {}
    var tip = { x: x2, y: y2 };
    var prev = { x: x2 - 16, y: y2 };
    try {
      tip = line.getPointAtLength(len);
      prev = line.getPointAtLength(Math.max(0, len - 10));
    } catch (e2) {}
    var ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
    var headLen = deskMQ.matches ? 16 : 14;
    var a1 = ang + 2.55;
    var a2 = ang - 2.55;
    if (head1) {
      head1.setAttribute('d',
        'M' + (tip.x + Math.cos(a1) * headLen).toFixed(1) + ' ' + (tip.y + Math.sin(a1) * headLen).toFixed(1) +
        ' L' + tip.x.toFixed(1) + ' ' + tip.y.toFixed(1)
      );
    }
    if (head2) {
      head2.setAttribute('d',
        'M' + (tip.x + Math.cos(a2) * headLen).toFixed(1) + ' ' + (tip.y + Math.sin(a2) * headLen).toFixed(1) +
        ' L' + tip.x.toFixed(1) + ' ' + tip.y.toFixed(1)
      );
    }
    svg.setAttribute('viewBox', '0 0 ' + Math.max(marks.clientWidth, 1) + ' ' + Math.max(marks.clientHeight, 1));
    svg.style.left = '0';
    svg.style.top = '0';
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg._lens = [len, head1 ? pathLen(head1) : 16, head2 ? pathLen(head2) : 16];
  }

  function paintArrow(svg, draw, h1k, h2k) {
    if (!svg) return;
    var line = svg.querySelector('.sg-arrow__line');
    var head1 = svg.querySelector('.sg-arrow__head1');
    var head2 = svg.querySelector('.sg-arrow__head2');
    var lens = svg._lens || [240, 16, 16];
    if (line) {
      line.style.strokeDasharray = lens[0] + ' ' + lens[0];
      line.style.strokeDashoffset = String(lens[0] * (1 - draw));
      line.style.opacity = draw <= 0 ? '0' : '1';
    }
    if (head1) {
      head1.style.strokeDasharray = lens[1] + ' ' + lens[1];
      head1.style.strokeDashoffset = String(lens[1] * (1 - h1k));
      head1.style.opacity = h1k <= 0 ? '0' : '1';
    }
    if (head2) {
      head2.style.strokeDasharray = lens[2] + ' ' + lens[2];
      head2.style.strokeDashoffset = String(lens[2] * (1 - h2k));
      head2.style.opacity = h2k <= 0 ? '0' : '1';
    }
  }

  function settleArrow(svg) {
    if (!svg) return;
    svg.querySelectorAll('path').forEach(function (path) {
      path.style.strokeDasharray = 'none';
      path.style.strokeDashoffset = '0';
      path.style.opacity = '1';
    });
  }

  function n(v) { return v.toFixed(1); }

  function placeLeadMarks() {
    var mail = story.querySelector('.sg-mail--new');
    var search = story.querySelector('.sg-inbox__search');
    var tabs = story.querySelector('.sg-inbox__tabs');
    if (!mail || !leadCallout || !marks) return;
    var desk = deskMQ.matches;
    var badge = story.querySelector('.sg-mail--new .sg-badge') || mail;
    var b = relBox(badge);
    leadCallout.classList.add('is-on');
    if (desk && search) {
      var s = relBox(search);
      var range = story.querySelector('.sg-inbox__range');
      var promo = story.querySelector('.sg-inbox__tab--promo');
      var pillW = leadCallout.offsetWidth || 210;
      var pillH = leadCallout.offsetHeight || 34;
      var left = Math.min(s.x + s.w - pillW - 36, Math.max(s.x + 168, s.x + s.w * 0.46));
      leadCallout.style.left = left + 'px';
      leadCallout.style.top = (s.y + (s.h - pillH) / 2 - 1) + 'px';
      var pill = relBox(leadCallout);
      var x1 = pill.x + pill.w * 0.58;
      var y1 = pill.y + pill.h - 2;
      var x2 = b.x + b.w + 12;
      var y2 = b.cy;
      var rangeBox = range ? relBox(range) : null;
      var promoBox = promo ? relBox(promo) : null;
      var tabsBox = story.querySelector('.sg-inbox__tabs') ? relBox(story.querySelector('.sg-inbox__tabs')) : null;
      var dropX = rangeBox && promoBox
        ? (promoBox.x + promoBox.w + Math.max(12, (rangeBox.x - (promoBox.x + promoBox.w)) * 0.42))
        : (rangeBox ? rangeBox.x - 40 : s.x + s.w - 56);
      if (rangeBox) dropX = Math.min(dropX, rangeBox.x - 22);
      dropX = Math.max(dropX, promoBox ? promoBox.x + promoBox.w + 10 : dropX);
      var below = tabsBox ? (tabsBox.y + tabsBox.h + 6) : (y2 - 16);
      var d = 'M' + n(x1) + ' ' + n(y1) +
        ' C' + n(x1 + 18) + ' ' + n(y1 + 28) + ', ' + n(dropX + 8) + ' ' + n(y1 + 52) + ', ' + n(dropX) + ' ' + n(below) +
        ' C' + n(dropX - 8) + ' ' + n(below + 18) + ', ' + n(x2 + 42) + ' ' + n(y2 - 8) + ', ' + n(x2) + ' ' + n(y2);
      drawArrow(leadArrow, d, x2, y2);
    } else {
      var t = tabs ? relBox(tabs) : relBox(mail);
      var leadW = leadCallout.offsetWidth || 168;
      var inbox = story.querySelector('.sg-inbox');
      var inboxBox = inbox ? relBox(inbox) : t;
      leadCallout.style.left = Math.max(8, Math.min(inboxBox.x + inboxBox.w - leadW - 14, marks.clientWidth - leadW - 8)) + 'px';
      leadCallout.style.top = (t.y + (t.h - (leadCallout.offsetHeight || 22)) / 2) + 'px';
      var pillM = relBox(leadCallout);
      var sx = pillM.x + pillM.w - 10;
      var sy = pillM.y + pillM.h - 1;
      var ex = b.x + b.w + 10;
      var ey = b.cy;
      var dM = 'M' + n(sx) + ' ' + n(sy) +
        ' C' + n(sx + 12) + ' ' + n(sy + 12) + ', ' + n(sx + 2) + ' ' + n(sy + 18) + ', ' + n(sx - 20) + ' ' + n(sy + 16) +
        ' C' + n(sx - 52) + ' ' + n(sy + 14) + ', ' + n(ex + 78) + ' ' + n(ey - 18) + ', ' + n(ex + 42) + ' ' + n(ey - 10) +
        ' C' + n(ex + 26) + ' ' + n(ey - 6) + ', ' + n(ex + 14) + ' ' + n(ey - 1) + ', ' + n(ex) + ' ' + n(ey);
      drawArrow(leadArrow, dM, ex, ey);
    }
  }

  function amountBox(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var a = range.getBoundingClientRect();
    var b = marks.getBoundingClientRect();
    if (!a.width) return relBox(el);
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height, cx: a.left - b.left + a.width / 2, cy: a.top - b.top + a.height / 2 };
  }

  function overlaps(a, b, pad) {
    pad = pad || 0;
    return !(a.r < b.x - pad || a.x > b.r + pad || a.b < b.y - pad || a.y > b.b + pad);
  }

  function placeRevMarks(key, label) {
    var target = story.querySelector('[data-mark="' + key + '"]');
    var brief = story.querySelector('.sg-brief');
    if (!target || !brief || !revCallout) return;
    revCallout.textContent = label;
    revCallout.classList.add('is-on');
    var amount = amountBox(target);
    var card = relBox(brief);
    var desk = deskMQ.matches;
    var pillW = revCallout.offsetWidth;
    var pillH = revCallout.offsetHeight;
    var capEl = story.querySelector('.sg-caption.is-active');
    var capBox = capEl ? relBox(capEl) : null;
    var titleEl = story.querySelector('.sg-story__title');
    var titleBox = titleEl ? relBox(titleEl) : null;
    var tipX = amount.x - 5;
    var tipY = amount.cy;
    if (desk) {
      var left = Math.max(4, card.x - 42 - pillW);
      var floor = capBox ? (capBox.y + capBox.h + 22) : (card.y + 180);
      var top;
      var placedAbove = false;
      var fromAbove = false;
      if (key === 'total' && titleBox) {
        var marksBox = marks.getBoundingClientRect();
        var header = document.querySelector('.site-header');
        var headerBottom = header ? header.getBoundingClientRect().bottom : 68;
        var above = -pillH - 8;
        var pillGuess = { x: left, y: above, r: left + pillW, b: above + pillH };
        var hero = document.querySelector('.sg-top .btn');
        var heroBox = hero ? hero.getBoundingClientRect() : null;
        var heroRel = heroBox ? { x: heroBox.left - marksBox.left, y: heroBox.top - marksBox.top, r: heroBox.right - marksBox.left, b: heroBox.bottom - marksBox.top } : null;
        var titleRel = { x: titleBox.x, y: titleBox.y, r: titleBox.x + titleBox.w, b: titleBox.y + titleBox.h };
        var minTop = headerBottom + 6 - marksBox.top;
        if (above < minTop) above = minTop;
        pillGuess.y = above;
        pillGuess.b = above + pillH;
        var roomAbove = above + pillH <= titleBox.y - 6 && marksBox.top + above >= headerBottom + 4;
        if (roomAbove && !overlaps(pillGuess, titleRel, 4) && !(heroRel && heroRel.b > headerBottom && overlaps(pillGuess, heroRel, 8))) {
          top = above;
          placedAbove = true;
          fromAbove = true;
        }
      }
      if (!placedAbove) {
        left = Math.max(4, card.x - 42 - pillW);
        if (key === 'total') top = floor;
        else {
          top = tipY - pillH / 2;
          if (capBox && top < capBox.y + capBox.h + 12) top = capBox.y + capBox.h + 12;
        }
      }
      revCallout.style.left = left + 'px';
      revCallout.style.top = top + 'px';
      var pill = relBox(revCallout);
      var d;
      if (key === 'total' && fromAbove) {
        var sxT = pill.x + pill.w - 2;
        var syT = pill.cy;
        var tab = story.querySelector('.sg-pill[data-beat="2"]');
        var tabRight = tab ? relBox(tab).x + relBox(tab).w + 10 : sxT + 24;
        var sweepX = Math.max(sxT + 36, tabRight);
        d = 'M' + n(sxT) + ' ' + n(syT) +
          ' C' + n(sweepX) + ' ' + n(syT + 18) + ', ' + n(Math.max(sweepX, tipX - 78)) + ' ' + n(tipY - 42) + ', ' + n(tipX) + ' ' + n(tipY);
      } else if (key === 'total') {
        var sxB = pill.x + pill.w - 2;
        var syB = pill.cy;
        d = 'M' + n(sxB) + ' ' + n(syB) +
          ' C' + n(sxB + 42) + ' ' + n(syB - 36) + ', ' + n(tipX - 64) + ' ' + n(tipY + 28) + ', ' + n(tipX) + ' ' + n(tipY);
      } else {
        var sx = pill.x + pill.w - 2;
        var sy = pill.cy;
        var bend = Math.max(28, Math.abs(sy - tipY) * 0.45);
        d = 'M' + n(sx) + ' ' + n(sy) +
          ' C' + n(sx + 36) + ' ' + n(sy + (tipY - sy) * 0.15) + ', ' + n(tipX - 52) + ' ' + n(tipY + (sy > tipY ? bend * 0.2 : -bend * 0.15)) + ', ' + n(tipX) + ' ' + n(tipY);
      }
      drawArrow(revArrow, d, tipX, tipY);
    } else {
      var capLeft = capBox ? capBox.x : 8;
      var topM = capBox ? (capBox.y + capBox.h + 8) : (card.y - pillH - 8);
      revCallout.style.left = Math.max(4, capLeft) + 'px';
      revCallout.style.top = Math.max(2, topM) + 'px';
      var placed = relBox(revCallout);
      if (capBox && placed.y < capBox.y + capBox.h + 8) {
        revCallout.style.top = (parseFloat(revCallout.style.top) + (capBox.y + capBox.h + 8 - placed.y)) + 'px';
        placed = relBox(revCallout);
      }
      if (placed.y + placed.h + 8 > card.y) {
        revCallout.style.top = (parseFloat(revCallout.style.top) - (placed.y + placed.h + 8 - card.y)) + 'px';
      }
      var pillM = relBox(revCallout);
      var gutterX = Math.max(10, card.x - 14);
      var startX = pillM.x + 16;
      var startY = pillM.y + pillM.h - 1;
      var gy = startY + Math.max(22, (tipY - startY) * 0.34);
      var dM = 'M' + n(startX) + ' ' + n(startY) +
        ' C' + n(startX - 16) + ' ' + n(startY + 10) + ', ' + n(gutterX) + ' ' + n(startY + 22) + ', ' + n(gutterX) + ' ' + n(gy) +
        ' C' + n(gutterX - 1) + ' ' + n(gy + 28) + ', ' + n(gutterX) + ' ' + n(tipY - 16) + ', ' + n(gutterX + 6) + ' ' + n(tipY - 6) +
        ' C' + n(gutterX + 14) + ' ' + n(tipY + 2) + ', ' + n(tipX - 16) + ' ' + n(tipY + 1) + ', ' + n(tipX) + ' ' + n(tipY);
      drawArrow(revArrow, dM, tipX, tipY);
    }
  }

  function showLeadMarks(animate) {
    if (leadCallout) {
      leadCallout.classList.add('is-on');
      if (animate && !reduce) {
        leadCallout.classList.remove('is-pop');
        void leadCallout.offsetWidth;
        leadCallout.classList.add('is-pop');
      }
    }
    if (leadArrow) {
      leadArrow.classList.add('is-on');
      leadArrow.classList.toggle('is-draw', !!(animate && !reduce));
    }
    placeLeadMarks();
    if (!animate || reduce) settleArrow(leadArrow);
  }

  function showRevMarks(key, label, animate) {
    if (revCallout) {
      revCallout.classList.add('is-on');
      if (animate && !reduce) {
        revCallout.classList.remove('is-pop');
        void revCallout.offsetWidth;
        revCallout.classList.add('is-pop');
      }
    }
    if (revArrow) {
      revArrow.classList.add('is-on');
      revArrow.classList.toggle('is-draw', !!(animate && !reduce));
    }
    placeRevMarks(key, label);
    if (!animate || reduce) settleArrow(revArrow);
  }

  function cardBits() {
    var card = story.querySelector('.sg-card');
    if (!card) return [];
    var bits = [];
    card.querySelectorAll('.sg-sec').forEach(function (el) {
      if (el.classList.contains('sg-desk') && getComputedStyle(el).display === 'none') return;
      bits.push(el);
    });
    var guard = card.querySelector('.sg-guard');
    var cta = card.querySelector('.sg-card__cta');
    if (guard) bits.push(guard);
    if (cta) bits.push(cta);
    return bits;
  }

  function clearCardBits() {
    story.querySelectorAll('.sg-sec, .sg-guard, .sg-card__cta, .sg-card__head').forEach(function (el) {
      el.classList.remove('is-in');
      el.style.opacity = '';
      el.style.transform = '';
    });
  }

  function stampCard(t, start) {
    var bits = cardBits();
    story.classList.add('is-building');
    bits.forEach(function (el, i) {
      var st = start + i * 0.24;
      var k = easeOut(clamp((t - st) / 0.30, 0, 1));
      el.style.opacity = k.toFixed(3);
      el.style.transform = k >= 1 ? 'none' : 'translateY(' + (16 * (1 - k)).toFixed(2) + 'px)';
      el.classList.toggle('is-in', k >= 1);
    });
  }

  function paintTap(el, k, on) {
    if (!el) return;
    if (!on) {
      el.style.opacity = '0';
      el.style.transform = 'scale(0.25)';
      return;
    }
    el.style.opacity = (0.95 * (1 - k * 0.85)).toFixed(3);
    el.style.transform = 'scale(' + (0.35 + 2.6 * easeOut(k)).toFixed(3) + ')';
  }

  function headerOffset() {
    var header = document.querySelector('.site-header');
    return header ? header.getBoundingClientRect().height : 68;
  }

  function frameTarget() {
    var title = story.querySelector('.sg-story__title') || story;
    return Math.max(0, title.getBoundingClientRect().top + window.pageYOffset - headerOffset() - 8);
  }

  function jumpScroll(y) {
    var top = Math.max(0, Math.round(y));
    lastAutoY = top;
    programmaticUntil = performance.now() + 220;
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo({ top: top, left: 0, behavior: 'auto' });
    root.style.scrollBehavior = prev;
  }
  function scrollIsProgrammatic() {
    if (performance.now() < programmaticUntil) return true;
    return Math.abs(window.pageYOffset - lastAutoY) <= 2 && autoplayLive;
  }

  function scrollAlong(from, to, k) {
    jumpScroll(from + (to - from) * k);
  }

  function settleHow() {
    story.classList.remove('is-how-pulse', 'is-how-flash', 'is-blink', 'is-refresh', 'is-flash', 'is-press-row');
    story.classList.add('is-how', 'is-how-settled');
  }

  function settleBeat(i) {
    state[i] = 'settled';
    played[i] = true;
    story.classList.remove('is-how-pulse', 'is-how-flash', 'is-blink', 'is-refresh', 'is-stamp', 'is-building', 'is-press-row', 'is-press-quote', 'is-flash');
    settleHow();
    if (quote) {
      quote.classList.remove('is-pulse');
      quote.style.transform = '';
      quote.style.boxShadow = '';
    }
    paintTap(rowTap, 0, false);
    paintTap(quoteTap, 0, false);
    if (row) row.style.transform = '';
    if (i === 0) {
      story.classList.add('is-arrived');
      if (current === 0) {
        showLeadMarks(false);
        if (leadArrow) leadArrow.style.transform = '';
      }
    }
    if (i === 1) hideMarks();
    if (i === 2) {
      hideMarks();
      clearCardBits();
      story.classList.remove('is-building', 'is-stamp');
    }
  }

  function paintHow(t) {
    var pulses = [2.8, 3.7, 4.6];
    if (current !== 0 || t >= 10.95) {
      settleHow();
      return;
    }
    if (t < 2.8) {
      story.classList.remove('is-how', 'is-how-settled', 'is-how-pulse', 'is-how-flash');
      return;
    }
    story.classList.add('is-how');
    story.classList.remove('is-how-settled');
    var flash = false;
    for (var i = 0; i < pulses.length; i++) {
      if (t >= pulses[i] && t < pulses[i] + 0.45 && i > 0) flash = true;
      if (t >= pulses[i] && t < pulses[i] + 0.6) {
        if (lastPulse !== i) {
          lastPulse = i;
          story.classList.remove('is-how-pulse');
          void story.offsetWidth;
          story.classList.add('is-how-pulse');
        }
      }
    }
    story.classList.toggle('is-how-flash', flash);
    if (t >= 5.2) story.classList.remove('is-how-pulse', 'is-how-flash');
  }

  function paintLead(t) {
    if (current !== 0 || t < 7.8) return;
    if (!leadArrow || !leadArrow.classList.contains('is-on')) showLeadMarks(true);
    var lp = easeOut(clamp((t - 7.80) / 0.26, 0, 1));
    if (leadCallout) {
      leadCallout.style.opacity = lp.toFixed(3);
      leadCallout.style.transform = 'rotate(-2deg) scale(' + (0.8 + 0.2 * lp + (lp < 1 ? 0.06 * Math.sin(Math.PI * lp) : 0)).toFixed(3) + ')';
    }
    var draw = easeInOut(clamp((t - 7.86) / 0.36, 0, 1));
    var h1k = clamp((t - 8.16) / 0.12, 0, 1);
    var h2k = clamp((t - 8.24) / 0.12, 0, 1);
    paintArrow(leadArrow, draw, h1k, h2k);
    var wob = 0;
    if (t >= 8.55 && t < 9.35) wob = Math.sin(Math.PI * (t - 8.55) / 0.80);
    var nudge = wob > 0 ? 'translate(' + (-3 * wob).toFixed(2) + 'px, ' + (2 * wob).toFixed(2) + 'px) scale(' + (1 + 0.05 * wob).toFixed(4) + ')' : '';
    if (leadArrow) leadArrow.style.transform = nudge;
    if (leadCallout && wob > 0) leadCallout.style.transform = 'rotate(-2deg) ' + nudge;
    var pout = 1 - clamp((t - 10.95) / 0.22, 0, 1);
    if (t >= 10.95) {
      if (leadArrow) leadArrow.style.opacity = pout.toFixed(3);
      if (leadCallout) leadCallout.style.opacity = pout.toFixed(3);
    }
  }

  function paintCalls(t, origin) {
    var shift = origin || 0;
    var active = -1;
    CALL_WINS.forEach(function (win, i) {
      var a = win[0] - 12.2 + shift;
      var holdEnd = win[1] - 12.2 + shift;
      var fadeEnd = win[2] - 12.2 + shift;
      if (t >= a && t < fadeEnd) active = i;
    });
    if (active < 0) {
      if (t >= (19.32 - 12.2 + shift)) hideMarks();
      return;
    }
    var win = CALL_WINS[active];
    var a = win[0] - 12.2 + shift;
    var holdEnd = win[1] - 12.2 + shift;
    var fadeEnd = win[2] - 12.2 + shift;
    var key = REV[active][0];
    var label = REV[active][1];
    if (!revCallout || revCallout.textContent !== label || !revCallout.classList.contains('is-on')) {
      showRevMarks(key, label, true);
    }
    var op = 1;
    if (t >= holdEnd && t < fadeEnd) op = 1 - (t - holdEnd) / (fadeEnd - holdEnd);
    if (revCallout) revCallout.style.opacity = op.toFixed(3);
    if (revArrow) revArrow.style.opacity = op.toFixed(3);
    var lp = easeOut(clamp((t - a) / 0.22, 0, 1));
    if (revCallout) {
      revCallout.style.transform = 'rotate(-2deg) scale(' + (0.82 + 0.18 * lp).toFixed(3) + ')';
    }
    var draw = easeInOut(clamp((t - (a + 0.08)) / 0.42, 0, 1));
    var h1k = clamp((t - (a + 0.46)) / 0.12, 0, 1);
    var h2k = clamp((t - (a + 0.54)) / 0.12, 0, 1);
    paintArrow(revArrow, draw, h1k, h2k);
  }

  function paintQuote(t, pulseA, pulseB, tapAt) {
    if (!quote) return;
    var qp = 0;
    [pulseA, pulseB].forEach(function (qs) {
      if (t >= qs && t < qs + 0.32) qp = Math.max(qp, Math.sin(Math.PI * (t - qs) / 0.32));
    });
    var tapK = clamp((t - tapAt) / 0.35, 0, 1);
    var tapping = tapAt > 0 && t >= tapAt && t <= tapAt + 0.35;
    var press = tapping ? Math.sin(Math.PI * tapK) : 0;
    if (press > 0) quote.style.transform = 'scale(' + (1 - 0.04 * press).toFixed(4) + ')';
    else quote.style.transform = qp > 0 ? 'scale(' + (1 + 0.03 * qp).toFixed(4) + ')' : '';
    quote.style.boxShadow = qp > 0
      ? '0 0 0 ' + (3 + 5 * qp).toFixed(2) + 'px rgba(255,75,1,' + (0.45 * qp).toFixed(3) + '), 0 0 ' + (18 * qp).toFixed(1) + 'px rgba(255,75,1,' + (0.55 * qp).toFixed(3) + '), 4px 4px 0 #1A202C'
      : '';
    paintTap(quoteTap, tapK, tapping);
  }

  function applyBeatChrome(i) {
    current = i;
    for (var k = 0; k < count; k++) {
      var on = k === i;
      beats[k].classList.toggle('is-active', on);
      beats[k].setAttribute('aria-hidden', on ? 'false' : 'true');
      if (on) beats[k].removeAttribute('inert');
      else beats[k].setAttribute('inert', '');
      if (pills[k]) {
        pills[k].classList.toggle('is-active', on);
        pills[k].setAttribute('aria-selected', on ? 'true' : 'false');
      }
      if (captions[k]) captions[k].classList.toggle('is-active', on);
    }
    story.setAttribute('data-beat', String(i));
    lockHeight();
  }

  function paintSlide(from, to, k) {
    var e = easeInOut(clamp(k, 0, 1));
    beats[from].classList.add('is-leaving');
    beats[to].classList.add('is-entering');
    beats[to].style.transform = 'translateX(' + ((1 - e) * 108).toFixed(2) + '%)';
    beats[to].style.boxShadow = e < 0.995 ? '-10px 0 18px rgba(26,32,44,0.16)' : 'none';
  }

  function endSlide(from, to) {
    beats[from].classList.remove('is-leaving');
    beats[to].classList.remove('is-entering', 'is-in');
    beats[to].style.transform = '';
    beats[to].style.boxShadow = '';
    story.classList.remove('is-sliding');
    slideAnim = null;
    lockHeight();
  }

  function startSlide(from, to, driven) {
    var gen = ++slideGen;
    story.classList.add('is-sliding');
    beats.forEach(function (b) {
      b.classList.remove('is-leaving', 'is-entering', 'is-in');
      b.style.transform = '';
      b.style.boxShadow = '';
    });
    beats[from].classList.remove('is-active');
    applyBeatChrome(to);
    paintSlide(from, to, 0);
    if (driven) {
      slideAnim = { from: from, to: to, gen: gen };
      return;
    }
    var t0 = performance.now();
    (function step(now) {
      if (gen !== slideGen) return;
      var k = Math.min(1, (now - t0) / 450);
      paintSlide(from, to, k);
      if (k < 1) requestAnimationFrame(step);
      else endSlide(from, to);
    })(t0);
  }

  function paintAuto(t) {
    paintHow(t);
    var pill1 = pills[0];
    if (pill1) {
      if (t >= 4.7 && t < 5.1) pill1.classList.add('is-flash');
      else pill1.classList.remove('is-flash');
    }
    story.classList.toggle('is-blink', (t >= 5.2 && t < 5.48) || (t >= 5.58 && t < 5.86));
    story.classList.toggle('is-refresh', t >= 6.90 && t < 7.20);
    if (t >= 7.20) {
      story.classList.add('is-arrived');
      story.classList.toggle('is-flash', t < 8.05);
    }
    paintLead(t);

    var tapK = clamp((t - 10.60) / 0.35, 0, 1);
    var tapping = t >= 10.60 && t <= 10.95;
    story.classList.toggle('is-press-row', tapping);
    paintTap(rowTap, tapK, tapping);

    if (deskMQ.matches && t >= 4.75 && t < 5.20 && current === 0) {
      var dest = frameTarget();
      if (dest > 8) scrollAlong(0, dest, easeInOut(clamp((t - 4.75) / 0.45, 0, 1)));
    }

    if (t >= 10.95 && current === 0) {
      hideMarksSoon();
      startSlide(0, 1, true);
      settleHow();
      story.classList.add('is-arrived');
      played[0] = true;
      state[0] = 'settled';
      story._slideFromY = window.pageYOffset;
      story._slideToY = frameTarget();
    }
    if (slideAnim && slideAnim.to === 1) {
      if (t < 11.40) paintSlide(0, 1, (t - 10.95) / 0.45);
      else endSlide(0, 1);
    }
    if (current === 1 && t >= 10.95 && t < 11.40 && story._slideToY != null) {
      scrollAlong(story._slideFromY, story._slideToY, easeInOut(clamp((t - 10.95) / 0.45, 0, 1)));
    }

    if (current === 1 && t >= 12.2 && t < 19.32) paintCalls(t, 12.2);
    if (current === 1 && t >= 19.32 && t < 20.45) hideMarks();
    if (current === 1 && t >= 19.42) paintQuote(t, 19.42, 19.78, 20.10);

    if (t >= 20.45 && current === 1) {
      startSlide(1, 2, true);
      played[1] = true;
      state[1] = 'settled';
      hideMarks();
      if (quote) { quote.style.transform = ''; quote.style.boxShadow = ''; }
      story._slideFromY = window.pageYOffset;
      story._slideToY = frameTarget();
      story.classList.add('is-building');
      cardBits().forEach(function (el) {
        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
      });
    }
    if (slideAnim && slideAnim.to === 2) {
      if (t < 20.90) paintSlide(1, 2, (t - 20.45) / 0.45);
      else endSlide(1, 2);
    }
    if (current === 2 && t >= 20.45 && t < 20.90 && story._slideToY != null) {
      scrollAlong(story._slideFromY, story._slideToY, easeInOut(clamp((t - 20.45) / 0.45, 0, 1)));
    }
    if (current === 2 && t >= 20.90 && state[2] !== 'settled') stampCard(t, 20.90);
    if (t >= 22.50 && current === 2 && state[2] !== 'settled') settleBeat(2);
  }

  function hideMarksSoon() {
    later(function () { if (current !== 0) hideMarks(); }, 220);
  }

  function tickAuto(now) {
    if (!autoplayLive) return;
    var t = (now - clock0) / 1000;
    paintAuto(t);
    if (t < 27) raf = requestAnimationFrame(tickAuto);
    else {
      autoplayLive = false;
      autoplay = false;
      if (state[2] !== 'settled') settleBeat(2);
    }
  }

  function startAutoplay() {
    if (!autoplay || reduce) return;
    autoplayLive = true;
    clock0 = performance.now();
    lastPulse = -1;
    raf = requestAnimationFrame(tickAuto);
  }

  function stopClock() {
    autoplayLive = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    manualStep = -1;
  }

  function cancelAutoplay() {
    if (!autoplay && !autoplayLive) return;
    autoplay = false;
    stopClock();
    clearTimers();
    slideGen += 1;
    slideAnim = null;
    story.classList.remove('is-sliding', 'is-blink', 'is-refresh', 'is-flash', 'is-press-row', 'is-press-quote', 'is-how-pulse', 'is-how-flash');
    beats.forEach(function (b) {
      b.classList.remove('is-leaving', 'is-entering', 'is-in');
      b.style.transform = '';
      b.style.boxShadow = '';
    });
    if (pills[0]) pills[0].classList.remove('is-flash');
    settleBeat(current);
    lockHeight();
  }

  function onUserScroll() {
    if (framing) return;
    if (!autoplayLive) return;
    if (scrollIsProgrammatic()) return;
    cancelAutoplay();
  }

  function onWheel() {
    if (autoplayLive) cancelAutoplay();
  }
  function onTouchMove() {
    if (autoplayLive) cancelAutoplay();
  }
  function onKey(e) {
    if (!autoplayLive) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
      cancelAutoplay();
    }
  }

  function playManual(i) {
    if (reduce) { settleBeat(i); return; }
    if (played[i]) { settleBeat(i); return; }
    state[i] = 'playing';
    manualStep = i;
    manualClock0 = performance.now();
    if (i === 0) {
      story.classList.remove('is-arrived', 'is-how', 'is-how-settled');
      lastPulse = -1;
    }
    if (i === 2) {
      story.classList.add('is-building');
      cardBits().forEach(function (el) {
        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
      });
    }
    raf = requestAnimationFrame(tickManual);
  }

  function tickManual(now) {
    if (manualStep < 0) return;
    var t = (now - manualClock0) / 1000;
    if (manualStep === 0) {
      var mt = t + 2.8;
      if (mt < 10.95) paintHow(mt);
      story.classList.toggle('is-blink', (mt >= 5.2 && mt < 5.48) || (mt >= 5.58 && mt < 5.86));
      story.classList.toggle('is-refresh', mt >= 6.90 && mt < 7.20);
      if (mt >= 7.20) {
        story.classList.add('is-arrived');
        story.classList.toggle('is-flash', mt < 8.05);
      }
      paintLead(mt);
      if (mt >= 9.50) {
        settleBeat(0);
        manualStep = -1;
        return;
      }
    } else if (manualStep === 1) {
      paintCalls(t, 0);
      if (t >= 7.12) hideMarks();
      if (t >= 7.22) paintQuote(t + 12.2, 19.42, 19.78, -1);
      if (t >= 8.00) {
        settleBeat(1);
        manualStep = -1;
        return;
      }
    } else if (manualStep === 2) {
      stampCard(t, 0);
      if (t >= 1.55) {
        settleBeat(2);
        manualStep = -1;
        return;
      }
    }
    raf = requestAnimationFrame(tickManual);
  }

  function setBeat(i, opts) {
    opts = opts || {};
    if (i < 0 || i >= count) return;
    var prev = current;
    frameGen += 1;
    framing = false;
    pendingPlay = false;
    if (frameCleanup) {
      frameCleanup();
      frameCleanup = null;
    }
    if (i !== prev) {
      clearTimers();
      slideGen += 1;
      slideAnim = null;
      hideMarks();
      beats.forEach(function (b) {
        b.classList.remove('is-leaving', 'is-entering', 'is-in');
        b.style.transform = '';
        b.style.boxShadow = '';
      });
      story.classList.remove('is-sliding');
      beats[prev].classList.remove('is-active', 'is-entering');
      if (!reduce && !opts.instant) startSlide(prev, i);
      else applyBeatChrome(i);
    } else {
      applyBeatChrome(i);
    }
    if (i === 0 && i !== prev && !played[0] && !reduce) {
      story.classList.remove('is-how', 'is-how-settled', 'is-how-pulse', 'is-blink', 'is-refresh', 'is-arrived');
    } else if (i !== 0 && !played[0]) {
      story.classList.add('is-how', 'is-how-settled', 'is-arrived');
    }
    if (opts.frame) frameThenStart(i);
    else startStep(i);
  }

  function startStep(i) {
    if (current !== i) return;
    if (autoplayLive) return;
    if (played[i] || reduce) settleBeat(i);
    else playManual(i);
  }

  function activeCardFits() {
    var beat = beats[current];
    if (!beat) return true;
    var card = beat.querySelector('.sg-brief, .sg-card, .sg-inbox') || beat;
    var r = card.getBoundingClientRect();
    var topLimit = headerOffset() + 4;
    return r.top >= topLimit && r.bottom <= (window.innerHeight || 0) - 4 && r.height > 0;
  }

  function frameThenStart(i) {
    pendingPlay = true;
    if (activeCardFits()) {
      pendingPlay = false;
      startStep(i);
      return;
    }
    var target = frameTarget();
    var gen = ++frameGen;
    framing = true;
    programmaticUntil = performance.now() + 2000;
    var stopped = false;
    var rafId = 0;
    var root = document.documentElement;
    var prevBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    function jump(y) {
      window.scrollTo({ top: y, left: 0, behavior: 'auto' });
    }
    function cleanup() {
      window.removeEventListener('wheel', onUser);
      window.removeEventListener('touchmove', onUser);
      window.removeEventListener('keydown', onFrameKey);
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      root.style.scrollBehavior = prevBehavior;
      programmaticUntil = 0;
    }
    frameCleanup = cleanup;
    function finish() {
      if (gen !== frameGen) return;
      framing = false;
      pendingPlay = false;
      cleanup();
      frameCleanup = null;
      if (current === i) {
        if (current === 0 && played[0]) placeLeadMarks();
        startStep(i);
      }
    }
    function onUser() {
      if (stopped || gen !== frameGen) return;
      stopped = true;
      jump(window.pageYOffset);
      finish();
    }
    function onFrameKey(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') onUser();
    }
    window.addEventListener('wheel', onUser, { passive: true });
    window.addEventListener('touchmove', onUser, { passive: true });
    window.addEventListener('keydown', onFrameKey);
    if (reduce) {
      jump(target);
      finish();
      return;
    }
    var start = window.pageYOffset;
    var dist = target - start;
    var dur = Math.min(640, Math.max(280, Math.abs(dist) * 0.55));
    var t0 = performance.now();
    (function step(now) {
      if (stopped || gen !== frameGen) return;
      var t = Math.min(1, (now - t0) / dur);
      var eased = 1 - Math.pow(1 - t, 3);
      jump(start + dist * eased);
      if (t < 1) rafId = requestAnimationFrame(step);
      else finish();
    })(t0);
  }

  function takeOver() {
    if (autoplayLive) cancelAutoplay();
    if (manualStep >= 0) {
      stopClock();
      settleBeat(current);
    }
  }

  pills.forEach(function (pill) {
    pill.addEventListener('click', function () {
      takeOver();
      setBeat(parseInt(pill.getAttribute('data-beat'), 10), { frame: true });
    });
  });
  story.querySelectorAll('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      takeOver();
      setBeat(parseInt(btn.getAttribute('data-goto'), 10), { frame: true });
    });
  });
  var recycle = story.querySelector('.sg-act--pass');
  if (recycle) {
    recycle.addEventListener('click', function () {
      takeOver();
      clearTimers();
      slideGen += 1;
      slideAnim = null;
      beats.forEach(function (b) {
        b.classList.remove('is-leaving', 'is-entering', 'is-in');
        b.style.transform = '';
        b.style.boxShadow = '';
      });
      story.classList.remove('is-sliding');
      if (current !== 1) setBeat(1, { instant: true });
      else settleBeat(1);
      var note = document.getElementById('pass-opportunity');
      if (!note) return;
      var y = note.getBoundingClientRect().top + window.pageYOffset - headerOffset() - 12;
      programmaticUntil = performance.now() + 1000;
      window.scrollTo({ top: Math.max(0, y), behavior: reduce ? 'auto' : 'smooth' });
    });
  }

  window.addEventListener('scroll', function () {
    onUserScroll();
    if (deskMQ.matches && current === 1 && revCallout && revCallout.classList.contains('is-on') && revCallout.textContent === 'Total Monthly Revenue') {
      if (revArrow) revArrow.classList.remove('is-draw');
      placeRevMarks('total', 'Total Monthly Revenue');
      if (!revArrow.classList.contains('is-draw')) settleArrow(revArrow);
    }
  }, { passive: true });
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: true });
  window.addEventListener('keydown', onKey);

  var lastFitWidth = window.innerWidth;
  window.addEventListener('resize', function () {
    if (!deskMQ.matches && window.innerWidth === lastFitWidth) return;
    lastFitWidth = window.innerWidth;
    fitWidth = 0;
    fitHeight = 0;
    refreshMarks();
  });
  function refreshMarks() {
    if (screen) screen.style.paddingTop = '';
    fitStoryCards();
    lockHeight();
    if (current === 0 && (played[0] || reduce || story.classList.contains('is-arrived'))) {
      if (leadArrow && !autoplayLive && manualStep !== 0) leadArrow.classList.remove('is-draw');
      if (leadCallout && leadCallout.classList.contains('is-on')) placeLeadMarks();
    }
    if (current === 1 && revCallout && revCallout.classList.contains('is-on')) {
      var label = revCallout.textContent;
      var key = label.indexOf('Inbound') === 0 ? 'inbound' : label.indexOf('Storage') === 0 ? 'storage' : label.indexOf('Outbound') === 0 ? 'outbound' : 'total';
      placeRevMarks(key, label);
    }
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refreshMarks);
  window.addEventListener('load', refreshMarks);

  if (reduce) {
    story.classList.add('is-how', 'is-how-settled', 'is-arrived');
    played = [true, true, true];
    state = ['settled', 'settled', 'settled'];
    autoplay = false;
  }
  applyBeatChrome(0);
  lockHeight();
  if (reduce) settleBeat(0);
  if (!reduce) startAutoplay();
})();


/* Homepage form section (desktop, 1200px and wider): a static, scaled copy of the sample rate card sits beside the
   form. It is cloned from the walkthrough card, hidden from assistive tech, and removed again when the window
   gets smaller. Only runs where [data-sg-preview] exists (index.html). */
(function () {
  var host = document.querySelector('[data-sg-preview]');
  var src = document.querySelector('.sg-story .sg-card');
  if (!host || !src || !window.matchMedia) return;
  var mq = window.matchMedia('(min-width: 1200px) and (min-height: 600px)');
  function sync() {
    if (mq.matches) {
      if (host.firstChild) return;
      var c = src.cloneNode(true);
      c.removeAttribute('aria-label');
      c.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); });
      var cta = c.querySelector('.sg-card__cta');
      if (cta && cta.parentNode) cta.parentNode.removeChild(cta);
      host.appendChild(c);
    } else {
      while (host.firstChild) host.removeChild(host.firstChild);
    }
  }
  sync();
  if (mq.addEventListener) mq.addEventListener('change', sync);
})();
