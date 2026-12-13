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
      });
    });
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
          body: JSON.stringify({ city: city, email: email, list: 'outside-socal-regional-waitlist', page: location.pathname, timestamp: new Date().toISOString() })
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
    y = trackTop() - stickyTop + range() * ((i + 0.5) / count);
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
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(); update(); });
  window.addEventListener('load', function () { fit(); update(); });
  setBeat(0);
  fit();
  update();
})();
