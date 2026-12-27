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
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var deskMQ = window.matchMedia('(min-width: 1024px)');
  var count = beats.length;
  var current = 0;
  var played = [false, false, false];
  var state = ['unseen', 'unseen', 'unseen'];
  var timers = [];
  var ioTimer = 0;
  var step1Armed = false;
  var loadAt = Date.now();
  var storyMin = 0;
  var fitWidth = 0;
  var fitHeight = 0;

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
    if (ioTimer) { clearTimeout(ioTimer); ioTimer = 0; }
  }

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
    var max = 0;
    beats.forEach(function (beat) {
      var live = beat.classList.contains('is-active') || beat.classList.contains('is-entering') || beat.classList.contains('is-leaving');
      if (live || beat.offsetHeight > 0) {
        max = Math.max(max, visualHeight(beat));
        return;
      }
      var prevPos = beat.style.position;
      var prevVis = beat.style.visibility;
      var prevOp = beat.style.opacity;
      beat.style.position = 'relative';
      beat.style.visibility = 'hidden';
      beat.style.opacity = '0';
      max = Math.max(max, visualHeight(beat));
      beat.style.position = prevPos;
      beat.style.visibility = prevVis;
      beat.style.opacity = prevOp;
    });
    var pad = parseFloat(getComputedStyle(screen).paddingTop) || 0;
    screen.style.minHeight = (max + pad) + 'px';
    var capBox = story.querySelector('.sg-captions');
    if (capBox) {
      var maxCap = 0;
      captions.forEach(function (cap) {
        if (cap.classList.contains('is-active')) {
          maxCap = Math.max(maxCap, cap.offsetHeight);
          return;
        }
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
      if (deskMQ.matches) capBox.style.minHeight = maxCap + 'px';
      else capBox.style.minHeight = '';
    }
    if (!deskMQ.matches) {
      var prevBeat = story.getAttribute('data-beat');
      var prevPad = screen.style.paddingTop;
      story.style.minHeight = '';
      ['0', '1', '2'].forEach(function (beat) {
        story.setAttribute('data-beat', beat);
        storyMin = Math.max(storyMin, story.offsetHeight);
      });
      if (prevBeat != null) story.setAttribute('data-beat', prevBeat);
      screen.style.paddingTop = prevPad;
      story.style.minHeight = storyMin + 'px';
    } else {
      story.style.minHeight = '';
      storyMin = 0;
    }
  }

  function hideMarks() {
    [leadCallout, revCallout].forEach(function (el) { if (el) el.classList.remove('is-on'); });
    [leadArrow, revArrow].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-on', 'is-draw');
    });
  }

  function relBox(el) {
    var a = el.getBoundingClientRect();
    var b = marks.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height, cx: a.left - b.left + a.width / 2, cy: a.top - b.top + a.height / 2 };
  }

  function drawArrow(svg, d, x2, y2, fromX, fromY) {
    if (!svg) return;
    var line = svg.querySelector('.sg-arrow__line');
    var head = svg.querySelector('.sg-arrow__head');
    var ang = Math.atan2(y2 - fromY, x2 - fromX);
    line.setAttribute('d', d);
    var len = deskMQ.matches ? 16 : 14;
    var a1 = ang + 2.55;
    var a2 = ang - 2.55;
    head.setAttribute('d',
      'M' + (x2 + Math.cos(a1) * len).toFixed(1) + ' ' + (y2 + Math.sin(a1) * len).toFixed(1) +
      ' L' + x2.toFixed(1) + ' ' + y2.toFixed(1) +
      ' L' + (x2 + Math.cos(a2) * len).toFixed(1) + ' ' + (y2 + Math.sin(a2) * len).toFixed(1)
    );
    var pathLen = 240;
    try { pathLen = line.getTotalLength(); } catch (e) {}
    line.style.strokeDasharray = String(pathLen);
    line.style.setProperty('--sg-len', String(pathLen));
    svg.setAttribute('viewBox', '0 0 ' + Math.max(marks.clientWidth, 1) + ' ' + Math.max(marks.clientHeight, 1));
    svg.style.left = '0';
    svg.style.top = '0';
    svg.style.width = '100%';
    svg.style.height = '100%';
  }

  function n(v) { return v.toFixed(1); }

  function placeLeadMarks() {
    var row = story.querySelector('.sg-mail--new');
    var search = story.querySelector('.sg-inbox__search');
    var tabs = story.querySelector('.sg-inbox__tabs');
    if (!row || !leadCallout || !marks) return;
    var desk = deskMQ.matches;
    var badge = story.querySelector('.sg-mail--new .sg-badge') || row;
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
      drawArrow(leadArrow, d, x2, y2, x2 + 20, y2 - 2);
    } else {
      var t = tabs ? relBox(tabs) : relBox(row);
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
      drawArrow(leadArrow, dM, ex, ey, ex + 14, ey - 2);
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
        left = Math.max(4, card.x - 28 - pillW);
        if (key === 'total') top = floor;
        else if (key === 'outbound') top = Math.max(floor + 48, Math.min(card.y + card.h - pillH - 28, tipY + 88));
        else top = Math.max(floor + 18, Math.min(card.y + card.h - pillH - 72, tipY + 142));
        if (capBox && top < capBox.y + capBox.h + 16) top = capBox.y + capBox.h + 16;
      }
      revCallout.style.left = left + 'px';
      revCallout.style.top = top + 'px';
      var pill = relBox(revCallout);
      var d;
      if (key === 'total' && fromAbove) {
        var sxT = pill.x + pill.w - 2;
        var syT = pill.cy;
        var railX = card.x - 16;
        d = 'M' + n(sxT) + ' ' + n(syT) +
          ' C' + n(sxT + 34) + ' ' + n(syT + 6) + ', ' + n(railX) + ' ' + n(syT + 42) + ', ' + n(railX) + ' ' + n(tipY - 34) +
          ' C' + n(railX + 2) + ' ' + n(tipY - 8) + ', ' + n(tipX - 16) + ' ' + n(tipY) + ', ' + n(tipX) + ' ' + n(tipY);
      } else if (key === 'total') {
        var sxB = pill.x + pill.w - 2;
        var syB = pill.y + 8;
        d = 'M' + n(sxB) + ' ' + n(syB) +
          ' C' + n(sxB + 46) + ' ' + n(syB - 28) + ', ' + n(tipX - 70) + ' ' + n(tipY + 36) + ', ' + n(tipX - 28) + ' ' + n(tipY + 8) +
          ' C' + n(tipX - 14) + ' ' + n(tipY + 2) + ', ' + n(tipX - 6) + ' ' + n(tipY) + ', ' + n(tipX) + ' ' + n(tipY);
      } else {
        var sx = pill.x + pill.w - 2;
        var sy = pill.y + 6;
        var railX = card.x - 16;
        var rise = Math.max(36, sy - tipY);
        d = 'M' + n(sx) + ' ' + n(sy) +
          ' C' + n(sx + 54) + ' ' + n(sy - 4) + ', ' + n(card.x - 26) + ' ' + n(sy - rise * 0.38) + ', ' + n(railX) + ' ' + n(tipY + Math.min(36, rise * 0.28)) +
          ' C' + n(card.x - 10) + ' ' + n(tipY + 6) + ', ' + n(tipX - 18) + ' ' + n(tipY) + ', ' + n(tipX) + ' ' + n(tipY);
      }
      drawArrow(revArrow, d, tipX, tipY, tipX - 20, tipY);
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
      drawArrow(revArrow, dM, tipX, tipY, tipX - 16, tipY + 1);
    }
  }

  function showLeadMarks(animate) {
    placeLeadMarks();
    if (leadCallout) leadCallout.classList.add('is-on');
    if (leadArrow) {
      leadArrow.classList.add('is-on');
      if (animate && !reduce) leadArrow.classList.add('is-draw');
    }
  }

  function showRevMarks(key, label, animate) {
    placeRevMarks(key, label);
    if (revCallout) revCallout.classList.add('is-on');
    if (revArrow) {
      revArrow.classList.add('is-on');
      if (animate && !reduce) revArrow.classList.add('is-draw');
    }
  }

  function settleBeat(i) {
    state[i] = 'settled';
    played[i] = true;
    story.classList.remove('is-how-pulse', 'is-blink', 'is-refresh', 'is-stamp');
    story.classList.add('is-how');
    if (i === 0) {
      story.classList.add('is-arrived');
      if (current === 0) showLeadMarks(false);
    }
    if (i === 1) hideMarks();
    if (i === 2) hideMarks();
  }

  function playStep1() {
    if (played[0] || state[0] === 'playing') return;
    if (reduce) { settleBeat(0); return; }
    state[0] = 'playing';
    var scan = Math.max(0, 900 - (Date.now() - loadAt));
    later(function () {
      story.classList.add('is-how', 'is-how-pulse');
      later(function () {
        story.classList.remove('is-how-pulse');
        story.classList.add('is-blink');
        later(function () {
          story.classList.remove('is-blink');
          story.classList.add('is-refresh');
          later(function () {
            story.classList.remove('is-refresh');
            story.classList.add('is-arrived');
            later(function () {
              showLeadMarks(true);
              later(function () { settleBeat(0); }, 800);
            }, 520);
          }, 620);
        }, 780);
      }, 1650);
    }, scan);
  }

  function playStep2() {
    if (played[1] || state[1] === 'playing') return;
    if (reduce) { settleBeat(1); return; }
    state[1] = 'playing';
    var steps = [
      ['total', 'Total Monthly Revenue'],
      ['inbound', 'Inbound Revenue'],
      ['storage', 'Storage Revenue'],
      ['outbound', 'Outbound Revenue']
    ];
    function run(n) {
      if (n >= steps.length) {
        later(function () {
          hideMarks();
          settleBeat(1);
        }, 700);
        return;
      }
      hideMarks();
      later(function () {
        showRevMarks(steps[n][0], steps[n][1], true);
        later(function () { run(n + 1); }, 1500);
      }, 300);
    }
    later(function () { run(0); }, 420);
  }

  function playStep3() {
    if (played[2] || state[2] === 'playing') return;
    if (reduce) { settleBeat(2); return; }
    state[2] = 'playing';
    story.classList.add('is-stamp');
    later(function () {
      story.classList.remove('is-stamp');
      settleBeat(2);
    }, 900);
  }

  function playCurrent() {
    if (current === 0) playStep1();
    else if (current === 1) playStep2();
    else playStep3();
  }

  function setBeat(i, opts) {
    opts = opts || {};
    if (i < 0 || i >= count) return;
    var prev = current;
    if (i !== prev) {
      clearTimers();
      if (state[prev] === 'playing') settleBeat(prev);
      hideMarks();
      beats.forEach(function (b) { b.classList.remove('is-leaving', 'is-entering'); });
      story.classList.remove('is-sliding');
      beats[prev].classList.remove('is-active', 'is-entering');
      if (!reduce && !opts.instant) {
        story.classList.add('is-sliding');
        beats[prev].classList.add('is-leaving');
        later(function () {
          beats[prev].classList.remove('is-leaving');
          story.classList.remove('is-sliding');
        }, 400);
      }
    }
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
    if (!reduce && !opts.instant && i !== prev) {
      beats[i].classList.add('is-entering');
      later(function () { beats[i].classList.remove('is-entering'); }, 400);
    }
    story.setAttribute('data-beat', String(i));
    if (played[i] || reduce) {
      settleBeat(i);
    } else if (i === 0) {
      armStep1();
    } else {
      playCurrent();
    }
    lockHeight();
  }

  function visibleRatio(el) {
    var r = el.getBoundingClientRect();
    var vh = window.innerHeight || 1;
    var top = Math.max(r.top, 0);
    var bot = Math.min(r.bottom, vh);
    return Math.max(0, bot - top) / Math.max(r.height, 1);
  }

  function armStep1() {
    if (played[0] || state[0] === 'playing' || step1Armed) return;
    if (!('IntersectionObserver' in window)) { playStep1(); return; }
    step1Armed = true;
    var obs = new IntersectionObserver(function (entries) {
      var hit = entries[0] && entries[0].intersectionRatio >= 0.37;
      if (hit) {
        if (!ioTimer) {
          ioTimer = setTimeout(function () {
            ioTimer = 0;
            if (current === 0 && !played[0]) playStep1();
          }, 280);
        }
      } else if (ioTimer) {
        clearTimeout(ioTimer);
        ioTimer = 0;
      }
    }, { threshold: [0, 0.2, 0.37, 0.5, 0.75] });
    obs.observe(story);
  }

  function fastFinishIfNeeded() {
    if (state[current] !== 'playing') return;
    if (visibleRatio(screen) < 0.18 || visibleRatio(story) < 0.12) {
      clearTimers();
      settleBeat(current);
    }
  }

  pills.forEach(function (pill) {
    pill.addEventListener('click', function () {
      setBeat(parseInt(pill.getAttribute('data-beat'), 10));
    });
  });
  story.querySelectorAll('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setBeat(parseInt(btn.getAttribute('data-goto'), 10));
    });
  });
  var recycle = story.querySelector('.sg-act--pass');
  if (recycle) {
    recycle.addEventListener('click', function () {
      if (state[1] === 'playing') { clearTimers(); settleBeat(1); }
    });
  }

  window.addEventListener('scroll', function () {
    fastFinishIfNeeded();
    if (deskMQ.matches && current === 1 && revCallout && revCallout.classList.contains('is-on') && revCallout.textContent === 'Total Monthly Revenue') {
      placeRevMarks('total', 'Total Monthly Revenue');
    }
  }, { passive: true });
  var lastFitWidth = window.innerWidth;
  window.addEventListener('resize', function () {
    if (!deskMQ.matches && window.innerWidth === lastFitWidth) return;
    lastFitWidth = window.innerWidth;
    fitWidth = 0;
    fitHeight = 0;
    refreshMarks();
  });
  function refreshMarks() {
    storyMin = 0;
    if (screen) screen.style.paddingTop = '';
    fitStoryCards();
    lockHeight();
    if (current === 0 && (played[0] || reduce)) placeLeadMarks();
    if (current === 1 && revCallout && revCallout.classList.contains('is-on')) {
      var label = revCallout.textContent;
      var key = label.indexOf('Inbound') === 0 ? 'inbound' : label.indexOf('Storage') === 0 ? 'storage' : label.indexOf('Outbound') === 0 ? 'outbound' : 'total';
      placeRevMarks(key, label);
    }
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(refreshMarks);
  window.addEventListener('load', refreshMarks);

  if (reduce) {
    story.classList.add('is-how', 'is-arrived');
    played = [true, true, true];
    state = ['settled', 'settled', 'settled'];
  }
  setBeat(0, { instant: true });
  lockHeight();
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
