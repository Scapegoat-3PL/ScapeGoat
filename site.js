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

  function lockHeight() {
    if (!screen) return;
    var max = 0;
    beats.forEach(function (beat) {
      var was = beat.className;
      beat.classList.add('is-active');
      beat.style.position = 'relative';
      beat.style.visibility = 'hidden';
      beat.style.opacity = '0';
      max = Math.max(max, beat.offsetHeight);
      beat.className = was;
      beat.style.position = '';
      beat.style.visibility = '';
      beat.style.opacity = '';
    });
    var pad = parseFloat(getComputedStyle(screen).paddingTop) || 0;
    screen.style.minHeight = (max + pad) + 'px';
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

  function setArrow(svg, x1, y1, x2, y2, bend, lift, curve) {
    if (!svg) return;
    var line = svg.querySelector('.sg-arrow__line');
    var head = svg.querySelector('.sg-arrow__head');
    var mx = (x1 + x2) / 2 + (bend || 0);
    var my = (y1 + y2) / 2 + (lift == null ? -Math.abs(bend || 28) : lift);
    var d;
    var ang;
    if (curve === 'c' || curve === 'deskTotal') {
      var c1x;
      var c1y;
      var c2x;
      var c2y;
      if (curve === 'deskTotal') {
        c1x = x1 + 78;
        c1y = y1 + 6;
        c2x = x2 - 62;
        c2y = y2 - 48;
      } else {
        c1x = x1 + (bend || -36);
        c1y = y1 + Math.max(28, (y2 - y1) * 0.42);
        c2x = x2 + (lift == null ? -28 : lift);
        c2y = y2 - 8;
      }
      d = 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) +
        ' C' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
      ang = Math.atan2(y2 - c2y, x2 - c2x);
    } else {
      d = 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Q' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
      ang = Math.atan2(y2 - my, x2 - mx);
    }
    line.setAttribute('d', d);
    var len = deskMQ.matches ? 18 : 16;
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

  function placeLeadMarks() {
    var row = story.querySelector('.sg-mail--new');
    var search = story.querySelector('.sg-inbox__search');
    var tabs = story.querySelector('.sg-inbox__tabs');
    if (!row || !leadCallout || !marks) return;
    var rowBox = relBox(row);
    var desk = deskMQ.matches;
    if (desk && search) {
      var s = relBox(search);
      var badge = story.querySelector('.sg-mail--new .sg-badge') || row;
      var b = relBox(badge);
      leadCallout.style.left = (s.x + s.w - 268) + 'px';
      leadCallout.style.top = (s.y + 10) + 'px';
      leadCallout.classList.add('is-on');
      var pill = relBox(leadCallout);
      setArrow(leadArrow, pill.cx + 18, pill.y + pill.h - 2, b.x + b.w + 8, b.cy, 54, 18);
    } else {
      var t = tabs ? relBox(tabs) : rowBox;
      var badgeM = story.querySelector('.sg-mail--new .sg-badge') || row;
      var bm = relBox(badgeM);
      var leadW = leadCallout.offsetWidth || 168;
      leadCallout.style.left = Math.max(8, Math.min(t.x + t.w - leadW - 8, marks.clientWidth - leadW - 10)) + 'px';
      leadCallout.style.top = (t.y + 4) + 'px';
      leadCallout.classList.add('is-on');
      var pillM = relBox(leadCallout);
      setArrow(leadArrow, pillM.x + 18, pillM.y + pillM.h - 1, bm.x + bm.w + 6, bm.cy, 36, 10);
    }
  }

  function placeRevMarks(key, label) {
    var target = story.querySelector('[data-mark="' + key + '"]');
    var brief = story.querySelector('.sg-brief');
    if (!target || !brief || !revCallout) return;
    revCallout.textContent = label;
    revCallout.classList.add('is-on');
    var t = relBox(target);
    var card = relBox(brief);
    var desk = deskMQ.matches;
    var pillW = revCallout.offsetWidth;
    var pillH = revCallout.offsetHeight;
    if (desk) {
      var left = card.x - 42 - pillW;
      var top = key === 'total' ? (card.y - pillH - 10) : (t.cy - pillH / 2);
      revCallout.style.left = Math.max(4, left) + 'px';
      revCallout.style.top = top + 'px';
      var pill = relBox(revCallout);
      if (key === 'total') {
        setArrow(revArrow, pill.x + pill.w - 2, pill.cy + 2, t.cx - 34, t.cy + 1, 0, 0, 'deskTotal');
      } else {
        setArrow(revArrow, pill.x + pill.w - 2, pill.cy, t.cx - 18, t.cy, 16, -18);
      }
    } else {
      var capEl = story.querySelector('.sg-caption.is-active');
      var capBox = capEl ? relBox(capEl) : null;
      var topM = capBox ? (capBox.y + capBox.h + 8) : (card.y - pillH - 8);
      if (topM + pillH + 8 > card.y) topM = card.y - pillH - 8;
      revCallout.style.left = Math.max(4, card.x + 8) + 'px';
      revCallout.style.top = Math.max(2, topM) + 'px';
      var pillM = relBox(revCallout);
      var endX = key === 'total' ? (t.x + 8) : (t.x - 2);
      setArrow(revArrow, pillM.x + 16, pillM.y + pillM.h - 1, endX, t.cy, -28, -22, 'c');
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

  window.addEventListener('scroll', fastFinishIfNeeded, { passive: true });
  window.addEventListener('resize', refreshMarks);
  function refreshMarks() {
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
