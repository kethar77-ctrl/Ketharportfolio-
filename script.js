(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Starting loading page: smooth progress up to 100%, never traps user
   * ------------------------------------------------------------------ */
  const pageLoader = document.getElementById('page-loader');
  const loaderFill = document.getElementById('loader-fill');
  const loaderPct = document.getElementById('loader-percent');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  if (pageLoader) {
    const startTime = performance.now();
    const minDuration = reduceMotion.matches ? 180 : 750;
    const maxWait = 1600;
    let progress = 12;
    let settled = false;
    let closed = false;
    let rafId = 0;

    document.documentElement.style.overflow = 'hidden';

    const setLoaderProgress = (val) => {
      const pct = Math.min(100, Math.max(0, Math.round(val)));
      if (loaderFill) loaderFill.style.width = `${pct}%`;
      if (loaderPct) loaderPct.textContent = `${pct}%`;
    };

    const closeLoader = () => {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(rafId);
      setLoaderProgress(100);
      setTimeout(() => {
        pageLoader.dataset.done = 'true';
        pageLoader.setAttribute('aria-hidden', 'true');
        document.documentElement.style.overflow = '';
        setTimeout(() => { pageLoader.style.display = 'none'; }, 550);
      }, reduceMotion.matches ? 40 : 180);
    };

    const tick = (now) => {
      const elapsed = now - startTime;
      const target = settled ? 100 : Math.min(88, 12 + (elapsed / 900) * 76);
      progress += (target - progress) * (settled ? 0.25 : 0.08);
      setLoaderProgress(progress);

      if ((settled && elapsed >= minDuration && progress >= 97) || elapsed >= maxWait) {
        closeLoader();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const heroImgEl = document.getElementById('memoji');
    const imgReady = !heroImgEl || heroImgEl.complete
      ? Promise.resolve()
      : new Promise((res) => {
          heroImgEl.addEventListener('load', res, { once: true });
          heroImgEl.addEventListener('error', res, { once: true });
        });
    const fontsReady = document.fonts?.ready || Promise.resolve();
    const winLoaded = document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise((res) => window.addEventListener('load', res, { once: true }));

    Promise.all([imgReady, fontsReady, winLoaded]).then(() => {
      settled = true;
    });
  }

  // Icons. Guarded so a CDN failure doesn't take the carousels down with it.
  window.lucide?.createIcons();

  const yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const DRAG_MULTIPLIER = 1.6; // how far the track moves per px of mouse drag
  const DRAG_THRESHOLD = 4;    // px before a press counts as a drag (not a click)
  const RESUME_DELAY = 1500;   // ms of quiet after touch/scroll before autoplay resumes

  /* ------------------------------------------------------------------ *
   * Shared portrait hole-repair helper (seals transparent hair cutouts
   * in memoji.webp so background letters don't bleed through)
   * ------------------------------------------------------------------ */
  function dilateH(src, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      let run = 0;
      for (let x = 0; x < Math.min(r, w); x += 1) run += src[row + x];
      for (let x = 0; x < w; x += 1) {
        if (x + r < w) run += src[row + x + r];
        if (x - r - 1 >= 0) run -= src[row + x - r - 1];
        out[row + x] = run > 0 ? 1 : 0;
      }
    }
    return out;
  }

  function dilateV(src, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let x = 0; x < w; x += 1) {
      let run = 0;
      for (let y = 0; y < Math.min(r, h); y += 1) run += src[y * w + x];
      for (let y = 0; y < h; y += 1) {
        if (y + r < h) run += src[(y + r) * w + x];
        if (y - r - 1 >= 0) run -= src[(y - r - 1) * w + x];
        out[y * w + x] = run > 0 ? 1 : 0;
      }
    }
    return out;
  }

  function erodeH(src, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      let count = 0;
      let sum = 0;
      for (let x = 0; x < Math.min(r, w); x += 1) {
        sum += src[row + x];
        count += 1;
      }
      for (let x = 0; x < w; x += 1) {
        if (x + r < w) { sum += src[row + x + r]; count += 1; }
        if (x - r - 1 >= 0) { sum -= src[row + x - r - 1]; count -= 1; }
        out[row + x] = sum === count ? 1 : 0;
      }
    }
    return out;
  }

  function erodeV(src, w, h, r) {
    const out = new Uint8Array(w * h);
    for (let x = 0; x < w; x += 1) {
      let count = 0;
      let sum = 0;
      for (let y = 0; y < Math.min(r, h); y += 1) {
        sum += src[y * w + x];
        count += 1;
      }
      for (let y = 0; y < h; y += 1) {
        if (y + r < h) { sum += src[(y + r) * w + x]; count += 1; }
        if (y - r - 1 >= 0) { sum -= src[(y - r - 1) * w + x]; count -= 1; }
        out[y * w + x] = sum === count ? 1 : 0;
      }
    }
    return out;
  }

  window.__repairPortraitCanvas = (image) => {
    const w = image.naturalWidth || image.width;
    const h = image.naturalHeight || image.height;
    if (!w || !h) return null;

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(image, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const total = w * h;

    // 1) Binary silhouette mask from alpha
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i += 1) {
      mask[i] = data[i * 4 + 3] >= 80 ? 1 : 0;
    }

    // 2) Topological interior hole fill (BFS from image perimeter)
    const outside = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    const pushIfOutside = (idx) => {
      if (!mask[idx] && !outside[idx]) {
        outside[idx] = 1;
        queue[tail++] = idx;
      }
    };
    for (let x = 0; x < w; x += 1) {
      pushIfOutside(x);
      pushIfOutside((h - 1) * w + x);
    }
    for (let y = 0; y < h; y += 1) {
      pushIfOutside(y * w);
      pushIfOutside(y * w + w - 1);
    }
    while (head < tail) {
      const idx = queue[head++];
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) pushIfOutside(idx - 1);
      if (x + 1 < w) pushIfOutside(idx + 1);
      if (y > 0) pushIfOutside(idx - w);
      if (y + 1 < h) pushIfOutside(idx + w);
    }

    // 3) Morphological closing in the hair zone (top 50%) to seal edge-touching cutouts
    const hairLimitY = Math.floor(h * 0.50);
    const closed = erodeV(erodeH(dilateV(dilateH(mask, w, h, 8), w, h, 8), w, h, 8), w, h, 8);

    // 4) Backfill sealed holes with natural dark hair tone (#141114) underneath original pixel
    const fillR = 20;
    const fillG = 17;
    const fillB = 20;
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const idx = row + x;
        const p = idx * 4;
        const origA = data[p + 3];
        const isInteriorHole = !outside[idx];
        const isHairGap = y < hairLimitY && closed[idx];
        if ((isInteriorHole || isHairGap) && origA < 250) {
          const a = origA / 255;
          data[p] = Math.round(data[p] * a + fillR * (1 - a));
          data[p + 1] = Math.round(data[p + 1] * a + fillG * (1 - a));
          data[p + 2] = Math.round(data[p + 2] * a + fillB * (1 - a));
          data[p + 3] = 255;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return c;
  };

  // Also apply repaired portrait to the flat DOM <img> (useful as fallback when WebGL is off/reduced)
  const heroImg = document.getElementById('memoji');
  if (heroImg && !heroImg.dataset.repaired) {
    const applyFallbackRepair = () => {
      if (heroImg.dataset.repaired) return;
      try {
        const repaired = window.__repairPortraitCanvas(heroImg);
        if (repaired) {
          heroImg.dataset.repaired = 'true';
          heroImg.src = repaired.toDataURL('image/webp', 0.92);
        }
      } catch {
        // Cross-origin file:// fallback handled by scene3d.js via memoji-data.js
      }
    };
    if (heroImg.complete && heroImg.naturalWidth) applyFallbackRepair();
    else heroImg.addEventListener('load', applyFallbackRepair, { once: true });
  }

  /* ------------------------------------------------------------------ *
   * Shared motion state (reduced-motion preference + manual toggle)
   * ------------------------------------------------------------------ */
  const motion = { paused: reduceMotion.matches };
  const motionListeners = new Set();
  const toggle = document.getElementById('motion-toggle');

  function setPaused(value) {
    motion.paused = value;
    if (toggle) toggle.dataset.paused = String(value);
    motionListeners.forEach((fn) => fn());
    // scene3d.js listens for this so the "Pause motion" button also freezes the WebGL scene
    document.dispatchEvent(new CustomEvent('portfolio:motion', { detail: { paused: value } }));
  }

  if (toggle) {
    toggle.dataset.paused = String(motion.paused);
    toggle.addEventListener('click', () => setPaused(!motion.paused));
  }
  reduceMotion.addEventListener?.('change', (e) => setPaused(e.matches));

  /* ------------------------------------------------------------------ *
   * Videos: only play what's actually on screen
   * ------------------------------------------------------------------ */
  const videos = new Set();

  function syncVideo(video) {
    const shouldPlay = !motion.paused && video.dataset.inView === 'true';
    if (shouldPlay) video.play().catch(() => {});
    else video.pause();
  }

  const videoObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
        for (const { target, isIntersecting } of entries) {
          target.dataset.inView = String(isIntersecting);
          syncVideo(target);
        }
      }, { threshold: 0.25 })
    : null;

  function watchVideo(video) {
    // cloneNode() copies the `muted` attribute but not the muted *property*,
    // and browsers refuse to autoplay unmuted video.
    video.muted = true;
    videos.add(video);
    if (videoObserver) {
      videoObserver.observe(video);
    } else {
      video.dataset.inView = 'true';
      syncVideo(video);
    }
  }

  motionListeners.add(() => videos.forEach(syncVideo));

  /* ------------------------------------------------------------------ *
   * Auto-scrolling, draggable, seamlessly looping tracks
   * ------------------------------------------------------------------ */
  function initTrack(track) {
    const content = track.querySelector('.track-content');
    if (!content) return;

    const originals = Array.from(content.children);
    if (!originals.length) return;

    // data-speed is authored as px per frame at 60fps; convert to px/second
    const speed = (parseFloat(track.dataset.speed) || 0.8) * 60;

    let sets = 1;        // how many copies of the original cards exist
    let period = 0;      // exact px distance covering one full set of cards
    let pos = 0;         // float scroll position (scrollLeft can't hold fractions)
    let raf = 0;
    let last = 0;
    let pausedUntil = 0;
    let hovered = false;
    let focused = false;
    let dragging = false;
    let visible = false;
    let moved = false;
    let suppressClick = false;
    let startX = 0;
    let lastX = 0;
    let idleTimer = 0;
    let layoutRaf = 0;

    content.querySelectorAll('video').forEach(watchVideo);

    function addSet() {
      for (const card of originals) {
        const clone = card.cloneNode(true);
        // Clones are visual only: hide from assistive tech and keyboard.
        clone.setAttribute('aria-hidden', 'true');
        clone.querySelectorAll('a, button, [tabindex]').forEach((el) => el.setAttribute('tabindex', '-1'));
        clone.querySelectorAll('video').forEach((v) => {
          v.preload = 'none'; // avoid pre-buffering duplicate video streams on mobile
          watchVideo(v);
        });
        content.appendChild(clone);
      }
      sets += 1;
    }

    // Keep pos inside [period, 2*period). Content repeats every `period`px, so
    // jumping by whole periods is invisible.
    function wrapPos() {
      pos = period + ((((pos - period) % period) + period) % period);
    }

    function write() {
      track.scrollLeft = pos;
    }

    function layout() {
      while (sets < 2) addSet();

      // Measure the real distance between card 0 and its first clone. Dividing
      // scrollWidth by 3 (the old approach) ignores padding and gaps, which
      // caused a visible jump every loop.
      const newPeriod = content.children[originals.length].offsetLeft - content.children[0].offsetLeft;
      if (newPeriod <= 0) return; // styles not applied yet, or track hidden

      // Wide screens need more copies so the right edge never runs out of cards.
      const needed = Math.ceil(track.clientWidth / newPeriod) + 2;
      while (sets < needed) addSet();

      pos = period === 0 ? newPeriod : (pos / period) * newPeriod;
      period = newPeriod;
      wrapPos();
      write();
    }

    function scheduleLayout() {
      cancelAnimationFrame(layoutRaf);
      layoutRaf = requestAnimationFrame(layout);
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(now - last, 64) / 1000; // clamp so tab-switches don't cause jumps
      last = now;
      if (dragging || hovered || focused || now < pausedUntil || period <= 0) return;
      pos += speed * dt;
      wrapPos();
      write();
    }

    // Run the animation loop only while the row is on screen and motion is allowed.
    function syncLoop() {
      const shouldRun = visible && !motion.paused;
      if (shouldRun && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      } else if (!shouldRun && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }

    /* ---- native scrolling (touch, trackpad, keyboard) ---- */
    track.addEventListener('scroll', () => {
      if (Math.abs(track.scrollLeft - pos) < 1.5) return; // our own write
      pos = track.scrollLeft;
      pausedUntil = performance.now() + RESUME_DELAY;

      // Hitting a hard edge: wrap right away. Otherwise wait until scrolling
      // settles so we don't interrupt touch momentum.
      const max = track.scrollWidth - track.clientWidth;
      if (pos < 1 || pos > max - 1) {
        wrapPos();
        write();
        return;
      }
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        wrapPos();
        write();
      }, 150);
    }, { passive: true });

    /* ---- pause on hover / keyboard focus / touch ---- */
    track.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hovered = true; });
    track.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hovered = false; });
    track.addEventListener('focusin', (e) => {
      // :focus-visible ignores focus from mouse clicks, so clicking the
      // track doesn't pause it forever.
      if (e.target.matches(':focus-visible')) focused = true;
    });
    track.addEventListener('focusout', (e) => {
      if (!track.contains(e.relatedTarget)) focused = false;
    });

    /* ---- mouse drag (touch and pen use native scrolling) ---- */
    function onMove(e) {
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      if (!moved && Math.abs(e.clientX - startX) > DRAG_THRESHOLD) moved = true;
      if (!moved) return;
      pos -= dx * DRAG_MULTIPLIER;
      wrapPos();
      write();
    }

    function onUp() {
      dragging = false;
      track.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      suppressClick = moved;
      if (moved) setTimeout(() => { suppressClick = false; }, 0);
    }

    track.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') {
        pausedUntil = performance.now() + RESUME_DELAY;
        return;
      }
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = lastX = e.clientX;
      track.classList.add('is-dragging');
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    // A drag shouldn't also "click" the link under the cursor when released.
    track.addEventListener('click', (e) => {
      if (suppressClick) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    // Stop the browser's native link/image drag-and-drop from hijacking the gesture.
    track.addEventListener('dragstart', (e) => e.preventDefault());

    /* ---- wiring ---- */
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        syncLoop();
      }).observe(track);
    } else {
      visible = true;
      syncLoop();
    }

    motionListeners.add(syncLoop);

    const resizeObserver = new ResizeObserver(scheduleLayout);
    resizeObserver.observe(track);
    resizeObserver.observe(content);
  }

  document.querySelectorAll('.interactive-track').forEach(initTrack);

  /* ------------------------------------------------------------------ *
   * Scroll progress bar, back-to-top, and quick-contact floating dock
   * ------------------------------------------------------------------ */
  const progressBar = document.getElementById('scroll-progress');
  const backToTop = document.getElementById('back-to-top');
  const quickDock = document.getElementById('quick-contact-dock');
  const contactFooter = document.getElementById('contact');

  let scrollTicking = false;
  const syncScrollUI = () => {
    scrollTicking = false;
    const sy = window.scrollY;

    if (progressBar) {
      const doc = document.documentElement;
      const max = doc.scrollHeight - doc.clientHeight;
      const pct = max > 0 ? Math.min(1, Math.max(0, sy / max)) : 0;
      progressBar.style.transform = `scaleX(${pct})`;
    }

    const pastHero = sy > window.innerHeight * 0.65;
    if (backToTop) {
      backToTop.dataset.visible = String(sy > window.innerHeight * 0.8);
    }
    if (quickDock) {
      const footerTop = contactFooter ? contactFooter.getBoundingClientRect().top : Infinity;
      const nearFooter = footerTop < window.innerHeight - 60;
      quickDock.dataset.visible = String(pastHero && !nearFooter);
    }
  };

  window.addEventListener('scroll', () => {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(syncScrollUI);
  }, { passive: true });
  syncScrollUI();

  if (backToTop) {
    backToTop.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    });
  }

  /* ------------------------------------------------------------------ *
   * Memoji avatar: gentle pointer-reactive tilt (desktop/mouse only)
   * ------------------------------------------------------------------ */
  const memojiWrap = document.getElementById('memoji-wrap');
  if (memojiWrap && window.matchMedia('(pointer: fine)').matches) {
    let tiltRaf = 0;
    const MAX_TILT_DEG = 9;

    const applyTilt = (e) => {
      const rect = memojiWrap.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width - 0.5;
      const py = (e.clientY - rect.top) / rect.height - 0.5;
      memojiWrap.style.setProperty('--tilt-y', `${(px * MAX_TILT_DEG).toFixed(2)}deg`);
      memojiWrap.style.setProperty('--tilt-x', `${(-py * MAX_TILT_DEG).toFixed(2)}deg`);
    };

    memojiWrap.addEventListener('pointerenter', () => memojiWrap.classList.add('is-tilting'));
    memojiWrap.addEventListener('pointermove', (e) => {
      cancelAnimationFrame(tiltRaf);
      tiltRaf = requestAnimationFrame(() => applyTilt(e));
    });
    memojiWrap.addEventListener('pointerleave', () => {
      memojiWrap.classList.remove('is-tilting');
      memojiWrap.style.setProperty('--tilt-x', '0deg');
      memojiWrap.style.setProperty('--tilt-y', '0deg');
    });
  }

  /* ------------------------------------------------------------------ *
   * Animated stat counters: count up once when scrolled into view
   * ------------------------------------------------------------------ */
  const statNums = document.querySelectorAll('.stat-num');
  if (statNums.length) {
    const runCount = (el) => {
      const target = parseInt(el.dataset.target, 10) || 0;
      if (reduceMotion.matches) {
        el.textContent = String(target);
        return;
      }
      const duration = 1200;
      const start = performance.now();
      const tick = (now) => {
        const p = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - p, 3); // ease-out cubic
        el.textContent = String(Math.round(target * eased));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };

    if ('IntersectionObserver' in window) {
      const statObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          runCount(entry.target);
          statObserver.unobserve(entry.target);
        });
      }, { threshold: 0.6 });
      statNums.forEach((el) => statObserver.observe(el));
    } else {
      statNums.forEach(runCount);
    }
  }

  /* ------------------------------------------------------------------ *
   * Scroll-reveal: fade + rise elements in once as they enter view
   * ------------------------------------------------------------------ */
  const revealEls = document.querySelectorAll('.reveal');
  if (revealEls.length) {
    if (reduceMotion.matches || !('IntersectionObserver' in window)) {
      revealEls.forEach((el) => el.classList.add('is-visible'));
    } else {
      const revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          revealObserver.unobserve(entry.target);
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
      revealEls.forEach((el) => revealObserver.observe(el));
    }
  }

  /* ------------------------------------------------------------------ *
   * Skill proficiency bars: animate fill once when scrolled into view
   * ------------------------------------------------------------------ */
  const skillBars = document.querySelectorAll('.skill-bar');
  if (skillBars.length) {
    const fillSkillBar = (bar) => {
      const pct = parseInt(bar.dataset.percent, 10) || 0;
      const fill = bar.querySelector('.skill-bar-fill');
      const value = bar.querySelector('.skill-bar-value');
      requestAnimationFrame(() => {
        if (fill) fill.style.width = `${pct}%`;
        if (value) value.textContent = `${pct}%`;
      });
    };
    if ('IntersectionObserver' in window) {
      const skillObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          fillSkillBar(entry.target);
          skillObserver.unobserve(entry.target);
        });
      }, { threshold: 0.4 });
      skillBars.forEach((bar) => skillObserver.observe(bar));
    } else {
      skillBars.forEach(fillSkillBar);
    }
  }

  /* ------------------------------------------------------------------ *
   * Hero cursor spotlight: soft glow that follows the pointer (desktop only)
   * ------------------------------------------------------------------ */
  const heroSection = document.getElementById('hero');
  const heroSpotlight = document.getElementById('hero-spotlight');
  if (heroSection && heroSpotlight && window.matchMedia('(pointer: fine)').matches && !reduceMotion.matches) {
    let spotlightRaf = 0;
    const moveSpotlight = (e) => {
      const rect = heroSection.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      heroSpotlight.style.setProperty('--x', `${x}%`);
      heroSpotlight.style.setProperty('--y', `${y}%`);
    };
    heroSection.addEventListener('pointerenter', () => heroSpotlight.classList.add('is-active'));
    heroSection.addEventListener('pointermove', (e) => {
      cancelAnimationFrame(spotlightRaf);
      spotlightRaf = requestAnimationFrame(() => moveSpotlight(e));
    });
    heroSection.addEventListener('pointerleave', () => heroSpotlight.classList.remove('is-active'));
  }

  /* ------------------------------------------------------------------ *
   * 3D tilt cards: [data-tilt] elements lean toward the pointer (mouse only)
   * ------------------------------------------------------------------ */
  const tiltCards = document.querySelectorAll('[data-tilt]');
  if (tiltCards.length && window.matchMedia('(hover: hover) and (pointer: fine)').matches && !reduceMotion.matches) {
    const MAX_TILT_DEG = 6;
    const hovered = new Map(); // cards under the pointer -> their re-measure function

    tiltCards.forEach((card) => {
      let rect = null;
      let tiltRaf = 0;
      const measure = () => { rect = card.getBoundingClientRect(); };

      const reset = () => {
        cancelAnimationFrame(tiltRaf);
        rect = null;
        hovered.delete(card);
        card.classList.remove('is-tilting');
        card.style.setProperty('--trx', '0deg');
        card.style.setProperty('--try', '0deg');
      };

      card.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || motion.paused) return;
        measure();
        hovered.set(card, measure);
        card.classList.add('is-tilting');
      });

      card.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || !rect) return;
        const { clientX, clientY } = e;
        cancelAnimationFrame(tiltRaf);
        tiltRaf = requestAnimationFrame(() => {
          if (!rect) return;
          const x = (clientX - rect.left) / rect.width;
          const y = (clientY - rect.top) / rect.height;
          card.style.setProperty('--try', `${((x - 0.5) * 2 * MAX_TILT_DEG).toFixed(2)}deg`);
          card.style.setProperty('--trx', `${((0.5 - y) * 2 * MAX_TILT_DEG).toFixed(2)}deg`);
          card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
          card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
        });
      });

      card.addEventListener('pointerleave', reset);

      // The reveal stagger is an inline transition-delay. Once the reveal has finished,
      // drop it so the card doesn't lag behind the pointer or hang before settling back.
      card.addEventListener('transitionend', (e) => {
        if (e.target === card && !e.pseudoElement && e.propertyName === 'opacity') card.style.transitionDelay = '';
      });
    });

    // Scrolling while hovering moves the card under a stationary pointer
    window.addEventListener('scroll', () => {
      hovered.forEach((measure) => measure());
    }, { passive: true });
  }

  /* ------------------------------------------------------------------ *
   * Extruded headline: the depth direction points away from the cursor,
   * as if the pointer were the light source (desktop, motion allowed)
   * ------------------------------------------------------------------ */
  const title3d = document.querySelector('.title-3d');
  if (title3d && heroSection && window.matchMedia('(pointer: fine)').matches && !reduceMotion.matches) {
    const REST_X = 0.55;
    const REST_Y = 1;
    let targetX = REST_X;
    let targetY = REST_Y;
    let curX = REST_X;
    let curY = REST_Y;
    let titleRaf = 0;

    const stepTitle = () => {
      curX += (targetX - curX) * 0.14;
      curY += (targetY - curY) * 0.14;
      title3d.style.setProperty('--dx', curX.toFixed(3));
      title3d.style.setProperty('--dy', curY.toFixed(3));
      titleRaf = Math.abs(targetX - curX) + Math.abs(targetY - curY) > 0.003 ? requestAnimationFrame(stepTitle) : 0;
    };
    const kick = () => { if (!titleRaf) titleRaf = requestAnimationFrame(stepTitle); };

    heroSection.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || motion.paused) return;
      const r = title3d.getBoundingClientRect();
      const nx = (e.clientX - (r.left + r.width / 2)) / (window.innerWidth * 0.5);
      const ny = (e.clientY - (r.top + r.height / 2)) / (window.innerHeight * 0.5);
      targetX = Math.max(-1, Math.min(1, -nx * 1.2));
      targetY = Math.max(-1, Math.min(1, -ny * 1.2 + 0.3));
      kick();
    });
    heroSection.addEventListener('pointerleave', () => {
      targetX = REST_X;
      targetY = REST_Y;
      kick();
    });
  }

  /* ------------------------------------------------------------------ *
   * Shared full-view media lightbox (Row 1 videos & Row 2 photos)
   * ------------------------------------------------------------------ */
  function initMediaLightbox({
    trackId,
    cardSelector,
    indexAttr,
    lightboxId,
    mediaId,
    titleId,
    subtitleId,
    counterId,
    closeId,
    prevId,
    nextId,
    isVideo,
  }) {
    const track = document.getElementById(trackId);
    const lightbox = document.getElementById(lightboxId);
    if (!track || !lightbox) return;

    const mediaEl = document.getElementById(mediaId);
    const titleEl = document.getElementById(titleId);
    const subtitleEl = document.getElementById(subtitleId);
    const counterEl = document.getElementById(counterId);
    const closeBtn = document.getElementById(closeId);
    const prevBtn = document.getElementById(prevId);
    const nextBtn = document.getElementById(nextId);

    const items = Array.from(track.querySelectorAll(`${cardSelector}[${indexAttr}]:not([aria-hidden="true"])`))
      .sort((a, b) => Number(a.getAttribute(indexAttr)) - Number(b.getAttribute(indexAttr)))
      .map((card) => {
        const title = card.querySelector('h4')?.textContent?.trim() || '';
        const subtitle = card.querySelector('p')?.textContent?.trim() || '';
        if (isVideo) {
          const v = card.querySelector('video');
          const s = v?.querySelector('source');
          return {
            src: s?.getAttribute('src') || v?.getAttribute('src') || '',
            poster: v?.getAttribute('poster') || '',
            alt: title,
            title,
            subtitle,
          };
        }
        const img = card.querySelector('img');
        return {
          src: img?.getAttribute('src') || '',
          poster: '',
          alt: img?.getAttribute('alt') || title,
          title,
          subtitle,
        };
      });

    let activeIndex = 0;
    let lastFocusedEl = null;

    function renderSlide(idx) {
      if (!items.length) return;
      activeIndex = ((idx % items.length) + items.length) % items.length;
      const item = items[activeIndex];
      if (mediaEl) {
        if (isVideo) {
          mediaEl.pause();
          if (item.poster) mediaEl.poster = item.poster;
          else mediaEl.removeAttribute('poster');
          mediaEl.src = item.src;
          mediaEl.muted = false;
          mediaEl.play().catch(() => {});
        } else {
          mediaEl.src = item.src;
          mediaEl.alt = item.alt;
        }
      }
      if (titleEl) titleEl.textContent = item.title;
      if (subtitleEl) subtitleEl.textContent = item.subtitle;
      if (counterEl) counterEl.textContent = `${activeIndex + 1} / ${items.length}`;
    }

    function openLightbox(idx) {
      lastFocusedEl = document.activeElement;
      if (isVideo) videos.forEach((v) => v.pause());
      renderSlide(idx);
      lightbox.dataset.open = 'true';
      lightbox.setAttribute('aria-hidden', 'false');
      document.documentElement.style.overflow = 'hidden';
      closeBtn?.focus();
    }

    function closeLightbox() {
      if (lightbox.dataset.open !== 'true') return;
      lightbox.dataset.open = 'false';
      lightbox.setAttribute('aria-hidden', 'true');
      document.documentElement.style.overflow = '';
      if (isVideo && mediaEl) {
        mediaEl.pause();
        mediaEl.removeAttribute('src');
        mediaEl.load();
        videos.forEach(syncVideo);
      }
      if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
        lastFocusedEl.focus();
      }
    }

    track.addEventListener('click', (e) => {
      const card = e.target.closest(`${cardSelector}[${indexAttr}]`);
      if (!card) return;
      openLightbox(Number(card.getAttribute(indexAttr)) || 0);
    });

    closeBtn?.addEventListener('click', closeLightbox);
    prevBtn?.addEventListener('click', () => renderSlide(activeIndex - 1));
    nextBtn?.addEventListener('click', () => renderSlide(activeIndex + 1));

    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox || (!e.target.closest(`#${mediaId}`) && !e.target.closest('button'))) {
        closeLightbox();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (lightbox.dataset.open !== 'true') return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') renderSlide(activeIndex - 1);
      else if (e.key === 'ArrowRight') renderSlide(activeIndex + 1);
    });
  }

  initMediaLightbox({
    trackId: 'photo-track',
    cardSelector: '.photo-card',
    indexAttr: 'data-photo-index',
    lightboxId: 'photo-lightbox',
    mediaId: 'lightbox-img',
    titleId: 'lightbox-title',
    subtitleId: 'lightbox-subtitle',
    counterId: 'lightbox-counter',
    closeId: 'lightbox-close',
    prevId: 'lightbox-prev',
    nextId: 'lightbox-next',
    isVideo: false,
  });

  initMediaLightbox({
    trackId: 'video-track',
    cardSelector: '.video-card',
    indexAttr: 'data-video-index',
    lightboxId: 'video-lightbox',
    mediaId: 'video-lightbox-player',
    titleId: 'video-lightbox-title',
    subtitleId: 'video-lightbox-subtitle',
    counterId: 'video-lightbox-counter',
    closeId: 'video-lightbox-close',
    prevId: 'video-lightbox-prev',
    nextId: 'video-lightbox-next',
    isVideo: true,
  });

  /* ------------------------------------------------------------------ *
   * Copy email to clipboard, with brief inline confirmation
   * ------------------------------------------------------------------ */
  const copyEmailBtn = document.getElementById('copy-email-btn');
  if (copyEmailBtn) {
    const feedback = document.getElementById('copy-email-feedback');
    let feedbackTimer = 0;

    const showFeedback = () => {
      if (!feedback) return;
      feedback.style.opacity = '1';
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { feedback.style.opacity = '0'; }, 1600);
    };

    copyEmailBtn.addEventListener('click', async () => {
      const email = copyEmailBtn.dataset.email || '';
      try {
        await navigator.clipboard.writeText(email);
      } catch {
        // Clipboard API unavailable or blocked: fall back to a hidden textarea + execCommand
        const temp = document.createElement('textarea');
        temp.value = email;
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        try { document.execCommand('copy'); } catch { /* no-op: nothing more we can do */ }
        document.body.removeChild(temp);
      }
      showFeedback();
    });
  }
})();
