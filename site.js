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
        root.classList.remove('sg-snap');
        formCard.scrollIntoView(true);
        root.style.scrollBehavior = prev;
        if (document.querySelector('.sg-story.is-live')) root.classList.add('sg-snap');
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


/* Homepage 3-step story: a sticky track pins the stage while scroll moves through
   Submission, Brief, and Rate Card. Scroll triggers each beat; the beat then plays
   at reading speed. Nothing autoplays or auto-scrolls on load.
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
  var deskScrollY = null;
  var scrollSnapped = [false, false, false];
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
      el.style.opacity = '';
      el.style.transform = '';
    });
    if (leadShift) leadShift.style.transform = '';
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
    if (story.classList.contains('is-sliding')) return;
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

  function showLeadMarks(animate) {
    if (leadCallout) {
      leadCallout.classList.add('is-on');
      if (animate && !reduce) {
        leadCallout.classList.remove('is-pop');
        void leadCallout.offsetWidth;
        leadCallout.classList.add('is-pop');
        later(function () {
          if (leadCallout) leadCallout.classList.remove('is-pop');
          if (leadCallout && leadCallout.classList.contains('is-on')) leadCallout.style.transform = leadLabelTransform(1);
        }, 240);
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
    var cssHeader = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 68;
    return Math.max(0, title.getBoundingClientRect().top + window.pageYOffset - (cssHeader + 10));
  }

  function deskFrameTarget() {
    var rail = story.querySelector('.sg-story__rail');
    var h = window.innerHeight || 800;
    if (!rail) return Math.max(0, Math.round(376 * (h / 800)));
    var railDoc = rail.getBoundingClientRect().top + window.pageYOffset;
    var framedTop = 221.9 * (h / 800);
    return Math.max(0, Math.round(railDoc - framedTop));
  }

  function paintCaptions(t) {
    var caps = story.querySelector('.sg-captions');
    if (!caps) return;
    if (!autoplayLive || t < 4.7) {
      caps.style.opacity = autoplayLive && t < 4.7 ? '0.82' : '1';
    } else {
      var lift = easeOut(clamp((t - 4.7) / 0.35, 0, 1));
      caps.style.opacity = (0.82 + 0.18 * lift).toFixed(3);
    }
    story.classList.toggle('is-brief-lift', current === 1 && !deskMQ.matches);
  }

  function jumpScroll(y) {
    var top = Math.max(0, Math.round(y));
    lastAutoY = top;
    programmaticUntil = performance.now() + 220;
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    pauseSnap();
    window.scrollTo({ top: top, left: 0, behavior: 'auto' });
    root.style.scrollBehavior = prev;
    restoreSnapSoon(220);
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

  function settleBeat(i, markPlayed) {
    state[i] = 'settled';
    if (markPlayed !== false) played[i] = true;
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
        if (leadShift) leadShift.style.transform = '';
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
      leadCallout.style.transform = leadLabelTransform(0.8 + 0.2 * lp + (lp < 1 ? 0.06 * Math.sin(Math.PI * lp) : 0));
    }
    var draw = easeInOut(clamp((t - 7.86) / 0.36, 0, 1));
    var h1k = clamp((t - 8.16) / 0.12, 0, 1);
    var h2k = clamp((t - 8.24) / 0.12, 0, 1);
    paintArrow(leadArrow, draw, h1k, h2k);
    var wob = 0;
    if (t >= 8.55 && t < 9.35) wob = Math.sin(Math.PI * (t - 8.55) / 0.80);
    if (leadArrow) leadArrow.style.transform = '';
    if (leadShift) {
      if (wob > 0) {
        var inbox = story.querySelector('.sg-inbox');
        var pivot = deskMQ.matches && inbox ? deskLeadMapper(inbox)(184, 157) : (inbox ? mobLeadMapper(inbox)(184, 157) : { x: 0, y: 0 });
        var zNudge = deskMQ.matches && inbox ? inboxZoom(inbox) : 1;
        leadShift.style.transformOrigin = (pivot.x).toFixed(2) + 'px ' + (pivot.y).toFixed(2) + 'px';
        leadShift.style.transform = 'translate(' + (-3 * wob * zNudge).toFixed(2) + 'px, ' + (2 * wob * zNudge).toFixed(2) + 'px) scale(' + (1 + 0.05 * wob).toFixed(4) + ')';
      } else {
        leadShift.style.transform = '';
      }
    }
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
    if (current === 0 && leadCallout && leadCallout.classList.contains('is-on')) {
      placeLeadMarks();
      if (leadArrow && !leadArrow.classList.contains('is-draw')) settleArrow(leadArrow);
    }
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
    paintCaptions(t);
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

    if (deskMQ.matches && t >= 4.75 && current === 0) {
      if (deskScrollY == null) deskScrollY = deskFrameTarget();
      if (t < 5.20 && deskScrollY > 8) scrollAlong(0, deskScrollY, easeInOut(clamp((t - 4.75) / 0.45, 0, 1)));
    }
    if (autoplayLive && deskMQ.matches && t >= 5.20 && !scrollSnapped[0]) {
      if (deskScrollY == null) deskScrollY = deskFrameTarget();
      scrollSnapped[0] = true;
      if (deskScrollY > 8) jumpScroll(deskScrollY);
    }

    if (t >= 10.95 && current === 0) {
      hideMarksSoon();
      startSlide(0, 1, true);
      settleHow();
      story.classList.add('is-arrived');
      played[0] = true;
      state[0] = 'settled';
      story._slideFromY = window.pageYOffset;
      story._slideToY = deskMQ.matches ? deskFrameTarget() : frameTarget();
    }
    if (slideAnim && slideAnim.to === 1) {
      if (t < 11.40) paintSlide(0, 1, (t - 10.95) / 0.45);
      else endSlide(0, 1);
    }
    if (current === 1 && t >= 10.95 && t < 11.40 && story._slideToY != null) {
      scrollAlong(story._slideFromY, story._slideToY, easeInOut(clamp((t - 10.95) / 0.45, 0, 1)));
      if (t >= 11.35) { fitStoryCards(); lockHeight(); }
    }
    if (autoplayLive && t >= 11.40 && !scrollSnapped[1]) {
      if (story._slideToY == null) story._slideToY = deskMQ.matches ? deskFrameTarget() : frameTarget();
      scrollSnapped[1] = true;
      jumpScroll(story._slideToY);
    }

    if (current === 1 && t >= 11.40 && t < 12.2) { fitStoryCards(); lockHeight(); }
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
      story._slideToY = deskMQ.matches ? deskFrameTarget() : frameTarget();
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
    if (autoplayLive && t >= 20.90 && !scrollSnapped[2]) {
      if (story._slideToY == null) story._slideToY = deskMQ.matches ? deskFrameTarget() : frameTarget();
      scrollSnapped[2] = true;
      jumpScroll(story._slideToY);
    }
    if (current === 2 && t >= 20.90 && t < 21.05) { fitStoryCards(); lockHeight(); }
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
    deskScrollY = null;
    scrollSnapped = [false, false, false];
    clock0 = performance.now();
    window.__sgWalkT = function () { return (performance.now() - clock0) / 1000; };
    lastPulse = -1;
    paintCaptions(0);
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
    settleBeat(current, current !== 0 || played[0]);
    var caps = story.querySelector('.sg-captions');
    if (caps) caps.style.opacity = '1';
    story.classList.toggle('is-brief-lift', current === 1 && !deskMQ.matches);
    lockHeight();
  }

  var userScrollAt = 0;
  var visitorMoved = false;
  function markUserScroll() { userScrollAt = performance.now(); }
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
    programmaticUntil = performance.now() + 400;
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    pauseSnap();
    window.scrollTo({ top: Math.max(0, Math.round(y)), left: 0, behavior: 'auto' });
    root.style.scrollBehavior = prev;
    restoreSnapSoon(400);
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

  function leaveForAnchor() {
    markVisitor();
    if (autoplayLive) cancelAutoplay();
  }

  function onUserScroll() {
    if (framing) return;
    if (!autoplayLive) return;
    if (scrollIsProgrammatic()) return;
    if (performance.now() - userScrollAt > 450) {
      lastAutoY = window.pageYOffset;
      return;
    }
    cancelAutoplay();
  }

  function onWheel() {
    markVisitor();
    markUserScroll();
    if (autoplayLive) cancelAutoplay();
  }
  function onTouchMove() {
    markVisitor();
    markUserScroll();
    if (autoplayLive) cancelAutoplay();
  }
  function onKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
      markVisitor();
    }
    if (!autoplayLive) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
      markUserScroll();
      cancelAutoplay();
    }
  }

  function playManual(i) {
    if (reduce) { settleBeat(i); return; }
    if (played[i]) { settleBeat(i); return; }
    if (i === 0) {
      story.classList.remove('is-arrived');
      hideMarks();
    }
    state[i] = 'playing';
    manualStep = i;
    manualClock0 = performance.now();
    if (i === 0) {
      story.classList.remove('is-arrived', 'is-how-settled', 'is-blink', 'is-refresh', 'is-flash');
      story.classList.add('is-how');
      lastPulse = -1;
      paintHow(5.2);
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
      var mt = t + 5.2;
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
    if (i === 0 && !played[0] && !reduce) {
      hideMarks();
      story.classList.remove('is-how-pulse', 'is-blink', 'is-refresh', 'is-arrived');
    } else if (i !== 0 && !played[0]) {
      story.classList.add('is-how', 'is-how-settled', 'is-arrived');
    }
    story.classList.toggle('is-brief-lift', i === 1 && !deskMQ.matches);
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
    var target = deskMQ.matches ? deskFrameTarget() : frameTarget();
    var gen = ++frameGen;
    framing = true;
    programmaticUntil = performance.now() + 2000;
    var stopped = false;
    var rafId = 0;
    var root = document.documentElement;
    var prevBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    pauseSnap();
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
      restoreSnap();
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
      settleBeat(current, current !== 0 || played[0]);
    }
  }

  // Each step gets a longer slice of the pinned track so a fast phone flick still lands on the beat.
  // 116% of the viewport, clamped to 840-1120px.
  var stepGen = 0;
  var navLock = false;
  var navGen = 0;
  var hashParked = false;
  var scrollTick = false;
  var snaps = [];
  var snapPaused = false;
  var snapTimer = 0;

  function stepRun() {
    var h = window.innerHeight || 800;
    return Math.round(Math.min(Math.max(h * 1.16, 840), 1120));
  }

  function pauseSnap() {
    snapPaused = true;
    clearTimeout(snapTimer);
    document.documentElement.classList.remove('sg-snap');
  }

  function restoreSnap() {
    if (navLock || framing) return;
    snapPaused = false;
    if (story.classList.contains('is-live') && snaps.length) {
      document.documentElement.classList.add('sg-snap');
    }
  }

  function restoreSnapSoon(ms) {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(restoreSnap, ms);
  }

  // Scroll brakes: one invisible snap anchor per beat, placed so the snapped scroll position is the middle
  // of that beat's slice of the track. Only present in live mode.
  function syncSnaps() {
    var live = story.classList.contains('is-live');
    if (!live || !track || !stage) {
      snaps.forEach(function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
      snaps = [];
      document.documentElement.classList.remove('sg-snap');
      return;
    }
    while (snaps.length < count) {
      var el = document.createElement('div');
      el.className = 'sg-snap';
      el.setAttribute('aria-hidden', 'true');
      track.appendChild(el);
      snaps.push(el);
    }
    var pinTop = stickyTop();
    var padTop = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    var len = trackRange();
    for (var k = 0; k < snaps.length; k++) {
      // snap target y = anchor doc top + scroll-margin-top - scroll-padding-top; we want trackTop - stickyTop + len * mid
      snaps[k].style.top = (len * ((k + 0.5) / count) - pinTop + padTop).toFixed(1) + 'px';
    }
    if (!snapPaused) document.documentElement.classList.add('sg-snap');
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
    track.style.height = (stage.offsetHeight + stepRun() * count) + 'px';
    syncSnaps();
  }

  function progressY() {
    return window.pageYOffset + stickyTop() - trackTop();
  }

  function stepFromScroll() {
    var y = progressY();
    if (y < -2) return -1;
    var run = trackRange() / count;
    var i = Math.floor(Math.max(0, y) / run);
    if (i > count - 1) i = count - 1;
    return i;
  }

  function stepScrollY(i) {
    var run = trackRange() / count;
    var into = Math.min(56, run * 0.22);
    return Math.max(0, Math.round(trackTop() - stickyTop() + run * i + into));
  }

  function jumpTo(y) {
    var root = document.documentElement;
    var prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo({ top: Math.max(0, Math.round(y)), left: 0, behavior: 'auto' });
    root.style.scrollBehavior = prev;
  }

  function finishEnter(i, gen) {
    if (gen !== stepGen || current !== i) return;
    if (story.classList.contains('is-sliding')) {
      later(function () { finishEnter(i, gen); }, 40);
      return;
    }
    if (played[i] || reduce) {
      settleBeat(i);
      if (i === 0) {
        if (leadArrow) leadArrow.classList.remove('is-draw');
        placeLeadMarks();
        settleArrow(leadArrow);
      }
    } else {
      playManual(i);
    }
  }

  function enterStep(i) {
    if (i < 0 || i >= count) return;
    var gen = ++stepGen;
    var prev = current;
    if (prev !== i && state[prev] === 'playing') {
      stopClock();
      clearTimers();
      settleBeat(prev);
    }
    if (prev !== i) {
      hideMarks();
      clearTimers();
      slideGen += 1;
      slideAnim = null;
      if (reduce) {
        beats.forEach(function (b) {
          b.classList.remove('is-leaving', 'is-entering', 'is-in');
          b.style.transform = '';
          b.style.boxShadow = '';
        });
        story.classList.remove('is-sliding');
        applyBeatChrome(i);
        finishEnter(i, gen);
        return;
      }
      startSlide(prev, i);
      later(function () { finishEnter(i, gen); }, 460);
      return;
    }
    finishEnter(i, gen);
  }

  function syncFromScroll() {
    if (navLock || hashParked || framing) return;
    var i = stepFromScroll();
    if (i < 0) return;
    if (i === current && state[i] !== 'unseen') return;
    enterStep(i);
  }

  function scrollToY(y, done) {
    var gen = ++navGen;
    var target = Math.max(0, Math.round(y));
    navLock = true;
    hashParked = false;
    pauseSnap();
    function land() {
      if (gen !== navGen) return;
      jumpTo(target);
      navLock = false;
      restoreSnap();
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
      if (Math.abs(window.pageYOffset - target) <= 2 || performance.now() - started > 1800) {
        land();
        return;
      }
      requestAnimationFrame(poll);
    })();
  }

  function goToStep(i) {
    if (isNaN(i) || i < 0 || i >= count) return;
    takeOver();
    syncTrack();
    scrollToY(stepScrollY(i), function () {
      enterStep(i);
    });
  }

  function anchorY(el) {
    return el.getBoundingClientRect().top + window.pageYOffset - anchorTopOffset(el);
  }

  function bypassTo(el) {
    if (!el) return;
    takeOver();
    if (state[current] === 'playing') {
      stopClock();
      settleBeat(current);
    }
    window.__sgTrackBypass = true;
    hashParked = true;
    var gen = ++navGen;
    navLock = true;
    pauseSnap();
    var target = Math.max(0, Math.round(anchorY(el)));
    function land() {
      if (gen !== navGen) return;
      jumpTo(Math.max(0, Math.round(anchorY(el))));
      navLock = false;
      hashParked = true;
      restoreSnap();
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
    restoreSnap();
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
      if (state[current] === 'playing') {
        stopClock();
        settleBeat(current);
      }
      var note = document.getElementById('pass-opportunity');
      if (!note) return;
      bypassTo(note);
    });
  }

  window.addEventListener('scroll', function () {
    if (!scrollTick) {
      scrollTick = true;
      requestAnimationFrame(function () {
        scrollTick = false;
        syncFromScroll();
      });
    }
    if (story.classList.contains('is-sliding')) return;
    if (current === 0 && leadCallout && leadCallout.classList.contains('is-on') && (played[0] || reduce)) {
      placeLeadMarks();
    }
    if (current === 1 && revCallout && revCallout.classList.contains('is-on')) {
      var scrollLabel = revCallout.textContent;
      var scrollKey = scrollLabel.indexOf('Inbound') === 0 ? 'inbound' : scrollLabel.indexOf('Storage') === 0 ? 'storage' : scrollLabel.indexOf('Outbound') === 0 ? 'outbound' : 'total';
      var drawing = revArrow && revArrow.classList.contains('is-draw');
      placeRevMarks(scrollKey, scrollLabel);
      if (!drawing) settleArrow(revArrow);
    }
  }, { passive: true });

  function onUserIntent() {
    markVisitor();
    if (navLock) cancelNav();
    if (hashParked) hashParked = false;
  }
  window.addEventListener('wheel', onUserIntent, { passive: true });
  window.addEventListener('touchmove', onUserIntent, { passive: true });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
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
    if (current === 0 && (played[0] || reduce || story.classList.contains('is-arrived'))) {
      if (leadArrow && manualStep !== 0) leadArrow.classList.remove('is-draw');
      if (leadCallout && leadCallout.classList.contains('is-on')) placeLeadMarks();
    }
    if (current === 1 && revCallout && revCallout.classList.contains('is-on')) {
      var label = revCallout.textContent;
      var key = label.indexOf('Inbound') === 0 ? 'inbound' : label.indexOf('Storage') === 0 ? 'storage' : label.indexOf('Outbound') === 0 ? 'outbound' : 'total';
      placeRevMarks(key, label);
    }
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

  autoplay = false;
  if (reduce) {
    story.classList.add('is-how', 'is-how-settled', 'is-arrived');
    played = [true, true, true];
    state = ['settled', 'settled', 'settled'];
  }
  applyBeatChrome(0);
  lockHeight();
  syncTrack();
  paintCaptions(reduce ? 99 : 0);
  if (reduce) settleBeat(0);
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
