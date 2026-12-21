(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const start = () => api.initSite({ window, document, navigator });
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function formatLvivTime(date) {
    const d = date instanceof Date ? date : new Date();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Kyiv',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const hour = (parts.find((p) => p.type === 'hour') || { value: '00' }).value;
    const minute = (parts.find((p) => p.type === 'minute') || { value: '00' }).value;
    return `${hour}:${minute}`;
  }

  function formatLvivZone(date) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Kyiv',
        timeZoneName: 'short',
      }).formatToParts(date instanceof Date ? date : new Date());
      const tz = parts.find((p) => p.type === 'timeZoneName');
      return tz && tz.value ? tz.value : 'EET';
    } catch (_err) {
      return 'EET';
    }
  }

  async function copyEmailText(email, doc, nav) {
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(email);
        return true;
      } catch (_err) {
        // Fall through to legacy textarea fallback
      }
    }

    if (doc && typeof doc.createElement === 'function' && typeof doc.execCommand === 'function') {
      const textarea = doc.createElement('textarea');
      textarea.value = email;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      if (doc.body && typeof doc.body.appendChild === 'function') {
        doc.body.appendChild(textarea);
      }
      if (typeof textarea.focus === 'function') textarea.focus();
      if (typeof textarea.select === 'function') textarea.select();
      let copied = false;
      try {
        copied = Boolean(doc.execCommand('copy'));
      } catch (_err) {
        copied = false;
      }
      if (typeof textarea.remove === 'function') {
        textarea.remove();
      }
      return copied;
    }

    return false;
  }

  function initSite(env) {
    const win = env && env.window ? env.window : null;
    const doc = env && env.document ? env.document : null;
    const nav = env && env.navigator ? env.navigator : null;

    if (!win || !doc || !doc.body) {
      return { setLeashed: () => {}, setBoringMode: () => {}, cleanup: () => {} };
    }

    const body = doc.body;
    const leashBtn = doc.getElementById('leash-toggle');
    const cvBtn = doc.getElementById('cv-toggle');
    const cvPrintBtn = doc.getElementById('cv-print-btn');
    const cvExitBtn = doc.getElementById('cv-exit-btn');
    const toastEl = doc.getElementById('leash-toast');
    const clockEl = doc.getElementById('lviv-clock');
    const coordsEl = doc.getElementById('cursor-coords');

    const copyButtons = Array.from(doc.querySelectorAll('[data-copy-email]') || []);
    const leashTriggers = Array.from(doc.querySelectorAll('[data-trigger-leash]') || []);
    const cvTriggers = Array.from(doc.querySelectorAll('[data-trigger-cv]') || []);
    const stamps = Array.from(doc.querySelectorAll('[data-stamp]') || []);

    const reducedMotion = Boolean(
      typeof win.matchMedia === 'function' &&
      win.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    const finePointer = Boolean(
      typeof win.matchMedia === 'function' &&
      win.matchMedia('(pointer: fine)').matches
    );

    const cleanups = [];
    let toastTimer = null;
    let clockTimer = null;
    let rafId = null;

    function addListener(target, event, handler) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(event, handler);
      cleanups.push(() => {
        if (typeof target.removeEventListener === 'function') {
          target.removeEventListener(event, handler);
        }
      });
    }

    function hideToast() {
      if (toastTimer !== null && typeof win.clearTimeout === 'function') {
        win.clearTimeout(toastTimer);
        toastTimer = null;
      }
      if (toastEl) {
        toastEl.classList.remove('is-visible');
        toastEl.textContent = '';
      }
    }

    function showToast(message) {
      if (!toastEl || body.classList.contains('boring-mode')) return;
      hideToast();
      toastEl.textContent = message;
      toastEl.classList.add('is-visible');
      if (typeof win.setTimeout === 'function') {
        toastTimer = win.setTimeout(() => {
          toastEl.classList.remove('is-visible');
          toastTimer = null;
        }, 3600);
      }
    }

    function setLeashed(next, options) {
      const opts = options || {};
      const active = Boolean(next);
      body.classList.toggle('leashed', active);

      const label = active ? '[UNLEASH]' : '[LEASH]';
      if (leashBtn) {
        leashBtn.setAttribute('aria-pressed', String(active));
        leashBtn.textContent = label;
      }
      for (const trigger of leashTriggers) {
        trigger.textContent = label;
      }

      if (!opts.silent) {
        const count = (doc.querySelectorAll('[data-leashable]') || []).length;
        const msg = active
          ? `leash: aligned ${count} stray elements`
          : `leash: released ${count} elements back into the wild`;
        showToast(msg);
      }
    }

    function syncCvUrl(active) {
      if (!win.history || typeof win.history.replaceState !== 'function' || !win.location) return;
      try {
        const params = new URLSearchParams(win.location.search || '');
        if (active) {
          params.set('mode', 'cv');
        } else {
          params.delete('mode');
        }
        const qs = params.toString();
        const nextUrl = `${win.location.pathname || '/'}${qs ? `?${qs}` : ''}${win.location.hash || ''}`;
        win.history.replaceState(null, '', nextUrl);
      } catch (_err) {
        // Ignore SecurityError on file:// origins
      }
    }

    function setBoringMode(next, options) {
      const opts = options || {};
      const active = Boolean(next);
      body.classList.toggle('boring-mode', active);

      if (cvBtn) {
        cvBtn.setAttribute('aria-pressed', String(active));
      }

      if (active) {
        hideToast();
      }

      if (!opts.skipUrl) {
        syncCvUrl(active);
      }
    }

    // Wire [LEASH] toggle + colophon mirror
    const onLeashClick = () => setLeashed(!body.classList.contains('leashed'));
    addListener(leashBtn, 'click', onLeashClick);
    for (const trigger of leashTriggers) {
      addListener(trigger, 'click', onLeashClick);
    }

    // Wire Boring CV Mode toggles + print/exit banner buttons
    const onCvClick = () => setBoringMode(!body.classList.contains('boring-mode'));
    addListener(cvBtn, 'click', onCvClick);
    for (const trigger of cvTriggers) {
      addListener(trigger, 'click', onCvClick);
    }
    addListener(cvExitBtn, 'click', () => setBoringMode(false));
    addListener(cvPrintBtn, 'click', () => {
      if (typeof win.print === 'function') win.print();
    });

    // Honor ?mode=cv on initial load
    try {
      const params = new URLSearchParams((win.location && win.location.search) || '');
      if (params.get('mode') === 'cv') {
        setBoringMode(true, { skipUrl: true });
      }
    } catch (_err) {
      // Ignore malformed search string
    }

    // Wire Copy Email triggers
    for (const btn of copyButtons) {
      const originalText = btn.textContent || 'Copy Email';
      let resetTimer = null;
      addListener(btn, 'click', async () => {
        const email = (btn.dataset && btn.dataset.email) || 'kogut.andriy@gmail.com';
        const ok = await copyEmailText(email, doc, nav);
        if (ok) {
          btn.textContent = 'COPIED \u2713';
          if (resetTimer !== null && typeof win.clearTimeout === 'function') {
            win.clearTimeout(resetTimer);
          }
          if (typeof win.setTimeout === 'function') {
            resetTimer = win.setTimeout(() => {
              btn.textContent = originalText;
              resetTimer = null;
            }, 2000);
          }
        }
      });
      cleanups.push(() => {
        if (resetTimer !== null && typeof win.clearTimeout === 'function') {
          win.clearTimeout(resetTimer);
        }
      });
    }

    // Live Lviv clock (Europe/Kyiv)
    function updateClock() {
      if (!clockEl) return;
      const now = new Date();
      clockEl.textContent = `${formatLvivTime(now)} ${formatLvivZone(now)}`;
    }
    if (clockEl) {
      updateClock();
      if (typeof win.setInterval === 'function') {
        clockTimer = win.setInterval(updateClock, 15000);
      }
    }

    // Desktop-only rAF-throttled XY cursor readout
    if (coordsEl && finePointer && !reducedMotion) {
      let lastX = 0;
      let lastY = 0;
      const onPointerMove = (ev) => {
        lastX = Math.round(ev.clientX || 0);
        lastY = Math.round(ev.clientY || 0);
        if (rafId !== null) return;
        rafId = win.requestAnimationFrame(() => {
          coordsEl.textContent = `XY: ${String(lastX).padStart(4, '0')}, ${String(lastY).padStart(4, '0')}`;
          rafId = null;
        });
      };
      addListener(win, 'pointermove', onPointerMove);
    }

    // Playful click nudge on decorative hero stamps
    if (!reducedMotion) {
      const angles = ['-7deg', '5deg', '-2deg', '9deg'];
      for (const stamp of stamps) {
        let step = 0;
        addListener(stamp, 'click', () => {
          if (body.classList.contains('leashed') || body.classList.contains('boring-mode')) return;
          step = (step + 1) % angles.length;
          stamp.style.transform = `rotate(${angles[step]}) scale(1.04)`;
        });
      }
    }

    function cleanup() {
      hideToast();
      if (clockTimer !== null && typeof win.clearInterval === 'function') {
        win.clearInterval(clockTimer);
        clockTimer = null;
      }
      if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
        rafId = null;
      }
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    }

    return { setLeashed, setBoringMode, cleanup };
  }

  return { formatLvivTime, copyEmailText, initSite };
});
