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


/* Homepage scroll story: pinned stage swaps beats on scroll progress; pills jump between beats.
   Only runs where .sg-story exists (index.html). Without JS the beats stack in normal flow. */
(function () {
  var story = document.querySelector('.sg-story');
  if (!story || !('IntersectionObserver' in window)) return;
  var track = story.querySelector('.sg-story__track');
  var stage = story.querySelector('.sg-story__stage');
  var beats = story.querySelectorAll('.sg-beat');
  var pills = story.querySelectorAll('.sg-pill');
  var captions = story.querySelectorAll('.sg-caption');
  var screen = story.querySelector('.sg-screen');
  var count = beats.length;
  var current = -1;
  var ticking = false;
  var inView = false;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;


  // ---- Desktop layout (>= 861px wide and >= 600px tall; the same query the stylesheet uses) ----
  // Cards are scaled to the window with CSS zoom: steps 1 and 2 fit the pinned stage; step 3 is a long
  // single-column rate sheet that is scaled by width only and scrolls with the page inside the stage.
  var deskMQ = window.matchMedia('(min-width: 861px) and (min-height: 600px)');
  var wideMQ = window.matchMedia('(min-width: 1200px) and (min-height: 600px)');
  var colsMQ = window.matchMedia('(min-width: 1024px) and (min-height: 600px)');
  var bigMQ = window.matchMedia('(min-width: 1600px) and (min-height: 700px)'); // large screens: step 1 inbox also fits the stage height
  var deskOn = false;
  var extra = 0;          // extra track height (px) used to scroll cards that are taller than the stage
  var over = [0, 0, 0];   // per step: how far (px) the card runs past the stage; it scrolls with the page
  var kz = [1, 1, 1];     // per step: zoom applied to the card
  var lastOff = [-1, -1, -1];

  function clamp(v, lo, hi) { return Math.min(Math.max(v, lo), hi); }

  function clearDesk() {
    deskOn = false; extra = 0; over = [0, 0, 0]; lastOff = [-1, -1, -1];
    story.classList.remove('is-long', 'is-fade');
    var railEl = story.querySelector('.sg-story__rail'); if (railEl) railEl.style.height = '';
    beats.forEach(function (b) { b.classList.remove('is-over'); });
    ['--sg-row', '--sg-kr', '--sg-kp', '--sg-extra', '--sg-ft', '--sg-fb'].forEach(function (n) { story.style.removeProperty(n); });
    story.querySelectorAll('.sg-fit').forEach(function (el) { el.style.zoom = ''; el.style.width = ''; el.style.transform = ''; el.style.marginBottom = ''; });
    stage.style.paddingTop = ''; stage.style.paddingBottom = '';
  }

    // Two-column desktop (>= 1024px wide): every card has the same visual width, set by the right column.
  function fitDeskCols() {
    deskOn = true;
    var fits = story.querySelectorAll('.sg-fit');
    var rail = story.querySelector('.sg-story__rail');
    story.style.setProperty('--sg-extra', '0px');
    stage.style.paddingTop = ''; stage.style.paddingBottom = '';
    rail.style.height = '';
    fits.forEach(function (el, i) { el.style.zoom = '1'; el.style.transform = ''; el.style.marginBottom = ''; el.style.width = (i === 0 ? 640 : 560) + 'px'; });
    var h = [];
    fits.forEach(function (el, i) { h[i] = el.offsetHeight; });
    var target = Math.min(680, screen.clientWidth - 16);
    var kk0 = [target / 640, target / 560, target / 560];
    if (bigMQ.matches && h[0] > 0) kk0[0] = Math.min(kk0[0], (screen.clientHeight - 12) / h[0]);
    fits.forEach(function (el, i) { el.style.zoom = kk0[i].toFixed(4); });
    kz = kk0;
    // A card taller than the stage (the long rate sheet, sometimes the brief) scrolls with the page.
    var screenH = screen.clientHeight;
    extra = 0;
    for (var i = 0; i < 3; i++) { over[i] = Math.max(0, Math.ceil(h[i] * kz[i] - screenH)); extra += over[i]; }
    story.style.setProperty('--sg-extra', extra + 'px');
    story.classList.toggle('is-long', extra > 0);
    beats.forEach(function (b, n) { b.classList.toggle('is-over', over[n] > 0); });
    lastOff = [-1, -1, -1];
    return true;
  }

  // 861 to 1023px wide: heading band above the card.
  function fitDesk() {
    deskOn = true;
    var fits = story.querySelectorAll('.sg-fit');
    var rail = story.querySelector('.sg-story__rail');
    var wide = wideMQ.matches;
    var base = wide ? [640, 560, 640] : [560, 560, 560];
    var vw = document.documentElement.clientWidth;
    story.style.setProperty('--sg-extra', '0px');
    fits.forEach(function (el, i) { el.style.zoom = '1'; el.style.transform = ''; el.style.marginBottom = ''; el.style.width = base[i] + 'px'; });
    var h = [];
    fits.forEach(function (el, i) { h[i] = el.offsetHeight; });
    stage.style.paddingTop = ''; stage.style.paddingBottom = '';
    var cs = getComputedStyle(stage);
    var innerH = stage.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    // Large screens: the walkthrough stops growing (about the size it has at 1536px wide) and stays centred.
    var MAXW = 1600, MAXH = 1250;
    if (innerH > MAXH) {
      var padV = Math.floor((innerH - MAXH) / 2);
      stage.style.paddingTop = (parseFloat(cs.paddingTop) + padV) + 'px';
      stage.style.paddingBottom = (parseFloat(cs.paddingBottom) + padV) + 'px';
      innerH = MAXH;
    }
    var vwc = Math.min(vw, MAXW);
    var row = Math.min(vw - 48, MAXW - 48);
    var SHADOW = 16;

    // Heading, pills and caption sit in a band above the card and scale with the window.
    var kr = clamp(Math.min(vwc / 820, innerH / 380), 1.2, 2.3);
    story.style.setProperty('--sg-row', row + 'px');
    story.style.setProperty('--sg-kr', kr.toFixed(3));
    story.style.setProperty('--sg-kp', Math.min(kr, 1.6).toFixed(3));
    rail.style.height = '';
    var capEls = story.querySelectorAll('.sg-caption');
    var band = rail.offsetHeight;
    capEls.forEach(function (c) {
      var was = c.className;
      capEls.forEach(function (o) { o.style.display = 'none'; });
      c.style.display = 'block';
      band = Math.max(band, rail.offsetHeight);
      capEls.forEach(function (o) { o.style.display = ''; });
      c.className = was;
    });
    rail.style.height = band + 'px';
    var area = innerH - band - 18 * kr;

    // Card zoom: the window width sets the target; the inbox is short, so it grows to fill the width and height.
    var t = clamp(vwc / 850, 1.45, 2.4);
    var kk = [
      Math.min(2.2, (row - SHADOW) / base[0], area / h[0]),
      Math.min((row - SHADOW) / base[1], Math.max(t, Math.min(area / h[1], 2.8))),
      Math.min((row - SHADOW) / base[2], t)
    ];
    kk[0] = Math.max(kk[0], Math.min(t, (row - SHADOW) / base[0]));
    fits.forEach(function (el, i) { el.style.zoom = kk[i].toFixed(4); });
    kz = kk;

    // A card taller than the stage (the long rate sheet, and usually the brief) scrolls with the page:
    // each one adds the part below the fold to the track.
    var screenH = screen.clientHeight;
    extra = 0;
    for (var i = 0; i < 3; i++) { over[i] = Math.max(0, Math.ceil(h[i] * kz[i] - screenH)); extra += over[i]; }
    story.style.setProperty('--sg-extra', extra + 'px');
    story.classList.toggle('is-long', extra > 0);
    beats.forEach(function (b, k) { b.classList.toggle('is-over', over[k] > 0); });
    lastOff = [-1, -1, -1];
    return true;
  }

  // Slice lengths on desktop: every step gets one run, plus the distance its card scrolls (if it is taller than the stage).
  function deskRun() { return (range() - extra) / count; }
  function deskStart(i) { var run = deskRun(), st = 0; for (var k = 0; k < i; k++) st += run + over[k]; return st; }

  function deskUpdate(y) {
    var run = deskRun(), st = 0, i = 0;
    for (var k = 0; k < count; k++) {
      if (y >= st + run + over[k] && k < count - 1) { st += run + over[k]; i = k + 1; } else { i = k; break; }
    }
    setBeat(i);
    var fit = beats[i].querySelector('.sg-fit');
    var off = over[i] > 0 ? Math.round(clamp(y - st - run * 0.25, 0, over[i])) : 0;
    if (off !== lastOff[i]) {
      lastOff[i] = off;
      fit.style.transform = off ? 'translateY(' + (-off / kz[i]).toFixed(2) + 'px)' : '';
      story.style.setProperty('--sg-ft', Math.min(off, 28) + 'px');
      story.style.setProperty('--sg-fb', Math.min(over[i] - off, 28) + 'px');
    }
    story.classList.toggle('is-fade', over[i] > 0);
  }

  story.classList.add('is-live');

  // Scroll brakes: one invisible snap anchor per beat, placed so the snapped scroll position is the middle
  // of that beat's slice of the track (the same spot the 1 / 2 / 3 pills scroll to). Only present in live mode.
  var snaps = [];
  function syncSnaps() {
    var live = story.classList.contains('is-live');
    if (!live) {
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
    var stickyTop = parseFloat(getComputedStyle(stage).top) || 0;
    var padTop = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    var len = range();
    for (var k = 0; k < snaps.length; k++) {
      // snap target y = anchor doc top + scroll-margin-top - scroll-padding-top; we want trackTop - stickyTop + len * mid
      snaps[k].style.top = (len * ((k + 0.5) / count) - stickyTop + padTop).toFixed(1) + 'px';
    }
    document.documentElement.classList.add('sg-snap');
  }

  function setBeat(i) {
    if (i === current) return;
    current = i;
    for (var k = 0; k < count; k++) {
      var on = k === i;
      beats[k].classList.toggle('is-active', on);
      beats[k].setAttribute('aria-hidden', on ? 'false' : 'true');
      if (pills[k]) { pills[k].classList.toggle('is-active', on); pills[k].setAttribute('aria-pressed', on ? 'true' : 'false'); }
      if (captions[k]) captions[k].classList.toggle('is-active', on);
    }
    story.setAttribute('data-beat', String(i));
  }

  // Scale each artifact down (never up) so it fits the pinned screen. If a viewport is too short to
  // pin legibly, drop back to the stacked layout instead of shrinking text too far.
  var MIN_SCALE = 0.7;
  function fit() {
    story.classList.add('is-live');
    if (deskMQ.matches) {
      if (colsMQ.matches ? fitDeskCols() : fitDesk()) { story.classList.remove('is-stacked'); syncSnaps(); return; }
      story.classList.remove('is-live'); story.classList.add('is-stacked'); syncSnaps(); return;
    }
    if (deskOn) clearDesk();
    var fits = story.querySelectorAll('.sg-fit');
    fits.forEach(function (el) { el.style.transform = ''; el.style.marginBottom = ''; });
    var avail = screen.clientHeight - 16;
    var worst = 1;
    fits.forEach(function (el) { if (avail > 0) worst = Math.min(worst, avail / el.offsetHeight); });
    if (worst < MIN_SCALE) { story.classList.remove('is-live'); story.classList.add('is-stacked'); syncSnaps(); return; }
    story.classList.remove('is-stacked');
    fits.forEach(function (el) {
      var h = el.offsetHeight;
      var s = h > avail ? avail / h : 1;
      if (s < 1) {
        el.style.transform = 'scale(' + s.toFixed(3) + ')';
        el.style.marginBottom = (-h * (1 - s)).toFixed(1) + 'px';
      }
    });
    syncSnaps();
  }

  function range() {
    return Math.max(track.offsetHeight - stage.offsetHeight, 1);
  }

  function trackTop() {
    return track.getBoundingClientRect().top + window.pageYOffset;
  }

  function update() {
    ticking = false;
    if (navLock) return;
    if (!story.classList.contains('is-live')) { updateStacked(); return; }
    var stickyTop = parseFloat(getComputedStyle(stage).top) || 0;
    if (deskOn) {
      deskUpdate(clamp(window.pageYOffset + stickyTop - trackTop(), 0, range() - 0.01));
      return;
    }
    var p = (window.pageYOffset + stickyTop - trackTop()) / range();
    p = Math.min(Math.max(p, 0), 0.9999);
    setBeat(Math.floor(p * count));
  }

  // Stacked mode: the last beat whose top has passed the upper part of the viewport is the active one.
  function updateStacked() {
    if (navLock) return;
    var mid = window.innerHeight * 0.6;
    var pick = 0;
    for (var k = 0; k < count; k++) { if (beats[k].getBoundingClientRect().top <= mid) pick = k; }
    setBeat(pick);
  }

  function onScroll() {
    if (navLock || !inView || ticking) return;
    if (!story.classList.contains('is-live')) { ticking = true; window.requestAnimationFrame(function () { ticking = false; updateStacked(); }); return; }
    ticking = true;
    window.requestAnimationFrame(update);
  }

  // Jump to a beat: scroll the page to the middle of that beat's slice of the track.
  // Pill navigation must not fight scroll snapping: WebKit (iOS / macOS Safari) can cancel or snap back a
  // programmatic smooth scroll while html.sg-snap is active, and the scroll-driven update() would repaint
  // intermediate beats on the way. So while a jump runs, scroll-driven updates are locked and (in live mode)
  // snapping and smooth scrolling are switched off; both are restored once the jump lands.
  var navLock = false;
  var navTarget = -1;
  var navTimer = 0;
  var navY = 0;
  var rootStyle = document.documentElement.style;

  function endNav() {
    if (!navLock) return;
    clearTimeout(navTimer);
    window.removeEventListener('scrollend', onNavScrollEnd);
    rootStyle.scrollBehavior = 'auto';
    if (Math.abs(window.pageYOffset - navY) > 2) window.scrollTo({ top: navY, behavior: 'auto' });
    rootStyle.scrollBehavior = '';
    if (story.classList.contains('is-live')) document.documentElement.classList.add('sg-snap');
    navLock = false;
    if (navTarget >= 0) setBeat(navTarget);
    navTarget = -1;
  }

  function onNavScrollEnd() {
    // Ignore the end of any earlier momentum scroll; finish once the jump has landed.
    if (Math.abs(window.pageYOffset - navY) <= 2) endNav();
  }

  function beginNav(i, y, wait) {
    clearTimeout(navTimer);
    navLock = true;
    navTarget = i;
    navY = Math.max(Math.round(y), 0);
    window.removeEventListener('scrollend', onNavScrollEnd);
    window.addEventListener('scrollend', onNavScrollEnd);
    navTimer = setTimeout(endNav, wait);
  }

  function goTo(i, smooth) {
    if (isNaN(i) || i < 0 || i >= count) return;
    var y;
    if (!story.classList.contains('is-live')) {
      // Stacked mode: place the beat just under the sticky header and the sticky step rail.
      var header = document.querySelector('.site-header');
      var rail = story.querySelector('.sg-story__rail');
      var headerH = header ? header.getBoundingClientRect().height : 0;
      var railH = rail ? rail.getBoundingClientRect().height : 0;
      y = beats[i].getBoundingClientRect().top + window.pageYOffset - headerH - railH - 12;
      beginNav(i, y, smooth && !reduce ? 900 : 150);
      setBeat(i);
      window.scrollTo({ top: navY, behavior: smooth && !reduce ? 'smooth' : 'auto' });
      return;
    }
    // Live mode: the card swap is animated in place by setBeat, so move the track instantly.
    var stickyTop = parseFloat(getComputedStyle(stage).top) || 0;
    if (deskOn) {
      // Desktop: the middle of a step; a card that scrolls lands with its top showing.
      y = trackTop() - stickyTop + deskStart(i) + deskRun() * (over[i] > 0 ? 0.12 : 0.5);
    } else {
      y = trackTop() - stickyTop + range() * ((i + 0.5) / count);
    }
    beginNav(i, y, 160);
    document.documentElement.classList.remove('sg-snap');
    rootStyle.scrollBehavior = 'auto';
    setBeat(i);
    window.scrollTo({ top: navY, behavior: 'auto' });
  }
  window.sgStoryGoTo = goTo;

  pills.forEach(function (pill) {
    pill.addEventListener('click', function () { goTo(parseInt(pill.getAttribute('data-beat'), 10), true); });
  });
  story.querySelectorAll('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', function () { goTo(parseInt(btn.getAttribute('data-goto'), 10), true); });
  });

  new IntersectionObserver(function (entries) {
    inView = entries[0].isIntersecting;
    if (inView) update();
  }).observe(track);

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', function () { fit(); update(); });
  [deskMQ, wideMQ, colsMQ, bigMQ].forEach(function (mq) {
    if (mq.addEventListener) mq.addEventListener('change', function () { fit(); update(); });
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(); update(); });
  window.addEventListener('load', function () { fit(); update(); });
  setBeat(0);
  fit();
  update();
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
