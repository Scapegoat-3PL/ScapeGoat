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
        if (window.innerWidth <= 600 && !window.__sgTrackBypass) settleOnForm();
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


/* Homepage 3-step story: a sticky track pins the stage while scroll position
   scrubs Submission, Brief, and Rate Card in both directions. Nothing autoplays
   or auto-scrolls on load.
   Only runs where .sg-story exists (index.html). Without JS the beats stack in normal flow. */
(function () {
  var story = document.querySelector('.sg-story');
  if (!story) return;

  var track = story.querySelector('.sg-story__track');
  var stage = story.querySelector('.sg-story__stage');
  var pills = story.querySelectorAll('.sg-pill');
  var captions = story.querySelectorAll('.sg-caption');
  var beats = story.querySelectorAll('.sg-beat');
  var screen = story.querySelector('.sg-screen');
  var marks = story.querySelector('.sg-marks');
  var leadCallout = story.querySelector('.sg-callout--lead');
  var leadArrow = story.querySelector('.sg-arrow--lead');
  var leadShift = story.querySelector('.sg-lead-shift');
  var revCallout = story.querySelector('.sg-callout--rev');
  var revArrow = story.querySelector('.sg-arrow--rev');
  var row = story.querySelector('.sg-mail--new');
  var quote = story.querySelector('.sg-act--quote');
  var rowTap = row ? row.querySelector('.sg-tap') : null;
  var quoteTap = quote ? quote.querySelector('.sg-tap') : null;
  var inbox = story.querySelector('.sg-inbox');
  var refresh = story.querySelector('.sg-inbox__refresh');
  var badge = story.querySelector('.sg-badge');
  var inboxCount = story.querySelector('.sg-inbox__count');
  var liveDot = story.querySelector('.sg-story__live');
  var titleEl = story.querySelector('.sg-story__title');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var deskMQ = window.matchMedia('(min-width: 1024px)');
  var count = beats.length;
  var current = 0;
  var fitWidth = 0;
  var fitHeight = 0;
  var lastBeat = -1;
  var lastSlideKey = '';
  var REV = [
    ['total', 'Total Monthly Revenue'],
    ['inbound', 'Inbound Revenue'],
    ['storage', 'Storage Revenue'],
    ['outbound', 'Outbound Revenue']
  ];

  // Progress windows across the pinned track (t = 0..1).
  var T = {
    pillShakeA: 0.02,
    pillShakeB: 0.11,
    arrive: 0.11,
    dropEnd: 0.155,
    flashEnd: 0.175,
    leadA: 0.158,
    leadDraw: 0.168,
    leadHead1: 0.198,
    leadHead2: 0.208,
    leadDrawn: 0.220,
    wobbleA: 0.222,
    wobbleB: 0.246,
    ch1End: 0.26,
    pressA: 0.280,
    pressB: 0.328,
    openA: 0.28,
    openB: 0.36,
    call1: 0.360,
    call2: 0.4275,
    call3: 0.495,
    call4: 0.5625,
    callsEnd: 0.630,
    quotePulseA: 0.630,
    quotePulseB: 0.710,
    ch2End: 0.70,
    quoteTap: 0.720,
    quotePressEnd: 0.748,
    recedeA: 0.72,
    recedeB: 0.82,
    stampA: 0.742,
    stampB: 0.82,
    ch3End: 0.88,
    floatEnd: 0.96
  };
  var STEP_P = [T.ch1End, T.ch2End, T.ch3End];
  var CALL_SPAN = 0.0675;
  var CHASE_FWD = 0.000095;
  var CHASE_REV = 0.00032;
  var WHEEL_IDLE_MS = 220;

  story.classList.add('is-live');
  if (!reduce) story.classList.add('is-scrub');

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

  function fitDesktopCards() {
    if (!deskMQ.matches || !screen) return;
    var fits = story.querySelectorAll('.sg-fit');
    fits.forEach(function (el, i) {
      el.style.zoom = '1';
      el.style.transform = '';
      el.style.marginBottom = '';
      el.style.width = (i === 0 ? 640 : 560) + 'px';
    });
    var target = Math.min(680, Math.max(280, screen.clientWidth - 16));
    fits.forEach(function (el, i) {
      var base = i === 0 ? 640 : 560;
      el.style.zoom = (target / base).toFixed(4);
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

  function syncTallCard() {
    if (!deskMQ.matches || !screen) {
      story.classList.remove('is-card-tall');
      return;
    }
    var beat = beats[current] || beats[0];
    var fit = beat ? beat.querySelector('.sg-fit') : null;
    var h = fit ? fit.getBoundingClientRect().height : 0;
    story.classList.toggle('is-card-tall', h > screen.clientHeight + 0.5);
  }

  function fitStoryCards() {
    clearCardScale();
    if (deskMQ.matches) {
      fitDesktopCards();
      syncTallCard();
      return;
    }
    story.classList.remove('is-card-tall');
    var view = stableViewport();
    story.querySelectorAll('.sg-beat[data-beat="1"] .sg-fit, .sg-beat[data-beat="2"] .sg-fit').forEach(function (el) {
      var h = el.offsetHeight;
      if (!h) return;
      var rail = story.querySelector('.sg-story__rail');
      // Captions share one reserved height, so every card fits the same rail.
      var railH = rail ? rail.offsetHeight : maxRailHeight();
      var gap = parseFloat(getComputedStyle(story.querySelector('.sg-story__inner')).rowGap || getComputedStyle(story.querySelector('.sg-story__inner')).gap) || 0;
      var cssHeader = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 68;
      var framedTop = cssHeader + 10 + railH + gap;
      var availH = Math.max(220, view.h - framedTop - 3);
      var s = h > availH ? availH / h : 1;
      if (s < 0.55) s = 0.55;
      if (s < 0.999) {
        el.style.transform = 'scale(' + s.toFixed(3) + ')';
        el.style.marginBottom = (-h * (1 - s)).toFixed(1) + 'px';
      }
    });
  }

  function stabilizeCaptions() {
    var capBox = story.querySelector('.sg-captions');
    if (!capBox) return;
    if (deskMQ.matches) { capBox.style.minHeight = ''; return; }
    var was = [];
    captions.forEach(function (cap) { was.push(cap.classList.contains('is-active')); });
    var maxBox = 0;
    captions.forEach(function (cap) {
      captions.forEach(function (c) { c.classList.remove('is-active'); });
      cap.classList.add('is-active');
      maxBox = Math.max(maxBox, capBox.offsetHeight);
    });
    captions.forEach(function (cap, i) { cap.classList.toggle('is-active', was[i]); });
    if (maxBox) capBox.style.minHeight = maxBox + 'px';
  }

  function lockHeight() {
    if (!screen) return;
    stabilizeCaptions();
    fitStoryCards();
    syncTallCard();
    if (deskMQ.matches) {
      screen.style.minHeight = '';
      screen.style.height = '';
    } else {
      // Use the painted card height. Transform scale does not shrink the layout box, and that
      // unscaled box was changing the pinned stage as steps swapped.
      var maxH = 0;
      story.querySelectorAll('.sg-fit').forEach(function (fit) {
        maxH = Math.max(maxH, fit.getBoundingClientRect().height);
      });
      var pad = parseFloat(getComputedStyle(screen).paddingTop) || 0;
      var px = Math.ceil(maxH + pad) + 'px';
      screen.style.minHeight = px;
      screen.style.height = px;
    }
    story.style.minHeight = '';
  }

  function hideMarks() {
    [leadCallout, revCallout].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-on', 'is-pop');
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.transform = '';
    });
    if (revCallout) revCallout.textContent = '';
    if (leadShift) leadShift.style.transform = '';
    [leadArrow, revArrow].forEach(function (el) {
      if (!el) return;
      el.classList.remove('is-on', 'is-draw', 'is-nudge');
      el.style.opacity = '0';
      el.style.visibility = 'hidden';
      el.style.transform = '';
      el.querySelectorAll('path').forEach(function (path) {
        path.style.strokeDasharray = '';
        path.style.strokeDashoffset = '';
        path.style.opacity = '0';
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

  function drawArrow(svg, d, x2, y2, headA, headB) {
    if (!svg) return;
    var line = svg.querySelector('.sg-arrow__line');
    var head1 = svg.querySelector('.sg-arrow__head1');
    var head2 = svg.querySelector('.sg-arrow__head2');
    line.setAttribute('d', d);
    var len = 240;
    try { len = line.getTotalLength(); } catch (e) {}
    if (headA && headB) {
      if (head1) head1.setAttribute('d', headA);
      if (head2) head2.setAttribute('d', headB);
    } else {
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
    }
    svg.setAttribute('viewBox', '0 0 ' + Math.max(marks.clientWidth, 1) + ' ' + Math.max(marks.clientHeight, 1));
    svg.style.left = '0';
    svg.style.top = '0';
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg._lens = [len, head1 ? pathLen(head1) : 16, head2 ? pathLen(head2) : 16];
  }

  function liftPathStart(d, dy) {
    if (!dy) return d;
    var nums = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    var cmds = d.match(/[MC]/g) || [];
    var i = 0;
    var out = '';
    var moved = 0;
    function next(shift) {
      var x = nums[i];
      var y = nums[i + 1] - (shift ? dy : 0);
      i += 2;
      return n(x) + ' ' + n(y);
    }
    cmds.forEach(function (cmd) {
      if (cmd === 'M') {
        out += (out ? ' ' : '') + 'M' + next(true);
        moved = 1;
      } else {
        var a = next(moved < 2);
        moved += 1;
        var b = next(false);
        var c = next(false);
        out += ' C' + a + ', ' + b + ', ' + c;
      }
    });
    return out;
  }

  function clearStoryTitle(labelEl) {
    var title = story.querySelector('.sg-story__title');
    if (!title || !labelEl) return 0;
    var lab = labelEl.getBoundingClientRect();
    var head = title.getBoundingClientRect();
    var overlapX = lab.right > head.left && lab.left < head.right;
    var overlapY = lab.bottom > head.top - 8 && lab.top < head.bottom;
    if (!overlapX || !overlapY) return 0;
    var dy = lab.bottom - (head.top - 10);
    if (dy <= 0) return 0;
    labelEl.style.top = (parseFloat(labelEl.style.top) - dy).toFixed(1) + 'px';
    return dy;
  }

  function mapPath(d, mapFn) {
    var nums = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    var cmds = d.match(/[MC]/g) || [];
    var i = 0;
    var out = '';
    function next() {
      var p = mapFn(nums[i], nums[i + 1]);
      i += 2;
      return n(p.x) + ' ' + n(p.y);
    }
    cmds.forEach(function (cmd) {
      if (cmd === 'M') out += (out ? ' ' : '') + 'M' + next();
      else out += ' C' + next() + ', ' + next() + ', ' + next();
    });
    return out;
  }

  function boxMapper(el, ox, oy, bw, bh) {
    var box = el.getBoundingClientRect();
    var origin = marks.getBoundingClientRect();
    var sx = box.width / bw;
    var sy = box.height / bh;
    return function (x, y) {
      return {
        x: box.left + (x - ox) * sx - origin.left,
        y: box.top + (y - oy) * sy - origin.top
      };
    };
  }

  function inboxZoom(inbox) {
    if (!inbox || !inbox.offsetWidth) return 1;
    return inbox.getBoundingClientRect().width / inbox.offsetWidth;
  }

  function deskLeadMapper(inbox) {
    var box = inbox.getBoundingClientRect();
    var origin = marks.getBoundingClientRect();
    var cs = getComputedStyle(inbox);
    var z = inboxZoom(inbox);
    var bl = (parseFloat(cs.borderLeftWidth) || 0) * z;
    var bt = (parseFloat(cs.borderTopWidth) || 0) * z;
    return function (x, y) {
      return {
        x: box.left + bl + x * z - origin.left,
        y: box.top + bt + y * z - origin.top
      };
    };
  }

  function leadLabelTransform(pop, nudge) {
    var z = 1;
    if (deskMQ.matches) z = inboxZoom(story.querySelector('.sg-inbox'));
    var scale = (pop == null ? 1 : pop) * z;
    return 'rotate(-2deg) scale(' + scale.toFixed(3) + ')' + (nudge ? ' ' + nudge : '');
  }

  function mobLeadMapper(inbox) {
    var box = inbox.getBoundingClientRect();
    var origin = marks.getBoundingClientRect();
    var cs = getComputedStyle(inbox);
    var bl = parseFloat(cs.borderLeftWidth) || 0;
    var bt = parseFloat(cs.borderTopWidth) || 0;
    return function (x, y) {
      return {
        x: box.left + bl + x - origin.left,
        y: box.top + bt + y - origin.top
      };
    };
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
    if (!mail || !leadCallout || !marks) return;
    // A mid-slide transform shifts the inbox off its resting box and pushes the lead arrow offscreen.
    // Measure only after the slide has settled.
    if (story.classList.contains('is-sliding') || story.classList.contains('is-opening')) return;
    var desk = deskMQ.matches;
    leadCallout.classList.add('is-on');
    var inbox = story.querySelector('.sg-inbox');
    var inboxBeat = inbox && inbox.closest('.sg-beat');
    if (inboxBeat && inboxBeat.style.transform) return;
    placeLeadMarksNow(desk, inbox);
  }

  function placeLeadMarksNow(desk, inbox) {
    if (desk && inbox) {
      var mapDeskLead = deskLeadMapper(inbox);
      var lab = mapDeskLead(306, 17);
      var zLead = inboxZoom(inbox);
      var lw = leadCallout.offsetWidth || 244;
      var lh = leadCallout.offsetHeight || 33;
      leadCallout.style.left = (lab.x - (1 - zLead) * lw / 2).toFixed(2) + 'px';
      leadCallout.style.top = (lab.y - (1 - zLead) * lh / 2).toFixed(2) + 'px';
      leadCallout.style.zoom = '';
      leadCallout.style.transformOrigin = 'center center';
      leadCallout.style.transform = leadLabelTransform(1);
      var tip = mapDeskLead(354, 186);
      drawArrow(
        leadArrow,
        mapPath('M440 54 C452 92, 436 140, 404 166 C390 178, 372 186, 354 186', mapDeskLead),
        tip.x, tip.y,
        mapPath('M374 170 C368 176, 361 182, 354 186', mapDeskLead),
        mapPath('M372 202 C366 197, 360 191, 354 186', mapDeskLead)
      );
      if (leadArrow) {
        var shaft = leadArrow.querySelector('.sg-arrow__line');
        var heads = leadArrow.querySelectorAll('.sg-arrow__head');
        if (shaft) shaft.style.strokeWidth = (5.5 * zLead).toFixed(2);
        heads.forEach(function (head) { head.style.strokeWidth = (5 * zLead).toFixed(2); });
      }
    } else if (inbox) {
      leadCallout.style.transformOrigin = '';
      leadCallout.style.zoom = '';
      if (leadArrow) {
        leadArrow.querySelectorAll('path').forEach(function (path) { path.style.strokeWidth = ''; });
      }
      var mapMobLead = mobLeadMapper(inbox);
      var leadW = leadCallout.offsetWidth || 168;
      var right = mapMobLead(362 - 16, 99);
      leadCallout.style.left = Math.max(8, right.x - leadW) + 'px';
      leadCallout.style.top = right.y + 'px';
      var tipM = mapMobLead(184, 157);
      drawArrow(
        leadArrow,
        mapPath('M322 126 C332 136, 322 142, 304 141 C280 139, 252 138, 228 141 C210 143, 196 150, 184 157', mapMobLead),
        tipM.x, tipM.y,
        mapPath('M198.6 163.2 C193.6 161.6, 188.6 159.4, 184 157', mapMobLead),
        mapPath('M191.4 140.6 C188.2 145.8, 185.8 151.4, 184 157', mapMobLead)
      );
    }
  }

  function placeRevMarks(key, label) {
    var target = story.querySelector('[data-mark="' + key + '"]');
    var brief = story.querySelector('.sg-brief');
    if (!target || !brief || !revCallout) return;
    revCallout.textContent = label;
    revCallout.classList.add('is-on');
    var desk = deskMQ.matches;
    var pillW = revCallout.offsetWidth;
    var DESK_CALLS = {
      total: { tip: [676, 279], labelTop: 150, d: 'M440 196 C520 204, 590 226, 640 256 C654 264, 666 272, 676 279' },
      inbound: { tip: [606, 355], labelTop: 540, d: 'M470 540 C520 520, 540 470, 548 420 C552 390, 556 368, 570 360 C580 356, 592 355, 606 355' },
      storage: { tip: [606, 428], labelTop: 540, d: 'M470 546 C520 530, 544 500, 550 470 C554 452, 560 436, 574 431 C584 428, 594 428, 606 428' },
      outbound: { tip: [604, 488], labelTop: 600, d: 'M330 604 C420 606, 500 596, 530 560 C548 538, 540 510, 556 496 C568 488, 586 488, 604 488' }
    };
    var MOB_CALLS = {
      total: { tip: [80, 368], gy: 300 },
      inbound: { tip: [60, 415], gy: 340 },
      storage: { tip: [60, 488], gy: 410 },
      outbound: { tip: [57, 548], gy: 470 }
    };
    if (desk) {
      var spec = DESK_CALLS[key] || DESK_CALLS.total;
      var mapDesk = boxMapper(brief, 578.2, 96.9, 606, 674.2);
      var labelRight = mapDesk(536, spec.labelTop);
      revCallout.style.left = Math.max(4, labelRight.x - pillW) + 'px';
      revCallout.style.top = labelRight.y + 'px';
      var tip = mapDesk(spec.tip[0], spec.tip[1]);
      var tx = spec.tip[0];
      var ty = spec.tip[1];
      var lift = key === 'total' ? clearStoryTitle(revCallout) : 0;
      drawArrow(
        revArrow,
        liftPathStart(mapPath(spec.d, mapDesk), lift),
        tip.x, tip.y,
        mapPath('M' + (tx - 16) + ' ' + (ty - 10) + ' C' + (tx - 10) + ' ' + (ty - 6) + ', ' + (tx - 5) + ' ' + (ty - 3) + ', ' + tx + ' ' + ty, mapDesk),
        mapPath('M' + (tx - 16) + ' ' + (ty + 10) + ' C' + (tx - 10) + ' ' + (ty + 6) + ', ' + (tx - 5) + ' ' + (ty + 3) + ', ' + tx + ' ' + ty, mapDesk)
      );
    } else {
      var mob = MOB_CALLS[key] || MOB_CALLS.total;
      var mapMob = boxMapper(brief, 42.2, 233.6, 305.5, 606.8);
      var labelAt = mapMob(16, 206);
      revCallout.style.left = '16px';
      revCallout.style.top = Math.max(2, labelAt.y) + 'px';
      var txM = mob.tip[0];
      var tyM = mob.tip[1];
      var tipMob = mapMob(txM, tyM);
      var dM = 'M58 228 C40 236, 22 248, 20 ' + mob.gy + ' C18 ' + (mob.gy + 28) + ', 18 ' + (tyM - 16) + ', 24 ' + (tyM - 6) + ' C32 ' + (tyM + 2) + ', ' + (txM - 16) + ' ' + (tyM + 1) + ', ' + txM + ' ' + tyM;
      drawArrow(
        revArrow,
        mapPath(dM, mapMob),
        tipMob.x, tipMob.y,
        mapPath('M' + (txM - 14) + ' ' + (tyM - 9) + ' C' + (txM - 9) + ' ' + (tyM - 6) + ', ' + (txM - 4) + ' ' + (tyM - 3) + ', ' + txM + ' ' + tyM, mapMob),
        mapPath('M' + (txM - 14) + ' ' + (tyM + 9) + ' C' + (txM - 9) + ' ' + (tyM + 6) + ', ' + (txM - 4) + ' ' + (tyM + 3) + ', ' + txM + ' ' + tyM, mapMob)
      );
    }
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

  function paintCaptions() {
    var caps = story.querySelector('.sg-captions');
    if (caps) caps.style.opacity = '1';
    story.classList.toggle('is-brief-lift', current === 1 && !deskMQ.matches);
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
    paintCaptions();
    if (lastBeat !== i) {
      lastBeat = i;
      lockHeight();
    }
  }

  function resetBeatMotion() {
    beats.forEach(function (b) {
      b.classList.remove('is-leaving', 'is-entering', 'is-in');
      b.style.transform = '';
      b.style.boxShadow = '';
      b.style.opacity = '';
    });
    story.classList.remove('is-sliding', 'is-opening');
  }

  function paintOpenPair(from, to, k, recede) {
    var e = easeInOut(clamp(k, 0, 1));
    story.classList.add('is-opening');
    beats.forEach(function (b, i) {
      if (i !== from && i !== to) {
        b.classList.remove('is-leaving', 'is-entering', 'is-active');
        b.style.transform = '';
        b.style.boxShadow = '';
        b.style.opacity = '';
      }
    });
    beats[from].classList.add('is-leaving');
    beats[from].classList.remove('is-entering', 'is-active');
    beats[to].classList.add('is-entering');
    beats[to].classList.remove('is-leaving');
    if (recede) {
      beats[from].style.opacity = (1 - 0.78 * e).toFixed(3);
      beats[from].style.transform = 'scale(' + (1 - 0.08 * e).toFixed(3) + ') translateY(' + (10 * e).toFixed(2) + 'px)';
      beats[to].style.opacity = e.toFixed(3);
      beats[to].style.transform = 'scale(' + (1.05 - 0.05 * e).toFixed(3) + ') translateY(' + (18 * (1 - e)).toFixed(2) + 'px)';
    } else {
      beats[from].style.opacity = (1 - 0.62 * e).toFixed(3);
      beats[from].style.transform = 'scale(' + (1 - 0.05 * e).toFixed(3) + ')';
      beats[to].style.opacity = e.toFixed(3);
      beats[to].style.transform = 'scale(' + (0.72 + 0.28 * e).toFixed(3) + ') translateY(' + (36 * (1 - e)).toFixed(2) + 'px)';
    }
    beats[from].style.boxShadow = 'none';
    beats[to].style.boxShadow = 'none';
    applyBeatChrome(e >= 0.5 ? to : from);
    beats[from].classList.add('is-leaving');
    beats[to].classList.add('is-entering');
  }

  function clearMailMotion() {
    if (row) {
      row.style.transform = '';
      row.style.opacity = '';
      row.style.background = '';
    }
    if (badge) {
      badge.style.transform = '';
      badge.style.opacity = '';
    }
    if (inboxCount) {
      inboxCount.style.transform = '';
      inboxCount.style.opacity = '';
    }
    if (inbox) {
      inbox.style.boxShadow = '';
      inbox.style.borderColor = '';
    }
    if (refresh) {
      refresh.style.transform = '';
      refresh.style.color = '';
    }
    if (liveDot) {
      liveDot.style.opacity = '';
      liveDot.style.transform = '';
    }
    if (titleEl) titleEl.style.color = '';
  }

  function paintHowScrub() {
    story.classList.add('is-how', 'is-how-settled');
    story.classList.remove('is-how-pulse', 'is-how-flash');
    if (liveDot) {
      liveDot.style.opacity = '1';
      liveDot.style.transform = '';
    }
    if (titleEl) titleEl.style.color = '';
  }

  function paintPillShake(t) {
    var pill = pills[0];
    if (!pill) return;
    var shaking = t >= T.pillShakeA && t < T.pillShakeB;
    pill.classList.toggle('is-shake', shaking);
    if (!shaking) {
      pill.style.transform = '';
      pill.style.borderColor = '';
      pill.style.boxShadow = '';
      return;
    }
    var k = (t - T.pillShakeA) / (T.pillShakeB - T.pillShakeA);
    var wob = Math.sin(k * Math.PI * 6) * (1 - 0.18 * k);
    var glow = 0.55 + 0.45 * Math.abs(Math.sin(k * Math.PI * 3));
    var base = pill.classList.contains('is-active') ? 'translate(2px, 2px) ' : '';
    pill.style.transform = base + 'rotate(' + (wob * 3).toFixed(2) + 'deg) translateX(' + (wob * 6).toFixed(2) + 'px)';
    pill.style.borderColor = '#FF4B01';
    pill.style.boxShadow = '0 0 0 ' + (4 + 5 * glow).toFixed(2) + 'px rgba(255,75,1,' + (0.55 + 0.35 * glow).toFixed(3) + '), 0 0 ' + (14 + 10 * glow).toFixed(1) + 'px rgba(255,75,1,' + (0.55 * glow).toFixed(3) + '), 3px 3px 0 #1A202C';
  }

  function paintInboxScrub(t) {
    story.classList.remove('is-blink', 'is-refresh');
    if (inbox) {
      inbox.style.borderColor = '';
      inbox.style.boxShadow = '';
    }
    if (refresh) {
      refresh.style.color = '';
      refresh.style.transform = '';
    }

    var arrived = t >= T.arrive;
    story.classList.toggle('is-arrived', arrived);
    var drop = arrived ? easeOut(clamp((t - T.arrive) / (T.dropEnd - T.arrive), 0, 1)) : 0;
    var flash = arrived && t < T.flashEnd ? 1 - clamp((t - T.dropEnd) / (T.flashEnd - T.dropEnd), 0, 1) : 0;
    story.classList.toggle('is-flash', arrived && t < T.flashEnd);
    if (row) {
      if (!arrived) {
        row.style.transform = '';
        row.style.opacity = '';
        row.style.background = '';
      } else if (drop < 1) {
        var y = drop < 0.62 ? (-28 + 31 * (drop / 0.62)) : (3 * (1 - (drop - 0.62) / 0.38));
        row.style.opacity = drop.toFixed(3);
        row.style.transform = 'translateY(' + y.toFixed(2) + 'px)';
        row.style.background = flash > 0 ? '#FFECE0' : '';
      } else {
        row.style.opacity = '1';
        row.style.transform = '';
        if (flash > 0) {
          row.style.background = flash > 0.5 ? '#FFECE0' : '#FFF4EE';
        } else {
          row.style.background = '';
        }
      }
    }
    var pop = arrived ? easeOut(clamp((t - T.arrive) / 0.016, 0, 1)) : 0;
    [badge, inboxCount].forEach(function (el) {
      if (!el) return;
      if (!arrived) {
        el.style.transform = '';
        el.style.opacity = '';
      } else if (pop < 1) {
        var sc = pop < 0.45 ? (0.55 + 0.65 * (pop / 0.45)) : (pop < 0.75 ? (1.2 - 0.24 * ((pop - 0.45) / 0.3)) : (0.96 + 0.04 * ((pop - 0.75) / 0.25)));
        el.style.opacity = pop.toFixed(3);
        el.style.transform = 'scale(' + sc.toFixed(3) + ')';
      } else {
        el.style.opacity = '1';
        el.style.transform = '';
      }
    });
  }

  function paintLeadScrub(t, sliding) {
    var show = t >= T.leadA && t < T.openA && !sliding && current === 0;
    if (!show) {
      if (leadCallout) {
        leadCallout.classList.remove('is-on', 'is-pop');
        leadCallout.style.opacity = '';
        leadCallout.style.transform = '';
      }
      if (leadArrow) {
        leadArrow.classList.remove('is-on', 'is-draw', 'is-nudge');
        leadArrow.style.opacity = '';
        leadArrow.style.transform = '';
      }
      if (leadShift) leadShift.style.transform = '';
      return;
    }
    if (leadCallout) {
      leadCallout.classList.add('is-on');
      leadCallout.style.visibility = 'visible';
    }
    if (leadArrow) {
      leadArrow.classList.add('is-on');
      leadArrow.style.visibility = 'visible';
      leadArrow.classList.toggle('is-draw', t < T.leadDrawn);
    }
    placeLeadMarks();
    var lp = easeOut(clamp((t - T.leadA) / 0.012, 0, 1));
    if (leadCallout) {
      leadCallout.style.opacity = lp.toFixed(3);
      leadCallout.style.transform = leadLabelTransform(0.8 + 0.2 * lp + (lp < 1 ? 0.06 * Math.sin(Math.PI * lp) : 0));
    }
    var draw = easeInOut(clamp((t - T.leadDraw) / 0.016, 0, 1));
    var h1k = clamp((t - T.leadHead1) / 0.006, 0, 1);
    var h2k = clamp((t - T.leadHead2) / 0.006, 0, 1);
    paintArrow(leadArrow, draw, h1k, h2k);
    if (t >= T.leadDrawn) settleArrow(leadArrow);
    var wob = 0;
    if (t >= T.wobbleA && t < T.wobbleB) wob = Math.sin(Math.PI * (t - T.wobbleA) / (T.wobbleB - T.wobbleA));
    if (leadArrow) leadArrow.style.transform = '';
    if (leadShift) {
      if (wob > 0) {
        var pivot = deskMQ.matches && inbox ? deskLeadMapper(inbox)(184, 157) : (inbox ? mobLeadMapper(inbox)(184, 157) : { x: 0, y: 0 });
        var zNudge = deskMQ.matches && inbox ? inboxZoom(inbox) : 1;
        leadShift.style.transformOrigin = (pivot.x).toFixed(2) + 'px ' + (pivot.y).toFixed(2) + 'px';
        leadShift.style.transform = 'translate(' + (-3 * wob * zNudge).toFixed(2) + 'px, ' + (2 * wob * zNudge).toFixed(2) + 'px) scale(' + (1 + 0.05 * wob).toFixed(4) + ')';
      } else {
        leadShift.style.transform = '';
      }
    }
  }

  function hideRevMarks() {
    if (revCallout) {
      revCallout.classList.remove('is-on', 'is-pop');
      revCallout.style.opacity = '0';
      revCallout.style.visibility = 'hidden';
      revCallout.style.transform = '';
      revCallout.textContent = '';
    }
    if (revArrow) {
      revArrow.classList.remove('is-on', 'is-draw', 'is-nudge');
      revArrow.style.opacity = '0';
      revArrow.style.visibility = 'hidden';
      revArrow.style.transform = '';
      revArrow.querySelectorAll('path').forEach(function (path) {
        path.style.opacity = '0';
      });
    }
  }

  function paintCallsScrub(t, sliding) {
    var show = !sliding && current === 1 && t >= T.call1 && t < T.callsEnd;
    if (!show) {
      hideRevMarks();
      return;
    }
    var starts = [T.call1, T.call2, T.call3, T.call4];
    var active = 3;
    for (var i = 0; i < 4; i++) {
      if (t < starts[i] + CALL_SPAN) { active = i; break; }
    }
    var a = starts[active];
    var holdEnd = a + CALL_SPAN * 0.78;
    var fadeEnd = a + CALL_SPAN;
    var key = REV[active][0];
    var label = REV[active][1];
    var draw = easeInOut(clamp((t - (a + 0.006)) / 0.028, 0, 1));
    var h1k = clamp((t - (a + 0.032)) / 0.008, 0, 1);
    var h2k = clamp((t - (a + 0.038)) / 0.008, 0, 1);
    if (draw <= 0) {
      hideRevMarks();
      return;
    }
    if (revArrow) {
      revArrow.classList.add('is-on');
      revArrow.style.visibility = 'visible';
      revArrow.classList.toggle('is-draw', t < fadeEnd - 0.004);
    }
    placeRevMarks(key, label);
    var op = 1;
    if (t >= holdEnd && t < fadeEnd) op = 1 - (t - holdEnd) / (fadeEnd - holdEnd);
    if (active === 3 && t >= holdEnd) op = 1;
    var lp = easeOut(clamp((t - a) / 0.012, 0, 1));
    var labelOp = op * clamp(draw / 0.18, 0, 1);
    if (revCallout) {
      if (labelOp <= 0.02) {
        revCallout.classList.remove('is-on', 'is-pop');
        revCallout.style.opacity = '0';
        revCallout.style.visibility = 'hidden';
        revCallout.textContent = '';
      } else {
        revCallout.textContent = label;
        revCallout.classList.add('is-on');
        revCallout.style.visibility = 'visible';
        revCallout.style.opacity = labelOp.toFixed(3);
        revCallout.style.transform = 'rotate(-2deg) scale(' + (0.82 + 0.18 * lp).toFixed(3) + ')';
      }
    }
    if (revArrow) revArrow.style.opacity = op.toFixed(3);
    paintArrow(revArrow, draw, h1k, h2k);
    if (draw >= 1 && h1k >= 1 && h2k >= 1) settleArrow(revArrow);
  }

  function paintQuoteScrub(t) {
    if (!quote) return;
    var qp = 0;
    if (t >= T.quotePulseA && t < T.quotePulseB) {
      var span = Math.max(T.quotePulseB - T.quotePulseA, 0.001);
      var local = clamp((t - T.quotePulseA) / span, 0, 1);
      qp = 0.55 + 0.45 * Math.abs(Math.sin(local * Math.PI * 4));
      if (t >= T.ch2End - 0.012) qp = Math.max(qp, 0.88);
    }
    var tapK = clamp((t - T.quoteTap) / (T.quotePressEnd - T.quoteTap), 0, 1);
    var tapping = t >= T.quoteTap && t <= T.quotePressEnd;
    var press = tapping ? Math.sin(Math.PI * tapK) : 0;
    story.classList.toggle('is-press-quote', press > 0.02);
    if (press > 0) {
      quote.style.transform = 'scale(' + (1 - 0.06 * press).toFixed(4) + ')';
      quote.style.filter = '';
    } else if (qp > 0) {
      quote.style.transform = 'scale(' + (1 + 0.06 * qp).toFixed(4) + ')';
      quote.style.filter = 'brightness(' + (1 + 0.16 * qp).toFixed(3) + ')';
    } else {
      quote.style.transform = '';
      quote.style.filter = '';
    }
    quote.style.boxShadow = qp > 0
      ? '0 0 0 ' + (5 + 8 * qp).toFixed(2) + 'px rgba(255,75,1,' + (0.72 * qp).toFixed(3) + '), 0 0 ' + (26 * qp).toFixed(1) + 'px rgba(255,75,1,' + (0.78 * qp).toFixed(3) + '), 4px 4px 0 #1A202C'
      : '';
    paintTap(quoteTap, tapK, tapping);
  }

  function paintStampScrub(t) {
    var bits = cardBits();
    if (t < T.stampA) {
      story.classList.add('is-building');
      story.classList.remove('is-stamp');
      bits.forEach(function (el) {
        el.classList.remove('is-in');
        el.style.opacity = '0';
        el.style.transform = 'translateY(16px)';
      });
      return;
    }
    if (t >= T.stampB) {
      story.classList.remove('is-building', 'is-stamp');
      bits.forEach(function (el) {
        el.classList.add('is-in');
        el.style.opacity = '1';
        el.style.transform = 'none';
      });
      return;
    }
    story.classList.add('is-building');
    story.classList.remove('is-stamp');
    var span = T.stampB - T.stampA;
    bits.forEach(function (el, i) {
      var st = T.stampA + (span * i) / Math.max(bits.length, 1);
      var dur = span / Math.max(bits.length + 0.4, 1);
      var k = easeOut(clamp((t - st) / dur, 0, 1));
      el.style.opacity = k.toFixed(3);
      el.style.transform = k >= 1 ? 'none' : 'translateY(' + (16 * (1 - k)).toFixed(2) + 'px) scale(' + (1.05 - 0.05 * k).toFixed(3) + ')';
      el.classList.toggle('is-in', k >= 1);
    });
  }

  function paintIdle() {
    resetBeatMotion();
    applyBeatChrome(0);
    story.classList.remove('is-how-pulse', 'is-how-flash', 'is-blink', 'is-refresh', 'is-arrived', 'is-flash', 'is-press-row', 'is-press-quote', 'is-building', 'is-stamp');
    story.classList.add('is-how', 'is-how-settled');
    clearMailMotion();
    hideMarks();
    clearCardBits();
    paintTap(rowTap, 0, false);
    paintTap(quoteTap, 0, false);
    if (quote) {
      quote.style.transform = '';
      quote.style.boxShadow = '';
      quote.style.filter = '';
    }
    if (row) row.style.transform = '';
    if (pills[0]) {
      pills[0].classList.remove('is-flash', 'is-shake');
      pills[0].style.transform = '';
      pills[0].style.borderColor = '';
      pills[0].style.boxShadow = '';
    }
    paintHowScrub();
    paintCaptions();
  }

  function paintSettledStep(step) {
    resetBeatMotion();
    applyBeatChrome(step);
    story.classList.remove('is-how-pulse', 'is-how-flash', 'is-blink', 'is-refresh', 'is-flash', 'is-press-row', 'is-press-quote', 'is-stamp');
    story.classList.add('is-how', 'is-how-settled', 'is-arrived');
    clearMailMotion();
    paintTap(rowTap, 0, false);
    paintTap(quoteTap, 0, false);
    if (quote) {
      quote.style.transform = '';
      quote.style.boxShadow = '';
      quote.style.filter = '';
    }
    if (step === 0) {
      story.classList.remove('is-building');
      clearCardBits();
      if (leadCallout) {
        leadCallout.classList.add('is-on');
        leadCallout.style.visibility = 'visible';
        leadCallout.style.opacity = '1';
        leadCallout.style.transform = leadLabelTransform(1);
      }
      if (leadArrow) {
        leadArrow.classList.add('is-on');
        leadArrow.style.visibility = 'visible';
        leadArrow.style.opacity = '1';
        leadArrow.classList.remove('is-draw');
      }
      placeLeadMarks();
      settleArrow(leadArrow);
      hideRevMarks();
    } else {
      hideMarks();
      if (step === 2) {
        story.classList.remove('is-building', 'is-stamp');
        clearCardBits();
      } else {
        story.classList.remove('is-building');
        clearCardBits();
      }
    }
    if (pills[0]) {
      pills[0].classList.remove('is-flash', 'is-shake');
      pills[0].style.transform = '';
      pills[0].style.borderColor = '';
      pills[0].style.boxShadow = '';
    }
    if (step === 1 && quote) {
      quote.style.boxShadow = '0 0 0 8px rgba(255,75,1,0.42), 0 0 18px rgba(255,75,1,0.5), 4px 4px 0 #1A202C';
    }
    paintCaptions();
  }

  function paintReduced(t) {
    if (t <= 0.001 && progressY() < 8) {
      paintIdle();
      return;
    }
    if (t < T.openA) paintSettledStep(0);
    else if (t < T.recedeA) paintSettledStep(1);
    else paintSettledStep(2);
  }

  function paintScrub(t) {
    t = clamp(t, 0, 1);
    if (reduce) {
      paintReduced(t);
      return;
    }
    if (t <= 0.0008 && progressY() < 4) {
      paintIdle();
      return;
    }

    var sliding = false;
    var slideKey = '';
    if (t >= T.openA && t < T.openB) {
      sliding = true;
      slideKey = '01:' + t.toFixed(4);
      paintOpenPair(0, 1, (t - T.openA) / (T.openB - T.openA), false);
    } else if (t >= T.recedeA && t < T.recedeB) {
      sliding = true;
      slideKey = '12:' + t.toFixed(4);
      paintOpenPair(1, 2, (t - T.recedeA) / (T.recedeB - T.recedeA), true);
    } else {
      if (lastSlideKey) resetBeatMotion();
      if (t < T.openA) applyBeatChrome(0);
      else if (t < T.recedeA) applyBeatChrome(1);
      else applyBeatChrome(2);
    }
    lastSlideKey = slideKey;

    paintHowScrub();
    paintPillShake(t);
    paintInboxScrub(t);

    var tapK = clamp((t - T.pressA) / (T.pressB - T.pressA), 0, 1);
    var tapping = t >= T.pressA && t <= T.pressB;
    story.classList.toggle('is-press-row', tapping);
    paintTap(rowTap, tapK, tapping);
    if (row && tapping) {
      row.style.transform = 'scale(0.97)';
      row.style.background = '#FFD8C2';
    } else if (row && t >= T.dropEnd && t < T.pressA) {
      row.style.transform = '';
      row.style.background = '';
    }

    paintLeadScrub(t, sliding);
    paintCallsScrub(t, sliding);

    if ((current === 1 || (sliding && t >= T.recedeA && t < T.recedeB)) && t >= T.callsEnd) {
      hideMarks();
      paintQuoteScrub(t);
    } else if (quote) {
      story.classList.remove('is-press-quote');
      quote.style.transform = '';
      quote.style.boxShadow = '';
      quote.style.filter = '';
      paintTap(quoteTap, 0, false);
    }

    if (current === 2 || (sliding && t >= T.recedeA)) paintStampScrub(t);
    else {
      story.classList.remove('is-building', 'is-stamp');
      if (t < T.recedeA) clearCardBits();
    }

    if (t >= T.ch1End) {
      story.classList.add('is-how', 'is-how-settled');
      story.classList.remove('is-how-pulse', 'is-how-flash');
    }
    paintCaptions();
  }

  var visitorMoved = false;
  function markVisitor() { visitorMoved = true; }

  function hashElement() {
    var raw = (location.hash || '').replace(/^#/, '');
    if (!raw) return null;
    var id = raw;
    try { id = decodeURIComponent(raw); } catch (e) {}
    if (!id) return null;
    return document.getElementById(id);
  }

  function anchorTopOffset(el) {
    if (el && el.id === 'pass-opportunity') return headerOffset() + 12;
    var margin = parseFloat(window.getComputedStyle(el).scrollMarginTop);
    if (!isFinite(margin)) margin = 0;
    return headerOffset() + margin;
  }

  function alignHashElement() {
    if (visitorMoved) return;
    var el = hashElement();
    if (!el) return;
    var y = el.getBoundingClientRect().top + window.pageYOffset - anchorTopOffset(el);
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    pauseLatch();
    window.scrollTo({ top: Math.max(0, Math.round(y)), left: 0, behavior: 'auto' });
    root.style.scrollBehavior = prev;
    restoreLatchSoon(400);
  }

  function settleHashLanding() {
    if (visitorMoved || !hashElement()) return;
    fitStoryCards();
    lockHeight();
    alignHashElement();
  }

  function samePageAnchor(link) {
    if (!link || !link.getAttribute) return false;
    var href = link.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#') return href.length > 1;
    try {
      var url = new URL(link.href, location.href);
      return url.origin === location.origin && url.pathname === location.pathname && url.hash.length > 1;
    } catch (e) {
      return false;
    }
  }

  var navLock = false;
  var navGen = 0;
  var hashParked = false;
  var scrollTick = false;
  var latchPaused = false;
  var latchTimer = 0;
  var latchOn = false;
  var latchY = 0;
  var latchDir = 0;
  var clampBusy = false;
  var lastScrollY = 0;
  var touchActive = false;
  var wheelLive = false;
  var wheelIdleTimer = 0;
  var displayT = 0;
  var targetT = 0;
  var chaseOn = false;
  var lastChaseAt = 0;
  var chaseJump = false;

  function trackHeightPx() {
    var wide = (window.innerWidth || 0) >= 861;
    var tall = (window.innerHeight || 0) >= 600;
    return wide && tall ? 9600 : 12000;
  }

  function pauseLatch() {
    latchPaused = true;
    latchOn = false;
    clearTimeout(latchTimer);
  }

  function restoreLatch() {
    if (navLock) return;
    latchPaused = false;
    lastScrollY = window.pageYOffset;
  }

  function restoreLatchSoon(ms) {
    clearTimeout(latchTimer);
    latchTimer = setTimeout(restoreLatch, ms);
  }

  function stickyTop() {
    if (!stage) return 68;
    return parseFloat(getComputedStyle(stage).top) || 68;
  }

  function trackTop() {
    if (!track) return 0;
    return track.getBoundingClientRect().top + window.pageYOffset;
  }

  function trackRange() {
    if (!track || !stage) return 1;
    return Math.max(track.offsetHeight - stage.offsetHeight, 1);
  }

  function syncTrack() {
    if (!track || !stage) return;
    track.style.height = trackHeightPx() + 'px';
  }

  function progressY() {
    return window.pageYOffset + stickyTop() - trackTop();
  }

  function scrubProgress() {
    return clamp(progressY() / trackRange(), 0, 1);
  }

  function progressToY(p) {
    return Math.max(0, Math.round(trackTop() - stickyTop() + trackRange() * p));
  }

  function stepScrollY(i) {
    var p = STEP_P[i] != null ? STEP_P[i] : 0;
    return progressToY(p);
  }

  function trackStartY() {
    return progressToY(0);
  }

  function trackEndY() {
    return progressToY(1);
  }

  function jumpTo(y) {
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, Math.max(0, Math.round(y)));
    root.style.scrollBehavior = prev;
  }

  function latchStops() {
    return [0, T.ch1End, T.ch2End, T.ch3End];
  }

  function inLatchZone(y) {
    var start = trackStartY();
    var end = trackEndY();
    return y >= start - 2 && y <= end + 2;
  }

  function latchAllowed() {
    if (latchPaused || navLock || hashParked) return false;
    if (!story.classList.contains('is-live') || !track || !stage) return false;
    return true;
  }

  function parkLatch(y, dir) {
    latchOn = true;
    latchY = Math.max(0, Math.round(y));
    latchDir = dir;
    if (Math.abs(window.pageYOffset - latchY) > 1) {
      clampBusy = true;
      jumpTo(latchY);
      clampBusy = false;
    }
    lastScrollY = latchY;
  }

  function releaseLatch() {
    latchOn = false;
    latchDir = 0;
  }

  function applyChapterLatch() {
    if (clampBusy) {
      lastScrollY = window.pageYOffset;
      return;
    }
    if (!latchAllowed()) {
      releaseLatch();
      lastScrollY = window.pageYOffset;
      return;
    }
    var y = window.pageYOffset;
    if (!inLatchZone(y) && !inLatchZone(lastScrollY)) {
      releaseLatch();
      lastScrollY = y;
      return;
    }
    if (latchOn) {
      if (touchActive && latchDir > 0 && y < latchY - 2) {
        releaseLatch();
      } else if (touchActive && latchDir < 0 && y > latchY + 2) {
        releaseLatch();
      } else if ((latchDir > 0 && y > latchY + 1) || (latchDir < 0 && y < latchY - 1) || Math.abs(y - latchY) > 1) {
        parkLatch(latchY, latchDir);
        return;
      } else {
        lastScrollY = latchY;
        return;
      }
    }
    var stops = latchStops();
    var i;
    if (y > lastScrollY + 0.5) {
      for (i = 1; i < stops.length; i++) {
        var fwd = progressToY(stops[i]);
        if (lastScrollY < fwd - 1 && y >= fwd - 1) {
          parkLatch(fwd, 1);
          return;
        }
      }
    } else if (y < lastScrollY - 0.5) {
      for (i = stops.length - 1; i >= 0; i--) {
        var rev = i === 0 ? trackStartY() : progressToY(stops[i]);
        if (lastScrollY > rev + 1 && y <= rev + 1) {
          parkLatch(rev, -1);
          return;
        }
      }
    }
    lastScrollY = window.pageYOffset;
  }

  function beginTouchGesture() {
    touchActive = true;
    releaseLatch();
  }

  function endTouchGesture() {
    touchActive = false;
  }

  function noteWheelGesture() {
    if (!wheelLive) {
      wheelLive = true;
      releaseLatch();
    }
    clearTimeout(wheelIdleTimer);
    wheelIdleTimer = setTimeout(function () {
      wheelLive = false;
    }, WHEEL_IDLE_MS);
  }

  function paintQuoteHold() {
    if (reduce || !quote) return;
    if (displayT < T.quotePulseA || displayT > T.quotePulseB) return;
    if (displayT >= T.quoteTap) return;
    var qp = 0.55 + 0.45 * Math.abs(Math.sin(performance.now() / 180));
    quote.style.transform = 'scale(' + (1 + 0.06 * qp).toFixed(4) + ')';
    quote.style.filter = 'brightness(' + (1 + 0.16 * qp).toFixed(3) + ')';
    quote.style.boxShadow = '0 0 0 ' + (5 + 8 * qp).toFixed(2) + 'px rgba(255,75,1,' + (0.72 * qp).toFixed(3) + '), 0 0 ' + (26 * qp).toFixed(1) + 'px rgba(255,75,1,' + (0.78 * qp).toFixed(3) + '), 4px 4px 0 #1A202C';
  }

  function chaseDisplay(now) {
    chaseOn = true;
    var dt = lastChaseAt ? Math.min(34, now - lastChaseAt) : 16.67;
    lastChaseAt = now;
    targetT = scrubProgress();
    if (reduce || chaseJump) {
      displayT = targetT;
      chaseJump = false;
    } else {
      var delta = targetT - displayT;
      if (Math.abs(delta) < 0.00035) {
        displayT = targetT;
      } else {
        var reversing = delta < 0;
        var maxStep = (reversing ? CHASE_REV : CHASE_FWD) * dt;
        var follow = reversing ? 0.34 : 0.18;
        var step = delta * follow;
        if (Math.abs(step) > maxStep) step = (delta < 0 ? -1 : 1) * maxStep;
        displayT = clamp(displayT + step, 0, 1);
      }
    }
    paintScrub(displayT);
    paintQuoteHold();
    if (latchOn) applyChapterLatch();
    requestAnimationFrame(chaseDisplay);
  }

  function startChase() {
    if (chaseOn) return;
    displayT = scrubProgress();
    targetT = displayT;
    lastChaseAt = 0;
    requestAnimationFrame(chaseDisplay);
  }

  function syncFromScroll() {
    applyChapterLatch();
    targetT = scrubProgress();
    if (reduce || chaseJump || (hashParked && !visitorMoved) || navLock) {
      displayT = targetT;
      paintScrub(displayT);
    }
  }

  function scrollToY(y, done) {
    var gen = ++navGen;
    var target = Math.max(0, Math.round(y));
    navLock = true;
    hashParked = false;
    pauseLatch();
    chaseJump = true;
    function land() {
      if (gen !== navGen) return;
      jumpTo(target);
      navLock = false;
      restoreLatch();
      displayT = scrubProgress();
      targetT = displayT;
      paintScrub(displayT);
      if (done) done();
    }
    if (reduce || Math.abs(window.pageYOffset - target) <= 2) {
      land();
      return;
    }
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo({ top: target, left: 0, behavior: 'smooth' });
    root.style.scrollBehavior = prev;
    var started = performance.now();
    (function poll() {
      if (gen !== navGen) return;
      displayT = scrubProgress();
      paintScrub(displayT);
      if (Math.abs(window.pageYOffset - target) <= 2 || performance.now() - started > 1800) {
        land();
        return;
      }
      requestAnimationFrame(poll);
    })();
  }

  function goToStep(i) {
    if (isNaN(i) || i < 0 || i >= count) return;
    syncTrack();
    scrollToY(stepScrollY(i));
  }

  function anchorY(el) {
    return el.getBoundingClientRect().top + window.pageYOffset - anchorTopOffset(el);
  }

  function bypassTo(el) {
    if (!el) return;
    window.__sgTrackBypass = true;
    hashParked = true;
    var gen = ++navGen;
    navLock = true;
    pauseLatch();
    chaseJump = true;
    var target = Math.max(0, Math.round(anchorY(el)));
    function land() {
      if (gen !== navGen) return;
      jumpTo(Math.max(0, Math.round(anchorY(el))));
      navLock = false;
      hashParked = true;
      restoreLatch();
      displayT = scrubProgress();
      targetT = displayT;
      paintScrub(displayT);
    }
    if (reduce) {
      land();
      return;
    }
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo({ top: target, left: 0, behavior: 'smooth' });
    root.style.scrollBehavior = prev;
    var started = performance.now();
    (function poll() {
      if (gen !== navGen) return;
      var nowTarget = Math.max(0, Math.round(anchorY(el)));
      displayT = scrubProgress();
      paintScrub(displayT);
      if (Math.abs(window.pageYOffset - nowTarget) <= 3 || performance.now() - started > 2200) {
        land();
        return;
      }
      requestAnimationFrame(poll);
    })();
  }

  function cancelNav() {
    if (!navLock) return;
    navGen += 1;
    navLock = false;
    jumpTo(window.pageYOffset);
    restoreLatch();
  }

  pills.forEach(function (pill) {
    pill.addEventListener('click', function () {
      goToStep(parseInt(pill.getAttribute('data-beat'), 10));
    });
  });
  story.querySelectorAll('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      goToStep(parseInt(btn.getAttribute('data-goto'), 10));
    });
  });
  var recycle = story.querySelector('.sg-act--pass');
  if (recycle) {
    recycle.addEventListener('click', function () {
      var note = document.getElementById('pass-opportunity');
      if (!note) return;
      bypassTo(note);
    });
  }

  window.addEventListener('scroll', function () {
    if (clampBusy) return;
    applyChapterLatch();
    if (!scrollTick) {
      scrollTick = true;
      requestAnimationFrame(function () {
        scrollTick = false;
        syncFromScroll();
      });
    }
  }, { passive: true });

  function onUserIntent() {
    markVisitor();
    if (navLock) cancelNav();
    if (hashParked) hashParked = false;
  }
  window.addEventListener('touchstart', function () {
    beginTouchGesture();
    onUserIntent();
  }, { passive: true });
  window.addEventListener('touchmove', function () {
    touchActive = true;
    onUserIntent();
  }, { passive: true });
  window.addEventListener('touchend', endTouchGesture, { passive: true });
  window.addEventListener('touchcancel', endTouchGesture, { passive: true });
  window.addEventListener('wheel', function () {
    noteWheelGesture();
    onUserIntent();
  }, { passive: true });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
      noteWheelGesture();
      onUserIntent();
    }
  });
  window.addEventListener('pointerdown', markVisitor, { passive: true });

  document.addEventListener('click', function (e) {
    var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!samePageAnchor(link)) return;
    var href = link.getAttribute('href') || '';
    var hash = href.indexOf('#') >= 0 ? href.slice(href.indexOf('#') + 1) : '';
    try { hash = decodeURIComponent(hash); } catch (err) {}
    var el = hash ? document.getElementById(hash) : null;
    if (el && !story.contains(el)) {
      e.preventDefault();
      if (history.replaceState) history.replaceState(null, '', '#' + hash);
      else location.hash = hash;
      bypassTo(el);
      return;
    }
    markVisitor();
    hashParked = false;
  }, true);

  window.addEventListener('hashchange', function () {
    var el = hashElement();
    if (el && !story.contains(el)) {
      bypassTo(el);
      return;
    }
    hashParked = false;
    syncFromScroll();
  });

  var lastFitWidth = window.innerWidth;
  window.addEventListener('resize', function () {
    if (!deskMQ.matches && window.innerWidth === lastFitWidth) return;
    lastFitWidth = window.innerWidth;
    fitWidth = 0;
    fitHeight = 0;
    refreshMarks();
    syncTrack();
    syncFromScroll();
  });
  function refreshMarks() {
    if (screen) screen.style.paddingTop = '';
    fitStoryCards();
    lockHeight();
    syncTrack();
    displayT = scrubProgress();
    targetT = displayT;
    paintScrub(displayT);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () {
    refreshMarks();
    settleHashLanding();
  });
  window.addEventListener('load', function () {
    refreshMarks();
    settleHashLanding();
    if (!hashParked) syncFromScroll();
  });

  applyBeatChrome(0);
  lockHeight();
  syncTrack();
  lastScrollY = window.pageYOffset;
  displayT = scrubProgress();
  targetT = displayT;
  paintScrub(displayT);
  startChase();
  if (hashElement() && !story.contains(hashElement())) hashParked = true;
  settleHashLanding();
  if (!hashParked) syncFromScroll();
  window.setTimeout(function () {
    refreshMarks();
    settleHashLanding();
    if (!hashParked) syncFromScroll();
  }, 250);
  window.setTimeout(function () {
    settleHashLanding();
  }, 800);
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
