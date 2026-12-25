// The one script both apps run (interface design, sections 5.7 and 10).
//
// It does what a style sheet cannot and what must not wait for Rust:
//
// - the list's animation, which watches the page and plays the difference
//   from the positions it last saw;
// - everything that follows a finger or a pointer (a swiped card, a
//   dragged sheet, the scrollbar's thumb, the slider), from first touch to
//   release, telling Rust only how it ended;
// - motion that depends on where things are (a panel out of its button,
//   the circle a new theme spreads in, a toast opening);
// - tooltips, and focus going into a panel or sheet and back out of it;
// - the app's own menu on a right click, arrow keys through a group, the
//   one highlight of a list, and more rows as a list nears its end;
// - on the desktop: controls shown by the pointer's nearness, the page
//   emptied as a thought is done, the window moved by its top row, and
//   focus while writing;
// - the file preview's keys, gestures and movement, a sound's card, a
//   PDF's pages drawn by the bundled PDF.js, files dragged over the window
//   and a picture pasted into the page.
//
// Rust renders elements with `data-dui-*` attributes; the script finds
// them as they appear. Nothing here keeps the app's state.
(function () {
  'use strict';
  if (window.DirtUi) return;

  const root = document.documentElement;
  const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  // Read when an animation starts, so that changing the setting takes
  // effect at once (section 5.6).
  const reduced = () => root.dataset.motion === 'reduced' || motionQuery.matches;
  // Asked of the web view itself: no engine is named.
  const knowsLinear = !!(window.CSS && CSS.supports && CSS.supports('transition-timing-function', 'linear(0, 1)'));

  let tokens = null;
  let platform = 'desktop';
  const touchUi = () => platform === 'android';

  function spring(name) {
    if (reduced()) return { easing: 'ease', ms: tokens.reducedMs };
    const one = tokens.springs[name];
    return { easing: knowsLinear ? one.linear : one.fallback, ms: one.ms };
  }

  // Runs `then` when an animation has finished. A page that is not being
  // drawn (the window hidden, the phone's screen off) finishes nothing
  // until it is drawn again, so a timer stands behind the animation.
  function after(animation, ms, then) {
    let done = false;
    const once = () => { if (!done) { done = true; then(); } };
    animation.finished.catch(() => {}).then(once);
    setTimeout(once, ms + 400);
  }

  // Every Web Animation the script starts, starts here. Chromium (WebView2,
  // Android's WebView) keeps, for an element it has animated, the style the
  // element had without its animation, and starts the element's next
  // animation from that kept style when nothing else about the element is
  // to be worked out again. Once the page has collected the element's
  // last animations, what it kept can be from long before: a style its
  // parent has since changed. Settings' sections, rising as it opened
  // again, took the style they had while it was closed, inert and taking
  // no pointer, and no button in Settings did anything but the close,
  // which does not rise (6.9). Touching the element's own style first
  // has the next style pass work out its whole style again, from its
  // parent as it is now, with the animation on it. The touch leaves the
  // element's style as it was. An element without a style attribute is
  // given one and has it taken away again: touched through `style`
  // instead, it kept an empty one, which Chromium writes back later.
  function startAnimation(element, frames, options) {
    if (element.hasAttribute('style')) {
      element.style.setProperty('--dui-restyle', '1');
      element.style.removeProperty('--dui-restyle');
    } else {
      element.setAttribute('style', '--dui-restyle: 1');
      element.removeAttribute('style');
    }
    return element.animate(frames, options);
  }

  // Reduced motion keeps the fade and drops the movement.
  function animate(element, frames, options) {
    if (!element) return { finished: Promise.resolve(), cancel() {} };
    if (reduced()) {
      const fades = frames.map(frame => ({ opacity: frame.opacity === undefined ? 1 : frame.opacity }));
      const fill = options.fill === 'forwards' || options.fill === 'both' ? 'forwards' : 'none';
      return startAnimation(element, fades, { duration: Math.min(options.duration || 0, 120), fill });
    }
    return startAnimation(element, frames, options);
  }

  // ---- Telling Rust ---------------------------------------------------
  // One channel, opened by the root component in the same eval that
  // installs this script, so nothing is told before it. A message is how
  // something ended, never how it is going.
  let post = null;
  const stats = { moves: 0, told: 0 };
  function showStats() {
    $$('[data-dui-stat]').forEach(element => { element.textContent = String(stats[element.dataset.duiStat]); });
  }
  function tell(element, kind, more) {
    const id = element && element.dataset ? element.dataset.duiId : null;
    if (!id) return;
    const message = Object.assign({ id, kind }, more || {});
    stats.told += 1;
    showStats();
    if (post) post(message);
  }
  function connect(send) {
    post = send;
  }

  // ---- Where the last press was ---------------------------------------
  let lastPress = [innerWidth / 2, 80];
  document.addEventListener('pointerdown', event => { lastPress = [event.clientX, event.clientY]; }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ' && !event.key.startsWith('Arrow')) return;
    const at = document.activeElement;
    if (!at || at === document.body) return;
    const box = at.getBoundingClientRect();
    lastPress = [box.left + box.width / 2, box.top + box.height / 2];
  }, true);

  // ---- Theme, accent, text size (sections 4.1, 4.1.1, 5.5) --------------
  let looks = null;
  function setLooks(to) {
    if (to.theme === 'system') delete root.dataset.theme; else root.dataset.theme = to.theme;
    if (to.accent === 'clay') delete root.dataset.accent; else root.dataset.accent = to.accent;
    root.style.setProperty('--note-size', to.size + 'px');
    if (to.reduced) root.dataset.motion = 'reduced'; else delete root.dataset.motion;
    root.classList.toggle('desktop', to.platform === 'desktop');
    root.classList.toggle('android', to.platform === 'android');
    platform = to.platform;
    tellBars();
  }
  // Android draws the bars above and below the page itself. The activity
  // offers `DirtAndroid.bars` to be told whether the page is dark now and
  // the colour of its background, so that the bars match it.
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  // An element with `data-dui-bars` that covers the page (an old screen
  // with colours of its own) gives the bars its background while it is
  // there.
  const hex = colour => {
    const parts = (colour.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    if (parts.length < 3) return null;
    return '#' + parts.map(part => Math.round(part).toString(16).padStart(2, '0')).join('');
  };
  function tellBars() {
    if (!window.DirtAndroid || !DirtAndroid.bars) return;
    let dark = root.dataset.theme === 'dark' || (root.dataset.theme !== 'light' && darkQuery.matches);
    let background = getComputedStyle(root).getPropertyValue('--bg').trim();
    const cover = $$('[data-dui-bars]').filter(element => element.isConnected).pop();
    const own = cover ? hex(getComputedStyle(cover).backgroundColor) : null;
    if (own) {
      background = own;
      const [r, g, b] = own.slice(1).match(/../g).map(part => parseInt(part, 16));
      dark = 0.299 * r + 0.587 * g + 0.114 * b < 128;
    }
    try { DirtAndroid.bars(dark, background); } catch (error) { /* the activity went away */ }
  }
  darkQuery.addEventListener('change', tellBars);
  function crossFade(change) {
    root.classList.add('dui-theme-fade');
    change();
    setTimeout(() => root.classList.remove('dui-theme-fade'), 360);
  }
  // The new look spreads in a circle from the point pressed. Where the web
  // view cannot, and with reduced motion, every colour cross-fades.
  function reveal(change) {
    if (!document.startViewTransition || reduced()) return crossFade(change);
    const [x, y] = lastPress;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const glide = spring('glide');
    let transition;
    try { transition = document.startViewTransition(change); } catch (error) { return crossFade(change); }
    transition.ready.then(() => startAnimation(root,
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 620, easing: glide.easing, pseudoElement: '::view-transition-new(root)' },
    )).catch(() => {});
  }
  function apply(to) {
    const now = to.theme + '/' + to.accent;
    const change = () => setLooks(to);
    if (looks === null || looks === now) change(); else reveal(change);
    looks = now;
  }

  // ---- Tooltips, and long presses on Android (section 4.5) --------------
  const tip = document.createElement('div');
  tip.className = 'dui-tip';
  tip.setAttribute('aria-hidden', 'true');
  let tipFor = null, tipTimer = 0, tipSeenAt = 0, swallowClick = false;
  function showTip(element) {
    if (!element.isConnected) return;
    if (!tip.isConnected) document.body.append(tip);
    tip.textContent = element.dataset.tip;
    const keys = element.dataset.kbd;
    if (keys && !touchUi()) {
      const chips = document.createElement('span');
      chips.className = 'dui-tip-keys';
      keys.split(' ').forEach(key => {
        const chip = document.createElement('kbd');
        chip.textContent = key;
        chips.append(chip);
      });
      tip.append(chips);
    }
    const box = element.getBoundingClientRect(), mine = tip.getBoundingClientRect();
    let top = box.top - mine.height - 8;
    if (top < 8) top = box.bottom + 8;
    const left = Math.max(8, Math.min(innerWidth - mine.width - 8, box.left + box.width / 2 - mine.width / 2));
    tip.style.top = top + 'px';
    tip.style.left = left + 'px';
    tip.classList.add('on');
    tipSeenAt = Date.now();
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (tip.classList.contains('on')) tipSeenAt = Date.now();
    tip.classList.remove('on');
    tipFor = null;
  }
  function tipSoon(element) {
    if (element === tipFor) return;
    hideTip();
    if (!element || !element.dataset.tip) return;
    tipFor = element;
    // At once if another closed a moment ago, to sweep along a toolbar.
    const warm = Date.now() - tipSeenAt < 500;
    tipTimer = setTimeout(() => showTip(element), warm ? 0 : 480);
  }
  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    tipSoon(event.target.closest ? event.target.closest('[data-tip]') : null);
  });
  document.addEventListener('focusin', event => {
    const element = event.target.closest ? event.target.closest('[data-tip]') : null;
    if (element && element.matches(':focus-visible')) tipSoon(element);
  });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('scroll', hideTip, true);
  // A long press shows what a hover would, and is not a tap. A web view
  // says when a press has become a long one by asking for its menu, and
  // then takes the pointer away; the timer is for one that does not ask.
  let byTouch = false, pressed = false;
  function longPress(element) {
    if (pressed) return;
    pressed = true;
    clearTimeout(tipTimer);
    tipFor = element;
    showTip(element);
    swallowClick = true;
    // It stays long enough to be read, whenever the finger lifts.
    tipTimer = setTimeout(hideTip, 1500);
  }
  document.addEventListener('pointerdown', event => {
    hideTip();
    byTouch = event.pointerType === 'touch';
    pressed = false;
    if (!byTouch) return;
    const element = event.target.closest ? event.target.closest('[data-tip]') : null;
    if (!element) return;
    tipFor = element;
    tipTimer = setTimeout(() => longPress(element), 500);
  }, true);
  const endPress = () => {
    if (!pressed) clearTimeout(tipTimer);
    setTimeout(() => { swallowClick = false; }, 80);
  };
  document.addEventListener('pointerup', endPress, true);
  document.addEventListener('pointercancel', endPress, true);
  document.addEventListener('click', event => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener('contextmenu', event => {
    const element = event.target.closest ? event.target.closest('[data-tip]') : null;
    if (!element || !(byTouch || touchUi())) return;
    event.preventDefault();
    if (byTouch) longPress(element);
  });

  // ---- The list's animation (section 5.5, "The list narrows or reorders")
  // A list is an element with `data-dui-list`; its rows have `data-key`.
  // The script remembers where each row was laid out. When the page under
  // a list changes, rows that stayed slide from where they were to where
  // they are (snap), new ones settle in, and ones that left are drawn
  // leaving. Rust only changes the page.
  const lists = new Map();
  function rowsOf(list) {
    return $$('[data-key]', list).filter(row => row.closest('[data-dui-list]') === list && !row.closest('.dui-ghost'));
  }
  // Where a row is laid out inside its list. Read from the layout, not
  // from the screen, so a row in mid-flight reads as where it will land.
  function placeOf(row, list) {
    let x = 0, y = 0, at = row;
    while (at && at !== list) {
      x += at.offsetLeft;
      y += at.offsetTop;
      at = at.offsetParent;
      if (at && !list.contains(at)) break;
    }
    return { x, y, w: row.offsetWidth, h: row.offsetHeight, row };
  }
  const shown = element => element.getClientRects().length > 0;
  // The part of a list a person can see, top and bottom, in the list's own
  // measure, with a little to spare. A row that neither was there nor is
  // there now is not animated: a list may hold hundreds.
  function viewOf(list) {
    const box = list.getBoundingClientRect();
    const top = Math.max(list.scrollTop, list.scrollTop - box.top);
    const bottom = Math.min(list.scrollTop + list.clientHeight, list.scrollTop - box.top + innerHeight);
    return [top - 120, bottom + 120];
  }
  const within = (place, view) => place.y + place.h > view[0] && place.y < view[1];
  function remember(list) {
    const state = lists.get(list);
    if (!state || !shown(list)) return;
    const seen = new Map();
    rowsOf(list).forEach(row => seen.set(row.dataset.key, placeOf(row, list)));
    state.seen = seen;
    state.ready = true;
    placeSelection(list, true);
  }
  // The one highlight of a list (section 5.5, "Selecting a note"): an
  // element `.dui-sel-ind` among the list's children, which Rust renders
  // and the script moves. It slides from the row that was chosen to the
  // one that is, stretching to its height (snap); nothing fades. `quiet`
  // puts it there without the slide, for a list that only changed size.
  // With no row chosen before (the blank page), it fades in where it lands
  // (150 ms, as it fades out), rather than appearing at once (#322).
  function placeSelection(list, quiet) {
    const mark = [...list.children].find(child => child.classList.contains('dui-sel-ind'));
    if (!mark) return;
    const row = rowsOf(list).find(candidate => candidate.classList.contains('sel'));
    // Touching the class only when it changes: the list's observer hears
    // every write to it, even one that leaves it as it was.
    if (!row || !shown(row)) { if (mark.classList.contains('on')) mark.classList.remove('on'); return; }
    const place = placeOf(row, list);
    const fresh = !mark.classList.contains('on');
    const jump = quiet || fresh || reduced();
    // Only its place jumps: a fresh one still fades in.
    if (jump) mark.style.transition = fresh && !quiet ? 'opacity 150ms var(--e-std)' : 'none';
    Object.assign(mark.style, { top: place.y + 'px', left: place.x + 'px', width: place.w + 'px', height: place.h + 'px' });
    if (fresh) mark.classList.add('on');
    if (jump) {
      void mark.offsetHeight;
      mark.style.transition = '';
    }
  }
  // Where a row in flight is on screen, as an offset from its layout.
  function flightOf(row) {
    const run = row._duiMove;
    if (!run || run.playState !== 'running') return [0, 0];
    const matrix = new DOMMatrixReadOnly(getComputedStyle(row).transform);
    run.cancel();
    return [matrix.m41, matrix.m42];
  }
  function leave(list, was, how) {
    const row = was.row;
    if (how === 'none' || row.dataset.duiGone !== undefined) return false;
    const ghost = row.cloneNode(true);
    ghost.classList.add('dui-ghost');
    ghost.removeAttribute('data-key');
    ghost.removeAttribute('id');
    $$('[data-key],[id],[data-dui-id]', ghost).forEach(inner => {
      inner.removeAttribute('data-key'); inner.removeAttribute('id'); inner.removeAttribute('data-dui-id');
    });
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    Object.assign(ghost.style, { left: was.x + 'px', top: was.y + 'px', width: was.w + 'px', height: was.h + 'px' });
    list.append(ghost);
    const moving = !reduced();
    const tear = how === 'tear' && moving;
    let going, ms;
    if (tear) {
      // The row tears away to the left (170 ms, exit).
      ms = 170;
      going = startAnimation(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-28px) scale(.96)', opacity: 0 }],
        { duration: ms, easing: tokens.exit, fill: 'forwards' });
    } else if ((how === 'fold' || how === 'sink') && moving) {
      // An archived row folds shut where it was, while the rows below
      // rise into its place (snap); its grain sinks into the pile.
      if (how === 'sink') sink(list, was);
      const snap = spring('snap');
      ms = Math.min(snap.ms, 320);
      ghost.style.transformOrigin = '50% 0';
      ghost.style.overflow = 'hidden';
      going = startAnimation(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'scaleY(.2)', opacity: 0 }],
        { duration: ms, easing: tokens.exit, fill: 'forwards' });
    } else if (how === 'shrink' && moving) {
      // A token shrinks to nothing sideways while fading (200 ms, exit),
      // and the field closes up.
      ms = 200;
      ghost.style.transformOrigin = '0 50%';
      going = startAnimation(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'scaleX(0)', opacity: 0 }],
        { duration: ms, easing: tokens.exit, fill: 'forwards' });
    } else {
      ms = moving ? 120 : tokens.reducedMs;
      going = startAnimation(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: tokens.standard, fill: 'forwards' });
    }
    after(going, ms, () => ghost.remove());
    return tear;
  }
  function play(list) {
    const state = lists.get(list);
    if (!state) return;
    if (!shown(list)) { state.ready = false; return; }
    // Nobody sees a page that is not being drawn: take the places down and
    // play nothing.
    if (!state.ready || document.hidden) return remember(list);
    const seen = state.seen, next = new Map();
    const rows = rowsOf(list);
    rows.forEach(row => next.set(row.dataset.key, placeOf(row, list)));
    const quiet = reduced();
    const how = list.dataset.duiExit || 'tear';
    const view = viewOf(list);
    // What a leaving row disturbs follows it, a moment later.
    let torn = false;
    seen.forEach((was, key) => { if (!next.has(key) && within(was, view)) torn = leave(list, was, how) || torn; });
    const snap = spring('snap');
    const follow = torn ? 110 : 0;
    let fresh = 0;
    rows.forEach(row => {
      const now = next.get(row.dataset.key), was = seen.get(row.dataset.key);
      if (!was) {
        // A new thought's row waits for its grain (`settleRows`).
        if (row.dataset.duiSettle !== undefined) return;
        const first = !seen.size && list.dataset.duiEnterFirst === undefined;
        if (first || row.dataset.duiEnter === 'none' || !within(now, view)) return;
        if (quiet) { startAnimation(row, [{ opacity: 0 }, { opacity: 1 }], { duration: tokens.reducedMs }); return; }
        if (row.dataset.duiEnter === 'grow') {
          // A file's tile grows out of the point last pressed (the
          // paperclip) or where it was dropped, and bounces into place
          // (pop); several follow one another, 70 ms apart.
          const pop = spring('pop'), box = row.getBoundingClientRect();
          const dx = lastPress[0] - (box.left + box.width / 2), dy = lastPress[1] - (box.top + box.height / 2);
          startAnimation(row, [{ opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.3)` }, { opacity: 1, transform: 'none' }],
            { duration: pop.ms, easing: pop.easing, delay: Math.min(fresh++, 6) * 70, fill: 'backwards' });
          return;
        }
        if (row.dataset.duiEnter === 'pop-in') {
          // A file's square pops into the shelf's folded line where it
          // lands, from 30% (pop), opaque a third of the way in; several
          // follow one another, 70 ms apart (6.5, 7.14).
          popIn(row, Math.min(fresh++, 6) * 70);
          return;
        }
        if (row.dataset.duiEnter === 'pop') {
          // Undo: the row drops back into its place with a bounce.
          const pop = spring('pop');
          startAnimation(row, [{ opacity: 0, transform: 'scale(.9) translateY(-6px)' }, { opacity: 1, transform: 'none' }],
            { duration: pop.ms, easing: pop.easing });
          return;
        }
        // New rows settle in from above, one after another; past the
        // sixth the rest arrive together.
        startAnimation(row, [{ opacity: 0, transform: 'translateY(-8px) scale(.98)' }, { opacity: 1, transform: 'none' }],
          { duration: snap.ms, easing: snap.easing, delay: follow + Math.min(fresh++, 6) * 24, fill: 'backwards' });
        return;
      }
      let dx = was.x - now.x, dy = was.y - now.y;
      // Laid out where it was: a row in flight keeps flying.
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      const [fx, fy] = flightOf(row);
      if (quiet || !(within(was, view) || within(now, view))) return;
      dx += fx; dy += fy;
      row._duiMove = startAnimation(row, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: snap.ms, easing: snap.easing, delay: follow, fill: 'backwards' });
    });
    state.seen = next;
    placeSelection(list, false);
  }
  function popIn(element, delay) {
    if (reduced()) { startAnimation(element, [{ opacity: 0 }, { opacity: 1 }], { duration: tokens.reducedMs }); return; }
    const pop = spring('pop');
    startAnimation(element, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, offset: 0.3 }, { opacity: 1, transform: 'none' }],
      { duration: pop.ms, easing: pop.easing, delay, fill: 'backwards' });
  }
  // A window made narrower, a font arriving or a text size chosen moves
  // rows with no change to the page. Those are not played: the positions
  // are only taken down again.
  const resized = new Set();
  let resizeFrame = 0;
  const sizes = new ResizeObserver(entries => {
    entries.forEach(entry => {
      const list = entry.target.closest('[data-dui-list]');
      if (list) resized.add(list);
    });
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { resized.forEach(remember); resized.clear(); });
  });
  function watchList(list) {
    if (lists.has(list)) return;
    const state = { seen: new Map(), ready: false, known: new Set() };
    // The observer's callback runs after the page has changed and before
    // it is drawn, which is when the difference can be measured.
    state.observer = new MutationObserver(() => {
      play(list);
      settleRows(list);
      const rows = new Set(rowsOf(list));
      rows.forEach(row => { if (!state.known.has(row)) sizes.observe(row); });
      state.known.forEach(row => { if (!rows.has(row)) sizes.unobserve(row); });
      state.known = rows;
    });
    state.observer.observe(list, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-key', 'data-dui-settle'] });
    lists.set(list, state);
    sizes.observe(list);
    rowsOf(list).forEach(row => { state.known.add(row); sizes.observe(row); });
    remember(list);
    settleRows(list);
  }
  function forgetList(list) {
    const state = lists.get(list);
    if (!state) return;
    state.observer.disconnect();
    sizes.unobserve(list);
    state.known.forEach(row => sizes.unobserve(row));
    lists.delete(list);
  }

  // How long each frame took while something moved, for the gallery and
  // for anyone who doubts it.
  function frames(ms) {
    return new Promise(resolve => {
      const times = [];
      let last = 0, start = 0;
      const step = now => {
        if (!start) start = now; else times.push(now - last);
        last = now;
        if (now - start < ms) return requestAnimationFrame(step);
        const sorted = times.slice().sort((a, b) => a - b);
        const at = share => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] : 0;
        const median = at(0.5);
        const round = value => Math.round(value * 10) / 10;
        resolve({
          frames: times.length,
          ms: round(now - start),
          median: round(median),
          p95: round(at(0.95)),
          longest: round(sorted.length ? sorted[sorted.length - 1] : 0),
          // A frame that took more than half as long again as most did.
          late: times.filter(time => time > median * 1.5).length,
          hz: median ? Math.round(1000 / median) : 0,
        });
      };
      requestAnimationFrame(step);
    });
  }

  // ---- Swiping a card (sections 5.5 and 8.2) -----------------------------
  // The card is the element with `data-dui-swipe`. It follows the finger
  // exactly, here, with no word to Rust; let go past 96 px it flies off and
  // Rust is told once.
  const SWIPE_PAST = 96;
  let swipe = null, quietClick = false;
  document.addEventListener('pointerdown', event => {
    if (event.button) return;
    const card = event.target.closest ? event.target.closest('[data-dui-swipe]') : null;
    if (!card || card.dataset.duiGone !== undefined) return;
    swipe = { card, x: event.clientX, y: event.clientY, id: event.pointerId, mode: null, dx: 0 };
  }, true);
  window.addEventListener('pointermove', event => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
    if (!swipe.mode) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) && dx < 0) {
        swipe.mode = 'swipe';
        try { swipe.card.setPointerCapture(swipe.id); } catch (error) { /* the pointer has gone */ }
        root.classList.add('dui-noselect');
      } else if (Math.abs(dy) > 8 || Math.abs(dx) > 8) swipe.mode = 'none';
    }
    if (swipe.mode !== 'swipe') return;
    // A swipe is not a long press: the tooltip that was coming does not.
    if (tipFor) hideTip();
    stats.moves += 1;
    showStats();
    swipe.dx = Math.min(0, dx);
    swipe.card.style.transition = 'none';
    swipe.card.style.transform = `translateX(${swipe.dx}px)`;
    const holder = swipe.card.parentElement;
    if (holder) holder.classList.toggle('armed', swipe.dx < -SWIPE_PAST);
  }, { passive: true });
  function endSwipe(event) {
    if (!swipe || (event && event.pointerId !== swipe.id)) return;
    const done = swipe;
    swipe = null;
    root.classList.remove('dui-noselect');
    if (done.mode !== 'swipe') return;
    quietClick = true;
    setTimeout(() => { quietClick = false; }, 60);
    const card = done.card, holder = card.parentElement;
    if (done.dx < -SWIPE_PAST && !(event && event.type === 'pointercancel')) {
      card.dataset.duiGone = '';
      const ms = reduced() ? tokens.reducedMs : 180;
      const off = startAnimation(card, [{ transform: `translateX(${done.dx}px)` }, { transform: 'translateX(-110%)' }],
        { duration: ms, easing: tokens.exit, fill: 'forwards' });
      after(off, ms, () => {
        // Where it is drawn now, written on it: the copy of it that the
        // list draws leaving is made from what is written, and would
        // otherwise come back to where the finger let go.
        card.style.transform = 'translateX(-110%)';
        tell(card, 'swipe');
        // If Rust keeps the card after all, it comes back.
        setTimeout(() => {
          if (!card.isConnected) return;
          delete card.dataset.duiGone;
          off.cancel();
          card.style.transition = '';
          card.style.transform = '';
          if (holder) holder.classList.remove('armed');
        }, 700);
      });
    } else {
      // Let go before the mark: it springs back (pop), by the style sheet.
      card.style.transition = '';
      card.style.transform = '';
      if (holder) holder.classList.remove('armed');
    }
  }
  window.addEventListener('pointerup', endSwipe);
  window.addEventListener('pointercancel', endSwipe);
  document.addEventListener('click', event => {
    if (!quietClick) return;
    quietClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  // ---- Pulling a list down to sync (sections 5.5 and 8.2) ----------------
  // The element with `data-dui-pull` is the content of a list that
  // scrolls. Pulled down while the list is at its top, it follows the
  // finger with resistance; let go past 62 px it holds at 58 px while the
  // arrow spins, and Rust is told once. It holds for as long as the
  // element is marked `data-busy`, and then settles back (400 ms, enter).
  //
  // Touch events, not pointer events: the list scrolls natively, and a web
  // view takes a vertical drag for its own once it begins, cancelling the
  // pointer. A touch can still be held back from scrolling by its first
  // move, which is when a pull is told from a scroll.
  const PULL_PAST = 62, PULL_HOLD = 58;
  const pullOf = distance => 96 * (1 - Math.exp(-Math.max(0, distance) / 130));
  let pull = null;
  function scrollerOf(element) {
    return element.closest('[data-dui-scroll]') || element.parentElement;
  }
  function pullParts(area) {
    const arrow = area.querySelector(':scope > .dui-ptr');
    return { arrow, icon: arrow ? arrow.querySelector('.dui-i') : null };
  }
  function settlePull(area) {
    const { arrow, icon } = pullParts(area);
    const ms = reduced() ? tokens.reducedMs : 400;
    area.style.transition = `transform ${ms}ms ${tokens.enter}`;
    area.style.transform = '';
    if (arrow) {
      arrow.style.transition = `opacity ${ms}ms ${tokens.enter}`;
      arrow.style.opacity = '';
      arrow.classList.remove('armed', 'spin');
    }
    if (icon) icon.style.transform = '';
    setTimeout(() => { area.style.transition = ''; if (arrow) arrow.style.transition = ''; delete area.dataset.duiHeld; }, ms + 40);
  }
  function holdPull(area) {
    const { arrow, icon } = pullParts(area);
    area.dataset.duiHeld = '';
    area.style.transition = `transform ${spring('snap').ms}ms ${spring('snap').easing}`;
    area.style.transform = `translateY(${PULL_HOLD}px)`;
    if (arrow) { arrow.classList.add('spin'); arrow.style.opacity = '1'; }
    if (icon) icon.style.transform = '';
    tell(area, 'pull');
    // Long enough to be seen, and for Rust to say that sync has begun;
    // then for as long as it runs, up to a limit.
    const began = Date.now();
    const check = () => {
      if (!area.isConnected) return;
      const waited = Date.now() - began;
      if (waited < 600 || (area.dataset.busy !== undefined && waited < 15000)) { setTimeout(check, 120); return; }
      settlePull(area);
    };
    setTimeout(check, 120);
  }
  document.addEventListener('touchstart', event => {
    // A second finger, or a touch that began before the last one ended,
    // ends a pull in progress: it settles back, as one let go short of the
    // mark does, and is never left half pulled.
    if (pull) {
      const was = pull;
      pull = null;
      if (was.mode === 'pull') {
        root.classList.remove('dui-noselect');
        settlePull(was.area);
      }
    }
    if (event.touches.length !== 1 || !event.target.closest) return;
    const area = event.target.closest('[data-dui-pull]');
    if (!area || area.dataset.duiHeld !== undefined) return;
    const touch = event.touches[0];
    pull = { area, x: touch.clientX, y: touch.clientY, mode: null, d: 0 };
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', event => {
    if (!pull) return;
    const touch = event.touches[0];
    const dx = touch.clientX - pull.x, dy = touch.clientY - pull.y;
    if (!pull.mode) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      const top = scrollerOf(pull.area).scrollTop <= 0;
      pull.mode = dy > 0 && Math.abs(dy) > Math.abs(dx) && top ? 'pull' : 'none';
      if (pull.mode === 'pull') { hideTip(); root.classList.add('dui-noselect'); }
    }
    if (pull.mode !== 'pull') return;
    // The list does not scroll or stretch: the pull is the movement.
    if (event.cancelable) event.preventDefault();
    stats.moves += 1;
    showStats();
    pull.d = pullOf(dy);
    const { arrow, icon } = pullParts(pull.area);
    pull.area.style.transition = 'none';
    pull.area.style.transform = `translateY(${pull.d}px)`;
    if (arrow) {
      arrow.style.transition = 'none';
      arrow.style.opacity = String(Math.min(1, pull.d / 48));
      arrow.classList.toggle('armed', pull.d > PULL_PAST);
    }
    if (icon && !reduced()) icon.style.transform = `rotate(${pull.d * 3.5}deg)`;
  }, { passive: false, capture: true });
  function endPull(event) {
    if (!pull) return;
    const done = pull;
    pull = null;
    if (done.mode !== 'pull') return;
    root.classList.remove('dui-noselect');
    // A touch that was a pull is not also a tap on what it began on.
    quietClick = true;
    setTimeout(() => { quietClick = false; }, 60);
    if (done.d > PULL_PAST && event.type !== 'touchcancel') holdPull(done.area);
    else settlePull(done.area);
  }
  document.addEventListener('touchend', endPull, true);
  document.addEventListener('touchcancel', endPull, true);

  // ---- A page that grows out of what opened it (sections 5.5 and 10) -----
  // An element `[data-dui-grow]` is a page over the screen, in the page
  // always. When it gains the class `on` it grows out of the element whose
  // ID is in its `data-dui-from` (a card: 440 ms, enter, its text rising
  // 14 px behind it; the bar it was asked for from, `data-dui-from-kind`
  // "bar": the glide curve over 560 ms). When it loses `on` it shrinks
  // back into the element `data-dui-from` names then, wherever that is now
  // (340 ms, or 320 ms into the bar, standard). Where that element is not
  // on screen it fades. The movement is a clip-path from the element's
  // rectangle to the screen.
  //
  // Closing, the page becomes what it closes into (#322). Its words ride
  // with it onto a card's title when its first words are in sight (else
  // they fade, from 140 ms, 80 ms), and in the later part the whole page
  // fades (from 140 ms, 200 ms, standard; into the bar 180 ms), so that
  // what is under it, the card with its own words or the bar, shows
  // through, and when the clip lands that is all there is. Its text had
  // faded on its own in the first 200 ms, and the page's empty surface
  // then covered the card until it went, when the card's words came back
  // at once.
  //
  // The keyboard (#322): a page with `data-dui-grow-focus` gives its field
  // the keyboard once it has grown, unless the person has put it somewhere
  // meanwhile (a word tapped, a file opened). Closing, its field keeps the
  // keyboard until the page has gone; then the script blurs it and tells
  // Rust (`gone`), which makes the page inert. Rising or going, the
  // keyboard resizes the web view, which must not happen under the
  // movement.
  const grows = new Map();
  // How long the end of a close waits for the page to open again after a
  // press went through it: a round trip to Rust, with room for a slow one.
  const PRESSED_THROUGH_WAIT = 350;
  // When a closing page begins to fade into what it closes into: by then
  // the clip (standard) has gone four fifths of the way.
  const CROSSFADE_FROM = 140;
  // Words that do not ride onto the card's fade on their own, from then and
  // faster (linear): the card's words, coming through the page, pass a
  // third of their strength at about 170 ms, and by then the page's are at
  // that too and going, so that the slot always shows words at 0.38 or
  // more and another line never lies over the card's at strength.
  const WORDS_FADE = 80;
  // The right and bottom edges are measured from the page's own size as it
  // is at each frame (`100%`), not from the window's as it was when the
  // movement began: if the window changes size on the way (the keyboard
  // going), the page still ends on the element (#322). Closing, the element
  // is measured again at each frame too, since that can move it.
  function clipOf(element, round) {
    const box = element.getBoundingClientRect();
    const radius = round === undefined ? parseFloat(getComputedStyle(element).borderTopLeftRadius) || 16 : round;
    return `inset(${box.top}px calc(100% - ${box.right}px) calc(100% - ${box.bottom}px) ${box.left}px round ${radius}px)`;
  }
  function onScreen(element) {
    if (!element || !element.isConnected || !shown(element)) return false;
    const box = element.getBoundingClientRect();
    return box.bottom > 0 && box.top < innerHeight && box.width > 0 && box.height > 0;
  }
  // Once it has grown: its field takes the keyboard, unless the person has
  // given it to something on the page or in a dialog over it meanwhile.
  // Taken means the person did it while the page grew: the focus moved
  // since, or a press landed on the page or a dialog over it (a word tapped
  // in a field that still had the focus from the page before keeps the
  // focus where it was, and only its caret moves).
  function focusWhenGrown(page, run, ms) {
    const selector = page.dataset.duiGrowFocus;
    if (!selector) return;
    const before = document.activeElement;
    let pressed = false;
    const press = event => {
      const target = event.target;
      if (target && target.closest && (page.contains(target) || target.closest('[data-dui-modal].on'))) pressed = true;
    };
    document.addEventListener('pointerdown', press, true);
    after(run, ms, () => {
      document.removeEventListener('pointerdown', press, true);
      if (!page.classList.contains('on')) return;
      const at = document.activeElement;
      const moved = at !== before && at && at !== document.body && at !== page
        && (page.contains(at) || at.closest('[data-dui-modal].on'));
      if (!moved && !pressed) focus([selector], 'end');
    });
  }
  // A closing page's words ride onto its card's title (`.dui-card-t`) only
  // when they are the same words, and the ride can be seen to its end:
  // - they ride from the note's first line that holds anything, which is
  //   what the card's title is (`Outline::of`, trimmed), not from an empty
  //   line above it, which would have put the first words over the card's
  //   preview;
  // - that line is in sight in the page's own scroller. A long note opens
  //   scrolled to its end, where the caret is, and the line in sight is
  //   another, which would lie over the title, both half drawn, for the
  //   rest of the close;
  // - the title is wholly in sight, in the list and in the page's scroller
  //   (`wordsShift`, as the close begins only).
  // Measured as the close begins (the body then moves). Otherwise null, and
  // the words fade instead (`WORDS_FADE`); so does a note with no words.
  function wordsFrom(page) {
    const body = page.querySelector('[data-dui-grow-body]');
    if (!body) return null;
    const region = clipperOf(body, page).getBoundingClientRect();
    const field = body.querySelector('textarea');
    let at;
    if (field) {
      at = firstWordsOf(field);
      if (!at) return null;
    } else {
      const box = body.getBoundingClientRect(), style = getComputedStyle(body);
      at = { top: box.top + (parseFloat(style.paddingTop) || 0), left: box.left + (parseFloat(style.paddingLeft) || 0), height: 0 };
    }
    if (at.top < region.top - 1 || at.top + at.height > region.bottom + 1) return null;
    return { body, top: at.top, left: at.left, region };
  }
  // Where the line holding a field's first character that is not white
  // space begins, on the screen: its top (the line's, not the glyphs'),
  // its first character's left and the line's height. A field gives no box
  // for its text, so its text up to there is laid out in a copy of the
  // field, a div off the screen, as `motion`'s caret does. Null for a field
  // with nothing in it but white space.
  function wordFrom(text, at) {
    const rest = text.slice(at, at + 200), end = rest.search(/[^\S\uFEFF]|\u0085/);
    return end < 0 ? rest : rest.slice(0, end);
  }
  function firstWordsOf(field) {
    const text = field.value || '';
    // Rust's white space (`char::is_whitespace`, which `Outline::of`
    // trims), not the script's `\s`: they differ in U+FEFF and U+0085.
    const at = text.search(/[^\s\u0085]|\uFEFF/);
    if (at < 0) return null;
    const style = getComputedStyle(field);
    const copy = document.createElement('div');
    for (const name of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize',
      'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize',
      'overflowWrap', 'wordBreak']) copy.style[name] = style[name];
    Object.assign(copy.style, { position: 'fixed', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'pre-wrap', top: '0', left: '-9999px', borderStyle: 'solid' });
    copy.textContent = text.slice(0, at);
    const mark = document.createElement('span');
    // Its first character is measured, with the rest of its first word laid
    // out after it: a word too long for what is left of the line after
    // leading spaces goes to the next line. Only the first character is in
    // the span, since a span that wraps is as tall as all its lines.
    const word = wordFrom(text, at);
    const first = String.fromCodePoint(word.codePointAt(0));
    mark.textContent = first;
    copy.append(mark, word.slice(first.length));
    document.body.append(copy);
    const line = parseFloat(style.lineHeight) || mark.offsetHeight;
    const top = mark.offsetTop - (line - mark.offsetHeight) / 2, left = mark.offsetLeft;
    copy.remove();
    const box = field.getBoundingClientRect();
    return {
      top: box.top + (parseFloat(style.borderTopWidth) || 0) + top - field.scrollTop,
      left: box.left + (parseFloat(style.borderLeftWidth) || 0) + left - field.scrollLeft,
      height: line,
    };
  }
  // The nearest ancestor of `element` below `last` that cuts what overflows
  // it, or `last`.
  function clipperOf(element, last) {
    for (let at = element.parentElement; at && at !== last; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') return at;
    }
    return last;
  }
  // Whether a box is wholly inside every ancestor of `element` that cuts
  // what overflows it.
  function wholly(element, box) {
    for (let at = element.parentElement; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const cut = at.getBoundingClientRect();
      if (box.top < cut.top - 1 || box.bottom > cut.bottom + 1) return false;
    }
    return true;
  }
  // Where the words go: onto the card's title. Whether they ride at all is
  // decided as the close begins (`deciding`), with the title wholly in
  // sight; after that they follow the title wherever it goes. The page's
  // scroller was measured as the close began, and the keyboard going on the
  // way (Back pressed twice) grows the web view and moves the card down past
  // where its bottom was: checked again, the words had stopped there while
  // the clip followed the card, and were cut off above it (#322).
  function wordsShift(words, to, deciding) {
    const onto = words && to && to.isConnected ? to.querySelector('.dui-card-t') : null;
    if (!onto) return null;
    const box = onto.getBoundingClientRect();
    if (deciding && (box.top < words.region.top - 1 || box.bottom > words.region.bottom + 1 || !wholly(onto, box))) return null;
    return `translate(${Math.round(box.left - words.left)}px, ${Math.round(box.top - words.top)}px)`;
  }
  function growOpened(page, state) {
    // Opened again on its way out (the bar tapped while a page closes): it
    // grows on from the clip it has got to, not from the bar at once (rule
    // 7 of 5.2). A circle, a page closing to its grain, cannot become an
    // inset, so that one starts afresh. Known from the script's own state:
    // Rust writes the whole class as it opens the page, `leaving` with it.
    // Its bar and its text go on from where their own fade had got to. Only
    // back towards where it was closing to: opened onto something else (the
    // bar, another card), it starts afresh from there.
    const body = page.querySelector('[data-dui-grow-body]'), bar = page.querySelector('[data-dui-grow-bar]');
    const same = state.leaving && (page.dataset.duiFrom || '') === state.leavingTo;
    const was = same ? getComputedStyle(page).clipPath : '';
    const fromNow = was.startsWith('inset(') ? was : null;
    const opacityOf = element => (element ? parseFloat(getComputedStyle(element).opacity) : 1);
    const barNow = fromNow ? opacityOf(bar) : 0, bodyNow = fromNow ? opacityOf(body) : 0;
    // The page's own opacity too: closing, it fades into its card. And its
    // words, which were on their way to the card's.
    const pageNow = fromNow ? opacityOf(page) : 1;
    const bodyAt = fromNow && body ? getComputedStyle(body).transform : 'none';
    state.leaving = false;
    state.pressedThrough = false;
    page.style.opacity = '';
    state.runs.forEach(run => run.cancel());
    state.runs = [];
    page.classList.remove('leaving');
    const from = document.getElementById(page.dataset.duiFrom || '');
    const again = (element, now) => (element && now < 1
      ? state.runs.push(startAnimation(element, [{ opacity: now }, { opacity: 1 }], { duration: 200, easing: tokens.standard })) : 0);
    if (reduced() || !onScreen(from)) {
      const ms = reduced() ? tokens.reducedMs : 200;
      const run = startAnimation(page, [{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: tokens.standard });
      state.runs.push(run);
      focusWhenGrown(page, run, ms);
      return;
    }
    const whole = 'inset(0px 0px 0px 0px round 0px)';
    if (page.dataset.duiFromKind === 'bar') {
      const glide = spring('glide');
      state.runs.push(startAnimation(page, [{ clipPath: fromNow || clipOf(from) }, { clipPath: whole }], { duration: 560, easing: glide.easing }));
      if (fromNow) { again(page, pageNow); again(bar, barNow); again(body, bodyNow); return; }
      if (bar) state.runs.push(startAnimation(bar, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 180, fill: 'backwards' }));
      return;
    }
    const run = startAnimation(page, [{ clipPath: fromNow || clipOf(from) }, { clipPath: whole }], { duration: 440, easing: tokens.enter });
    state.runs.push(run);
    focusWhenGrown(page, run, 440);
    if (fromNow) {
      if (bodyAt !== 'none') state.runs.push(startAnimation(body, [{ transform: bodyAt }, { transform: 'none' }], { duration: 440, easing: tokens.enter }));
      again(page, pageNow); again(bar, barNow); again(body, bodyNow);
      return;
    }
    if (body) state.runs.push(startAnimation(body, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 380, delay: 60, easing: tokens.enter, fill: 'backwards' }));
    if (bar) state.runs.push(startAnimation(bar, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 120, fill: 'backwards' }));
  }
  function growClosed(page, state) {
    // This closing's own number in the script: a late end of an earlier
    // one (the wait after a press went through it) must not end this one.
    const mine = state.closings = (state.closings || 0) + 1;
    state.runs.forEach(run => run.cancel());
    state.runs = [];
    // Drawn until it has gone; the style sheet hides a page without `on`.
    page.classList.add('leaving');
    state.leaving = true;
    state.leavingTo = page.dataset.duiFrom || '';
    // Which closing this is, as Rust counts them: `gone` names it, so that
    // one from an earlier closing cannot end a later one.
    const closing = Number(page.dataset.duiClosing) || 0;
    const to = document.getElementById(page.dataset.duiFrom || '');
    let going, ms;
    const grain = page.dataset.duiFromKind === 'grain';
    if (reduced() || (!grain && !onScreen(to))) {
      ms = reduced() ? tokens.reducedMs : 180;
      going = startAnimation(page, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: tokens.standard, fill: 'forwards' });
    } else if (grain) {
      // A new page with words closes to a 7 px circle where its words
      // began (300 ms), and its grain is tossed from there onto its card
      // (`settle`).
      const field = page.querySelector('textarea');
      const box = field ? field.getBoundingClientRect() : null;
      const size = field ? parseFloat(getComputedStyle(field).fontSize) || 16 : 16;
      const x = box ? box.left + 4 : innerWidth / 2, y = box ? box.top + 6 + size * 0.8 : innerHeight / 2;
      const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      ms = 300;
      going = startAnimation(page, [{ clipPath: `circle(${far}px at ${x}px ${y}px)` }, { clipPath: `circle(7px at ${x}px ${y}px)` }],
        { duration: ms, easing: 'cubic-bezier(.5,0,.75,.2)', fill: 'forwards' });
      gathering = { at: performance.now(), x, y };
    } else {
      ms = page.dataset.duiFromKind === 'bar' ? 320 : 340;
      const whole = 'inset(0px 0px 0px 0px round 0px)';
      let target = clipOf(to);
      going = startAnimation(page, [{ clipPath: whole }, { clipPath: target }], { duration: ms, easing: tokens.standard, fill: 'forwards' });
      // Its words ride with it, their first line onto the card's title
      // (`wordsFrom` says when), so that they are inside the shrinking clip
      // all the way: left where they were, a short note's words were cut off
      // by its top edge long before it landed on a card lower down, leaving
      // the box empty.
      const words = wordsFrom(page);
      const shift = () => wordsShift(words, to, false);
      let moved = wordsShift(words, to, true);
      const riding = moved ? startAnimation(words.body, [{ transform: 'none' }, { transform: moved }], { duration: ms, easing: tokens.standard, fill: 'forwards' }) : null;
      if (riding) state.runs.push(riding);
      const body = page.querySelector('[data-dui-grow-body]');
      if (!riding && body) {
        state.runs.push(startAnimation(body, [{ opacity: 1 }, { opacity: 0 }], { duration: WORDS_FADE, delay: CROSSFADE_FROM, easing: 'linear', fill: 'forwards' }));
      }
      // It becomes what it closes into: the whole page fades in the later
      // part of the shrink, ending as the clip lands.
      state.runs.push(startAnimation(page, [{ opacity: 1 }, { opacity: 0 }], { duration: ms - CROSSFADE_FROM, delay: CROSSFADE_FROM, easing: tokens.standard, fill: 'forwards' }));
      // Onto it wherever it is at each frame, not where it was as the
      // movement began: the keyboard going on the way (Back pressed twice,
      // the first putting it away) grows the web view, which can move the
      // card (a list scrolled to its end scrolls back) and moves the bar,
      // and the page had shrunk onto the old place, half a card above the
      // card, and gone (#322). The clip goes on from the time it has
      // reached, towards the new place.
      const follow = () => {
        if (state.closings !== mine || page.classList.contains('on') || going.playState === 'finished' || going.playState === 'idle') return;
        if (to.isConnected) {
          const now = clipOf(to);
          if (now !== target) {
            target = now;
            going.effect.setKeyframes([{ clipPath: whole }, { clipPath: now }]);
          }
          const next = riding ? shift() : null;
          if (next && next !== moved) {
            moved = next;
            riding.effect.setKeyframes([{ transform: 'none' }, { transform: next }]);
          }
        }
        requestAnimationFrame(follow);
      };
      requestAnimationFrame(follow);
    }
    state.runs.push(going);
    // Its field kept the keyboard while it shrank; at the end the keyboard
    // goes, and Rust makes the page inert and hidden from a screen reader.
    const end = () => {
      if (page.classList.contains('on') || state.closings !== mine) return;
      page.style.opacity = '';
      page.classList.remove('leaving');
      state.leaving = false;
      state.runs.forEach(run => run.cancel());
      state.runs = [];
      if (page.contains(document.activeElement)) document.activeElement.blur();
      tell(page, 'gone', { closing });
    };
    after(going, ms, () => {
      if (page.classList.contains('on')) return;
      // A press that went through it (a card, the bar) is most likely
      // opening the page again, which comes a round trip to Rust later. The
      // keyboard waits that long, rather than going and rising again under
      // the new page's movement: the page stays, unseen and taking no
      // press, since a field that is not displayed loses the focus.
      if (state.pressedThrough) {
        state.pressedThrough = false;
        page.style.opacity = '0';
        setTimeout(end, PRESSED_THROUGH_WAIT);
      } else end();
    });
  }
  // A page on its way out takes no typing, though its field still has the
  // keyboard: the page has been let go (Rust takes nothing more into it),
  // so a key typed then is undone in the field, and not left there to be
  // lost unseen. Typed text is stopped before it is inserted; a keyboard's
  // composition (Gboard) cannot be stopped, so what it inserted is taken
  // out again, before the page's own listener tells Rust of it. The field
  // is put back to exactly what Rust last heard of it (`duiBase`), not to
  // what it held as the page was let go: the app may have written to it
  // since (another note opened through the leaving page, words merged in),
  // and Rust heard that.
  const leavingField = target => (target && target.closest && target.closest('[data-dui-grow].leaving')
    && target.matches && target.matches('[data-dui-typed]') ? target : null);
  document.addEventListener('beforeinput', event => {
    if (leavingField(event.target) && event.cancelable) event.preventDefault();
  }, true);
  document.addEventListener('input', event => {
    const field = leavingField(event.target);
    if (!field || typeof field.duiBase !== 'string') return;
    event.stopImmediatePropagation();
    if (field.value !== field.duiBase) field.value = field.duiBase;
  }, true);
  // A press that goes through a leaving page (onto the bar, a card) leaves
  // the keyboard with its field until the page has gone: moving the focus
  // would put the keyboard away under the movement and resize the web view
  // (#322), and the page opened by the press wants it again at once. The
  // press's click still comes; only the focus does not move.
  document.addEventListener('mousedown', event => {
    const at = document.activeElement;
    const leaving = at && at.closest && at.closest('[data-dui-grow].leaving');
    if (!leaving || leaving.contains(event.target)) return;
    event.preventDefault();
    const state = grows.get(leaving);
    if (state) state.pressedThrough = true;
  }, true);
  function watchGrow(page) {
    if (grows.has(page)) return;
    const state = { open: page.classList.contains('on'), runs: [] };
    state.observer = new MutationObserver(() => {
      const open = page.classList.contains('on');
      if (open === state.open) return;
      state.open = open;
      if (open) growOpened(page, state); else growClosed(page, state);
    });
    state.observer.observe(page, { attributes: true, attributeFilter: ['class'] });
    grows.set(page, state);
  }
  function forgetGrow(page) {
    const state = grows.get(page);
    if (!state) return;
    state.observer.disconnect();
    grows.delete(page);
  }

  // ---- Android's Back (section 8.2) ----------------------------------------
  // The activity asks the page first. A panel or sheet that is open closes;
  // otherwise the last element in the page with `data-dui-back` that is
  // drawn is told, and closes whatever it is. With none, the page has
  // nothing to close and says so: the activity then does what Back does.
  function back() {
    const top = openModals().pop();
    if (top) { tell(top, 'dismiss'); return true; }
    const takers = $$('[data-dui-back]').filter(element => element.dataset.duiId && shown(element) && !element.closest('[inert]'));
    const taker = takers.pop();
    if (!taker) return false;
    hideTip();
    tell(taker, 'back');
    return true;
  }

  // ---- Panels and sheets (sections 5.5, 6.9, 12) -------------------------
  const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';
  const focusables = within => $$(FOCUSABLE, within).filter(element => shown(element) && !element.closest('[inert]'));
  const modals = new Map();
  const openModals = () => [...modals.keys()].filter(modal => modal.classList.contains('on') && modal.isConnected);
  function centreOf(element) {
    const box = element.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  }
  function opened(modal, state) {
    const at = document.activeElement;
    state.opener = at && at !== document.body ? at : null;
    state.from = state.opener && shown(state.opener) ? centreOf(state.opener) : lastPress.slice();
    const preview = modal.dataset.duiModal === 'preview';
    setTimeout(() => {
      if (!modal.classList.contains('on')) return;
      // The preview takes the focus itself, so that Space closes it and
      // presses none of its buttons.
      const first = preview ? modal : focusables(modal)[0] || modal;
      first.focus({ preventScroll: true });
    }, 60);
    if (preview) { previewOpened(modal, state); return; }
    const scroller = modal.querySelector('[data-dui-scroll]');
    if (scroller && railFor(scroller)) setTimeout(() => followRail(scroller), 80);
    const rises = $$('[data-dui-rise]', modal);
    if (modal.dataset.duiModal === 'panel') {
      // It grows out of what opened it: from that point and 6% of its
      // size, its corners from round to 14 px (480 ms, snap).
      const snap = spring('snap');
      if (!reduced()) {
        const [cx, cy] = centreOf(modal);
        if (state.run) state.run.cancel();
        state.run = startAnimation(modal, [
          { transform: `translate(${state.from[0] - cx}px, ${state.from[1] - cy}px) scale(.06)`, borderRadius: '80px' },
          { transform: 'none', borderRadius: '14px' },
        ], { duration: 480, easing: snap.easing });
        // The rail's entries slide in from the left, 30 ms apart; the
        // sections rise 14 px, 40 ms apart (5.5).
        $$('[data-dui-rail] [data-dui-jump]', modal).forEach((entry, index) => startAnimation(entry, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }],
          { duration: snap.ms, easing: snap.easing, delay: 110 + index * 30, fill: 'backwards' }));
        rises.forEach((rise, index) => startAnimation(rise, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
          { duration: snap.ms, easing: snap.easing, delay: 140 + index * 40, fill: 'backwards' }));
      }
    } else if (!reduced()) {
      const glide = spring('glide');
      rises.forEach((rise, index) => startAnimation(rise, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }],
        { duration: glide.ms, easing: glide.easing, delay: 80 + index * 45, fill: 'backwards' }));
    }
  }
  function closed(modal, state) {
    // A sheet let go past the mark was held where the finger left it.
    modal.classList.remove('drag');
    modal.style.transform = '';
    if (modal.dataset.duiModal === 'preview') previewClosed(modal, state);
    else if (modal.dataset.duiModal === 'panel' && !reduced()) {
      // It shrinks back into what opened it (240 ms, exit).
      const from = state.opener && state.opener.isConnected && shown(state.opener) ? centreOf(state.opener) : state.from;
      const [cx, cy] = centreOf(modal);
      if (state.run) state.run.cancel();
      const run = startAnimation(modal, [{ transform: 'none' }, { transform: `translate(${from[0] - cx}px, ${from[1] - cy}px) scale(.08)` }],
        { duration: 240, easing: tokens.exit, fill: 'forwards' });
      state.run = run;
      run.finished.catch(() => {}).then(() => setTimeout(() => { if (state.run === run) run.cancel(); }, 80));
    }
    // Focus goes back to what opened it, unless the person has already
    // put it somewhere else.
    const opener = state.opener, at = document.activeElement;
    state.opener = null;
    if (opener && opener.isConnected && (!at || at === document.body || modal.contains(at))) {
      opener.focus({ preventScroll: true });
    }
  }
  function watchModal(modal) {
    if (modals.has(modal)) return;
    const state = { open: modal.classList.contains('on'), opener: null, from: lastPress.slice(), run: null };
    state.observer = new MutationObserver(() => {
      const open = modal.classList.contains('on');
      if (open === state.open) return;
      state.open = open;
      if (open) opened(modal, state); else closed(modal, state);
    });
    state.observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
    if (modal.dataset.duiModal === 'preview') {
      const stage = stageOf(modal), track = trackOf(modal);
      state.items = new MutationObserver(() => previewItemChanged(modal, state));
      if (track) state.items.observe(track, { childList: true });
      // The app holds another picture, or has let one go: it is kept
      // decoded, or let go of, once nothing moves.
      const deck = deckOf(modal);
      state.deckSeen = new MutationObserver(() => { if (modal.classList.contains('on')) stillNow(modal, state); });
      if (deck) state.deckSeen.observe(deck, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-dui-held'] });
      state.keeping = null;
      state.passed = new Set();
      state.item = currentItem(modal);
      state.file = state.item ? state.item.dataset.file : null;
      state.asked = [];
      state.to = 0;
      state.slideRun = null;
      // A window that changes size (turned, or resized) moves where the
      // picture fits: a zoomed one is kept within its new edges.
      // What is staged beside it, a window's width away, is staged again
      // at the new width, or it would come into sight (Codex, #338).
      if (stage && window.ResizeObserver) {
        state.resized = new ResizeObserver(() => { refit(modal); restageBeside(modal, state); });
        state.resized.observe(stage);
      }
    }
    modals.set(modal, state);
    if (state.open) opened(modal, state);
  }
  function forgetModal(modal) {
    const state = modals.get(modal);
    if (!state) return;
    state.observer.disconnect();
    if (state.items) state.items.disconnect();
    if (state.deckSeen) state.deckSeen.disconnect();
    if (state.resized) state.resized.disconnect();
    modals.delete(modal);
    if (state.open && state.opener && state.opener.isConnected) state.opener.focus({ preventScroll: true });
  }
  // Tab stays inside the panel or sheet on top; Esc closes it.
  document.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const top = openModals().pop();
    if (!top) return;
    if (top.dataset.duiModal === 'preview' && previewKey(event, top)) return;
    if (event.key === 'Escape') {
      // A confirmation inside it takes Esc first.
      if (document.activeElement && document.activeElement.closest('.dui-confirm')) return;
      event.preventDefault();
      tell(top, 'dismiss');
      return;
    }
    if (event.key !== 'Tab') return;
    const all = focusables(top);
    if (!all.length) { event.preventDefault(); return; }
    const first = all[0], last = all[all.length - 1], at = document.activeElement;
    if (!top.contains(at)) { event.preventDefault(); first.focus(); }
    else if (event.shiftKey && at === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
  });
  // Dragging a sheet down by its top edge closes it.
  const SHEET_PAST = 110;
  let sheetDrag = null;
  document.addEventListener('pointerdown', event => {
    if (event.button || !event.target.closest) return;
    const grab = event.target.closest('[data-dui-sheet-grab]');
    if (!grab || event.target.closest('button')) return;
    const sheet = grab.closest('[data-dui-modal="sheet"]');
    if (!sheet || !sheet.classList.contains('on')) return;
    sheetDrag = { sheet, y: event.clientY, dy: 0, id: event.pointerId };
    sheet.classList.add('drag');
    try { grab.setPointerCapture(event.pointerId); } catch (error) { /* the pointer has gone */ }
  }, true);
  window.addEventListener('pointermove', event => {
    if (!sheetDrag || event.pointerId !== sheetDrag.id) return;
    sheetDrag.dy = Math.max(0, event.clientY - sheetDrag.y);
    stats.moves += 1;
    showStats();
    sheetDrag.sheet.style.transform = `translateY(${sheetDrag.dy}px)`;
  }, { passive: true });
  function endSheet(event) {
    if (!sheetDrag || (event && event.pointerId !== sheetDrag.id)) return;
    const { sheet, dy } = sheetDrag;
    sheetDrag = null;
    if (dy > SHEET_PAST && event.type !== 'pointercancel') {
      // Held where it was let go until Rust closes it, so that it goes on
      // down from there. If Rust does not, it comes back up.
      tell(sheet, 'dismiss');
      setTimeout(() => { sheet.classList.remove('drag'); sheet.style.transform = ''; }, 400);
    } else {
      sheet.classList.remove('drag');
      sheet.style.transform = '';
    }
  }
  window.addEventListener('pointerup', endSheet);
  window.addEventListener('pointercancel', endSheet);

  // ---- Settings: the rail, a section brought into sight, the code -------
  // The rail beside the page follows the scroll: its highlight is on the
  // section at the top, or the last one once the page is at its end. A
  // press on the rail, or Rust asking (`DirtUi.jump`), brings a section
  // into sight.
  const sectionsOf = scroller => $$('[data-dui-section]', scroller);
  // Where a section starts in the page it scrolls in. Measured by offsets,
  // not by boxes on screen: as Settings opens it grows from a point, and
  // its boxes are a small fraction of their size.
  function topIn(element, scroller) {
    let top = 0;
    for (let at = element; at && at !== scroller; at = at.offsetParent) top += at.offsetTop;
    return top;
  }
  function railFor(scroller) {
    const modal = scroller.closest('[data-dui-modal]');
    return modal ? modal.querySelector('[data-dui-rail]') : null;
  }
  function markRail(scroller, name) {
    const rail = railFor(scroller);
    if (!rail) return;
    const buttons = $$('[data-dui-jump]', rail);
    const index = Math.max(0, buttons.findIndex(button => button.dataset.duiJump === name));
    buttons.forEach((button, at) => button.setAttribute('aria-current', at === index ? 'true' : 'false'));
    const bar = rail.querySelector('.dui-rail-b');
    if (bar) bar.style.setProperty('--i', index);
  }
  // A press on the rail holds its highlight on the section pressed while
  // the page scrolls there, rather than stopping on each section the
  // scroll passes (#321). The hold lasts until the scroll has settled and
  // the person scrolls again, or takes the scroll over on the way (the
  // wheel, a finger, a key). A section near the end that cannot come to
  // the top keeps the highlight once it is there.
  const railHolds = new WeakMap();
  function holdRail(scroller, name) {
    const hold = railHolds.get(scroller);
    if (hold) clearTimeout(hold.timer);
    const next = { name, settled: false, timer: 0 };
    railHolds.set(scroller, next);
    settleRail(scroller, next, 300);
  }
  // The scroll has settled when no scroll has come for a while (or at its
  // `scrollend`, where the web view has one).
  function settleRail(scroller, hold, ms) {
    clearTimeout(hold.timer);
    hold.timer = setTimeout(() => { hold.settled = true; }, ms);
  }
  function letRailGo(scroller) {
    const hold = railHolds.get(scroller);
    if (!hold) return;
    clearTimeout(hold.timer);
    railHolds.delete(scroller);
  }
  function followRail(scroller) {
    if (railHolds.has(scroller)) return;
    const sections = sectionsOf(scroller);
    if (!sections.length) return;
    let current = sections[0];
    sections.forEach(section => { if (topIn(section, scroller) - scroller.scrollTop - 40 <= 0) current = section; });
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) current = sections[sections.length - 1];
    markRail(scroller, current.dataset.duiSection);
  }
  document.addEventListener('scroll', event => {
    const scroller = event.target;
    if (!scroller || !scroller.matches || !scroller.matches('[data-dui-scroll]') || !railFor(scroller)) return;
    const hold = railHolds.get(scroller);
    if (hold && !hold.settled) { settleRail(scroller, hold, 150); return; }
    if (hold) letRailGo(scroller);
    followRail(scroller);
  }, true);
  document.addEventListener('scrollend', event => {
    const hold = event.target && railHolds.get(event.target);
    if (hold) { clearTimeout(hold.timer); hold.settled = true; }
  }, true);
  const takeScroll = event => {
    const scroller = event.target.closest && event.target.closest('[data-dui-scroll]');
    if (scroller && railHolds.has(scroller)) letRailGo(scroller);
  };
  document.addEventListener('wheel', takeScroll, { capture: true, passive: true });
  document.addEventListener('touchstart', takeScroll, { capture: true, passive: true });
  document.addEventListener('pointerdown', event => {
    // The page's own scrollbar, dragged (6.15).
    if (event.target.closest && event.target.closest('.dui-sb')) {
      const area = event.target.closest('.dui-scroll-wrap');
      const scroller = area && area.querySelector(':scope > [data-dui-scroll]');
      if (scroller) letRailGo(scroller);
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) takeScroll(event);
  }, true);
  // Asked as Settings opens, it may come before the panel or sheet is
  // open; it waits for it, a little.
  function jump(name, instant, tries = 20) {
    const section = $$(`[data-dui-section="${name}"]`).filter(element => !element.closest('[inert]')).pop();
    if (!section) {
      if (tries > 0) setTimeout(() => jump(name, instant, tries - 1), 25);
      return;
    }
    const scroller = section.closest('[data-dui-scroll]');
    if (!scroller) return;
    const top = topIn(section, scroller) - 8;
    holdRail(scroller, name);
    scroller.scrollTo({ top, behavior: instant || reduced() ? 'auto' : 'smooth' });
    markRail(scroller, name);
  }
  // "They match": the seven pictures gather to the middle, from the
  // outside in, shrinking (300 ms, exit), and the tick takes their place.
  // Rust answers the exchange as they arrive.
  document.addEventListener('click', event => {
    const button = event.target.closest && event.target.closest('[data-dui-gather]');
    if (!button || reduced()) return;
    const pair = button.closest('.dui-pair');
    const items = pair ? $$('.dui-sas-i', pair) : [];
    if (!items.length) return;
    const [cx, cy] = centreOf(items[0].parentElement);
    const middle = (items.length - 1) / 2;
    items.forEach((item, index) => {
      const [x, y] = centreOf(item);
      startAnimation(item, [{ transform: 'none', opacity: 1 }, { transform: `translate(${cx - x}px, ${cy - y}px) scale(.3)`, opacity: 0 }],
        { duration: 300, delay: Math.abs(index - middle) * 28, easing: tokens.exit, fill: 'forwards' });
    });
  }, true);

  // ---- Confirmation in place (sections 6.12, 12) -------------------------
  // The row that asks takes focus as it appears (on Cancel, the safe
  // answer), keeps Tab, takes Esc as Cancel, and gives focus back to the
  // row it replaced.
  function confirmShown(confirm) {
    const cancel = confirm.querySelector('[data-dui-cancel]') || focusables(confirm)[0];
    if (cancel) cancel.focus({ preventScroll: true });
  }
  function confirmGone(host) {
    if (!host.isConnected) return;
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected) return;
    const back = focusables(host)[0];
    if (back) back.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', event => {
    if (event.isComposing || !document.activeElement) return;
    const confirm = document.activeElement.closest('.dui-confirm');
    if (!confirm) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const cancel = confirm.querySelector('[data-dui-cancel]');
      if (cancel) cancel.click();
    } else if (event.key === 'Tab') {
      const all = focusables(confirm);
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1], at = document.activeElement;
      if (event.shiftKey && at === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
    }
  }, true);

  // ---- Toasts (sections 5.5, 6.7, 12) ------------------------------------
  // Rust renders the toast; the script opens it, drains its bar, waits
  // while the pointer or the keyboard is on it, closes it, and then tells
  // Rust it has gone. The bar is the timer.
  const PILL = 'inset(0 calc(50% - 22px) round 22px)', OPEN = 'inset(0 0 round 12px)';
  function closeToast(toast, then) {
    if (toast._duiClosing) return;
    toast._duiClosing = true;
    const ms = reduced() ? tokens.reducedMs : 300;
    const going = reduced()
      ? startAnimation(toast, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' })
      // It closes back to a pill and drops away (300 ms, exit).
      : startAnimation(toast, [
        { clipPath: OPEN, opacity: 1, transform: 'none' },
        { clipPath: PILL, opacity: 1, transform: 'none', offset: 0.55 },
        { clipPath: PILL, opacity: 0, transform: 'translateY(12px) scale(.9)' },
      ], { duration: ms, easing: tokens.exit, fill: 'forwards' });
    after(going, ms, then);
  }
  function toastShown(toast) {
    if (reduced()) startAnimation(toast, [{ opacity: 0 }, { opacity: 1 }], { duration: tokens.reducedMs });
    else {
      // A 44 px pill rises 16 px (enter), then opens sideways into the
      // message (snap); the words come in after it, 50 ms apart.
      const snap = spring('snap');
      startAnimation(toast, [
        { clipPath: PILL, transform: 'translateY(16px)', opacity: 0, easing: tokens.enter },
        { clipPath: PILL, transform: 'none', opacity: 1, offset: 0.34, easing: snap.easing },
        { clipPath: OPEN, transform: 'none', opacity: 1 },
      ], { duration: 560 });
      $$('.dui-toast-words, .dui-toast-act, kbd', toast).forEach((part, index) => startAnimation(part,
        [{ opacity: 0, transform: 'translateX(-4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 220, delay: 230 + index * 50, easing: tokens.enter, fill: 'backwards' }));
    }
    const bar = toast.querySelector('.dui-toast-bar');
    const ms = Number(toast.dataset.ms) || 0;
    if (!bar || !ms) return;
    const drain = startAnimation(bar, [{ width: '100%' }, { width: '0%' }], { duration: ms, easing: 'linear', fill: 'forwards' });
    toast._duiDrain = drain;
    // Held while a mouse or pen moves onto it and stays, or the keyboard is
    // in it (#312). A finger is no pointer that rests: Android keeps :hover
    // on what was last touched, and focus stays on a button tapped, so a
    // toast touched, or one whose Settings was tapped, waited for ever.
    let pointer = false;
    const keyboard = () => !!toast.querySelector(':focus-visible');
    // Only a paused bar goes on: play() would refill one that has run out,
    // while its toast closes.
    const go = () => { if (!pointer && !keyboard() && drain.playState === 'paused') drain.play(); };
    toast.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch' || pointer) return;
      pointer = true;
      drain.pause();
    });
    toast.addEventListener('pointerleave', () => { pointer = false; go(); });
    toast.addEventListener('focusin', () => { if (keyboard()) drain.pause(); });
    toast.addEventListener('focusout', () => setTimeout(go, 0));
    // The window put away or left with the pointer still on the toast
    // tells it nothing: it lets go then.
    toast._duiLetGo = () => { pointer = false; go(); };
    drain.finished.catch(() => {}).then(() => {
      if (!toast.isConnected) return;
      closeToast(toast, () => { toast._duiTold = true; tell(toast, 'expired'); });
    });
  }
  // A toast Rust takes away while it shows (a new one came, or Undo was
  // pressed) closes as a copy of itself, so the new one opens as the old
  // one closes.
  function toastGone(toast, layer) {
    if (toast._duiDrain) toast._duiDrain.cancel();
    if (toast._duiTold || toast._duiClosing || !layer || !layer.isConnected) return;
    const ghost = toast.cloneNode(true);
    ghost.classList.add('dui-toast-ghost');
    ghost.removeAttribute('data-dui-id');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    $$('.dui-toast-bar', ghost).forEach(bar => bar.remove());
    layer.append(ghost);
    closeToast(ghost, () => ghost.remove());
  }
  const letGoOfToasts = () => $$('.dui-toast').forEach(toast => toast._duiLetGo && toast._duiLetGo());
  window.addEventListener('blur', letGoOfToasts);
  document.addEventListener('visibilitychange', letGoOfToasts);
  // Ctrl Z, outside a text, presses Undo on the toast that offers it.
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
    const at = document.activeElement;
    if (at && (at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return;
    const undo = document.querySelector('.dui-toast:not(.dui-toast-ghost) [data-dui-undo]');
    if (!undo) return;
    event.preventDefault();
    undo.click();
  });

  // ---- Segmented control: the thumb stretches as it sets off (5.5) -------
  document.addEventListener('click', event => {
    const segment = event.target.closest ? event.target.closest('.dui-seg button') : null;
    if (!segment || reduced()) return;
    const thumb = segment.parentElement.querySelector('.dui-seg-thumb');
    if (thumb) startAnimation(thumb, [{ scale: '1 1' }, { scale: '1.16 .9', offset: 0.35 }, { scale: '1 1' }], { duration: tokens.springs.snap.ms, easing: 'ease-out' });
  }, true);

  // ---- Slider: what it sets follows the thumb here, not through Rust -----
  document.addEventListener('input', event => {
    const slider = event.target;
    if (!slider.dataset || !slider.dataset.duiLive) return;
    stats.moves += 1;
    showStats();
    root.style.setProperty(slider.dataset.duiLive, slider.value + (slider.dataset.duiUnit || ''));
  });

  // ---- Scrollbars (section 6.15) -----------------------------------------
  // The content scrolls natively; only the bar is drawn. The bar is the
  // element after the scrolling one, which Rust renders.
  const scrolls = new Map();
  function watchScroll(area) {
    if (scrolls.has(area)) return;
    const bar = area.nextElementSibling;
    if (!bar || !bar.classList.contains('dui-sb')) return;
    const thumb = bar.firstElementChild;
    let hideTimer = 0, drag = null;
    function layout() {
      const view = area.clientHeight, all = area.scrollHeight;
      if (all <= view + 2 || !view) { bar.hidden = true; return; }
      bar.hidden = false;
      const track = view - 8;
      const length = Math.max(touchUi() ? 36 : 28, track * view / all);
      thumb.style.height = length + 'px';
      thumb.style.transform = `translateY(${(track - length) * area.scrollTop / (all - view)}px)`;
    }
    function show() {
      layout();
      bar.classList.add('on');
      clearTimeout(hideTimer);
      // It goes 0.9 s after the last scroll, unless the pointer is on it.
      hideTimer = setTimeout(() => { if (!drag && !bar.matches(':hover')) bar.classList.remove('on'); }, 900);
    }
    // A scroll the script makes itself to hold a line in place (Typewriter)
    // marks the area `_duiQuiet` first: the bar keeps its place and does
    // not come for each line typed.
    area.addEventListener('scroll', () => {
      if (area._duiQuiet) { area._duiQuiet = false; layout(); return; }
      show();
    }, { passive: true });
    // The pointer on the bar's own strip shows it, so that it can be taken.
    // Only there: a row's box and the time sit a few pixels further in,
    // and the bar is not to come and go while the pointer works on them.
    area.addEventListener('pointermove', event => {
      if (event.pointerType === 'touch') return;
      if (area.getBoundingClientRect().right - event.clientX < bar.offsetWidth) show();
    }, { passive: true });
    bar.addEventListener('pointerleave', () => { if (!drag) show(); });
    thumb.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') return;
      event.preventDefault();
      event.stopPropagation();
      thumb.setPointerCapture(event.pointerId);
      drag = { y: event.clientY, top: area.scrollTop };
      bar.classList.add('drag');
    });
    thumb.addEventListener('pointermove', event => {
      if (!drag) return;
      const view = area.clientHeight, all = area.scrollHeight, room = view - 8 - thumb.offsetHeight;
      area.scrollTop = drag.top + (event.clientY - drag.y) * (all - view) / Math.max(1, room);
    });
    const endDrag = () => { if (!drag) return; drag = null; bar.classList.remove('drag'); show(); };
    thumb.addEventListener('pointerup', endDrag);
    thumb.addEventListener('pointercancel', endDrag);
    // A click on the track moves 90% of a page towards it.
    bar.addEventListener('pointerdown', event => {
      if (event.target !== bar || event.pointerType === 'touch') return;
      const box = thumb.getBoundingClientRect();
      area.scrollBy({ top: (event.clientY < box.top ? -1 : 1) * area.clientHeight * 0.9, behavior: reduced() ? 'auto' : 'smooth' });
    });
    const resize = new ResizeObserver(layout);
    resize.observe(area);
    const change = new MutationObserver(layout);
    change.observe(area, { childList: true, subtree: true, characterData: true });
    if (area.tagName === 'TEXTAREA') area.addEventListener('input', layout);
    scrolls.set(area, { resize, change });
    layout();
  }
  function forgetScroll(area) {
    const state = scrolls.get(area);
    if (!state) return;
    state.resize.disconnect();
    state.change.disconnect();
    scrolls.delete(area);
  }

  // ---- Text fields the app does not hold (dirt_ui::dom) -----------------
  // A field of the new interface keeps its own text: the app hears every
  // change and never writes the text back while the person types. These
  // are what the app asks for when it must touch a field itself.
  const isField = element => !!element && (element.tagName === 'TEXTAREA'
    || (element.tagName === 'INPUT' && /^(text|search|url|email)$/.test(element.type)));
  function placeCaret(element, caret) {
    if (!isField(element)) return;
    const end = element.value.length;
    if (caret === 'end') element.setSelectionRange(end, end);
    else if (caret === 'all') element.select();
  }
  // The first of `selectors` that is drawn gets the keyboard's focus.
  function focus(selectors, caret) {
    for (const selector of selectors) {
      const element = $$(selector).find(shown);
      if (!element) continue;
      element.focus({ preventScroll: caret === 'kept' });
      placeCaret(element, caret);
      if (caret === 'end' && element.tagName === 'TEXTAREA') element.scrollTop = element.scrollHeight;
      return true;
    }
    return false;
  }
  // Rust's changes to a field that held `expected` ([start, end, text],
  // first to last), made to what it holds now: typed meanwhile, it differs
  // in one stretch, and a change that falls there is left for Rust to try
  // again. The caret keeps its place in the text around the changes.
  function mergeInto(selector, expected, changes) {
    const element = document.querySelector(selector);
    if (!element) return null;
    const actual = element.value;
    let same = 0;
    while (same < expected.length && same < actual.length && expected[same] === actual[same]) same += 1;
    let tail = 0;
    while (tail < expected.length - same && tail < actual.length - same
      && expected[expected.length - 1 - tail] === actual[actual.length - 1 - tail]) tail += 1;
    const typedEnd = expected.length - tail, shift = actual.length - expected.length;
    const focused = document.activeElement === element;
    let caret = focused ? [element.selectionStart, element.selectionEnd] : null;
    let value = actual, all = true;
    for (const [start, end, text] of changes.slice().reverse()) {
      let from, to;
      if (end <= same && !(start === same && same < typedEnd)) { from = start; to = end; }
      else if (start >= typedEnd) { from = start + shift; to = end + shift; }
      else { all = false; continue; }
      value = value.slice(0, from) + text + value.slice(to);
      if (caret) caret = caret.map(at => (at >= to ? at + text.length - (to - from) : at > from ? from + text.length : at));
    }
    element.value = value;
    if (caret) element.setSelectionRange(caret[0], caret[1]);
    tellText(element, false, false);
    return [value, all];
  }
  function setValue(selector, text) {
    const element = document.querySelector(selector);
    if (!element || element.value === text) return;
    const keep = document.activeElement === element ? [element.selectionStart, element.selectionEnd] : null;
    twReset(element);
    element.value = text;
    if (keep) element.setSelectionRange(Math.min(keep[0], text.length), Math.min(keep[1], text.length));
    tellText(element, false, false);
  }

  // ---- A note's text, told in order however long (dirt_ui::typing) --------
  // A note's field (`data-dui-typed`) has no `oninput` of Dioxus's: an
  // event goes to Rust with all it carries in one request header, which
  // fails past a few hundred kilobytes. What changed is told instead,
  // through the hidden carrier beside it (`data-dui-carrier`), whose
  // `input` Dioxus delivers in order with the keys and the presses: where,
  // how many units went, and what came, a long paste in pieces. A change
  // the app made itself (`setValue`, `mergeInto`, the page emptied by Esc)
  // is told too, so Rust's copy stays the field's, but not as typed.
  // A piece is kept under 16 KiB of JSON as UTF-8. Dioxus base64s each
  // event with `String.fromCharCode.apply`, one argument per byte of the
  // event's JSON, in which the piece's is escaped once more, and
  // JavaScriptCore (macOS, Linux) takes at most 65,536 arguments. So it is
  // the bytes that are counted, not the characters: a run of quotes,
  // backslashes or control characters takes two to six times the room.
  const PIECE_BYTES = 16 * 1024, PIECE_UNITS = 8192;
  const encoder = new TextEncoder();
  const isHigh = unit => unit >= 0xD800 && unit <= 0xDBFF;
  const isLow = unit => unit >= 0xDC00 && unit <= 0xDFFF;
  // Half of a pair with no other half becomes U+FFFD, one unit for one, as
  // the old way through `TextEncoder` made it: JSON writes it as an escape
  // that Rust cannot read.
  const wellFormed = text => (typeof text.toWellFormed === 'function'
    ? text.toWellFormed()
    : text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�'));
  function tellText(field, typed, whole) {
    if (!field || !field.dataset || field.dataset.duiTyped === undefined) return;
    const carrier = document.querySelector('[data-dui-carrier="' + field.dataset.duiTyped + '"]');
    if (!carrier) return;
    const now = wellFormed(field.value);
    const fresh = whole || typeof field.duiBase !== 'string';
    const base = fresh ? '' : field.duiBase;
    if (!fresh && base === now) return;
    const most = Math.min(base.length, now.length);
    let start = 0;
    while (start < most && base.charCodeAt(start) === now.charCodeAt(start)) start += 1;
    let end = 0;
    while (end < most - start
      && base.charCodeAt(base.length - 1 - end) === now.charCodeAt(now.length - 1 - end)) end += 1;
    // A character written as two units is never cut in two.
    if (start > 0 && isHigh(now.charCodeAt(start - 1))) start -= 1;
    if (end > 0 && isLow(now.charCodeAt(now.length - end))) end -= 1;
    const came = now.slice(start, now.length - end);
    let at = start, gone = base.length - start - end, from = 0, first = true;
    do {
      let units = Math.min(came.length - from, PIECE_UNITS), to, json;
      for (;;) {
        to = from + units;
        if (to < came.length && isHigh(came.charCodeAt(to - 1))) to += to - 1 > from ? -1 : 1;
        json = JSON.stringify({ r: fresh && first, a: at, d: gone, i: came.slice(from, to), m: to < came.length, t: typed, n: now.length });
        if (units <= 1 || encoder.encode(json).length <= PIECE_BYTES) break;
        units >>= 1;
      }
      carrier.value = json;
      carrier.dispatchEvent(new Event('input', { bubbles: true }));
      at += to - from;
      gone = 0;
      from = to;
      first = false;
    } while (from < came.length);
    carrier.value = '';
    field.duiBase = now;
  }
  // Dioxus listens for each kind of event once, on the app's root, and an
  // `input` or `change` that reaches it from any text field is sent with
  // the field's whole text, whoever listens: the note's field's own are
  // stopped at the field, after its own listeners have heard them.
  const stopHere = event => event.stopPropagation();
  function keepToItself(field) {
    if (field.duiKept) return;
    field.duiKept = true;
    field.addEventListener('input', stopHere);
    field.addEventListener('change', stopHere);
  }
  document.addEventListener('focusin', event => {
    const field = event.target;
    if (field && field.dataset && field.dataset.duiTyped !== undefined) keepToItself(field);
  }, true);
  document.addEventListener('input', event => {
    const field = event.target;
    if (!field || !field.dataset || field.dataset.duiTyped === undefined) return;
    keepToItself(field);
    field.duiAgain = 0;
    tellText(field, true, false);
  }, true);
  // Rust's copy did not agree with the field: the whole text, as typed. At
  // most three times for each change the person makes, so that a text the
  // road cannot carry is never sent round and round.
  function typedAgain(id) {
    const field = document.querySelector('[data-dui-typed="' + id + '"]');
    if (!field || (field.duiAgain || 0) >= 3) return;
    field.duiAgain = (field.duiAgain || 0) + 1;
    tellText(field, true, true);
  }
  // Text added at the end of a field, where the caret is not: the tags a
  // new page gets. The field then says so as if it had been typed, so the
  // app hears the whole text, with whatever was typed meanwhile.
  function appendText(selector, text) {
    const element = document.querySelector(selector);
    if (!element || !text) return;
    const keep = [element.selectionStart, element.selectionEnd];
    element.value += text;
    element.setSelectionRange(keep[0], keep[1]);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // What goes into a field as if it had been typed there: kept by the
  // field's own undo, and heard by the app.
  function insertText(element, text) {
    if (element.dataset.duiOneline !== undefined) text = text.replace(/\s*[\r\n]+\s*/g, ' ');
    element.focus({ preventScroll: true });
    let done = false;
    try { done = document.execCommand('insertText', false, text); } catch (error) { done = false; }
    if (!done) {
      element.setRangeText(text, element.selectionStart, element.selectionEnd, 'end');
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  // Find never grows: a line break pasted into it becomes a space.
  document.addEventListener('paste', event => {
    const field = event.target;
    if (!field || !field.dataset || field.dataset.duiOneline === undefined || !event.clipboardData) return;
    const text = event.clipboardData.getData('text/plain');
    if (!/[\r\n]/.test(text)) return;
    event.preventDefault();
    insertText(field, text);
  }, true);

  // ---- Where the keyboard goes when nothing has it -----------------------
  // A button that is pressed and then taken away (a row archived, a view
  // closed) leaves the focus on the page's body, where a screen's keys are
  // not heard. An element with `data-dui-home` takes it instead. While a
  // panel or sheet is open the focus stays in it: a confirmation that has
  // gone gives it back to its row first, and otherwise the panel takes it.
  const lost = () => {
    const at = document.activeElement;
    return !at || at === document.body || at === root;
  };
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!lost()) return;
      const top = openModals().pop();
      if (top) {
        setTimeout(() => { if (lost()) (focusables(top)[0] || top).focus({ preventScroll: true }); }, 0);
        return;
      }
      const home = document.querySelector('[data-dui-home]');
      if (home && shown(home)) home.focus({ preventScroll: true });
    }, 0);
  }, true);

  // ---- Arrow keys through a group (sections 6.3, 7.4, 12) ------------------
  // Inside an element with `data-dui-arrows`, Up and Down move between its
  // buttons. Up from the first goes to the element the attribute names,
  // if it names one.
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const at = document.activeElement;
    const group = at && at.closest ? at.closest('[data-dui-arrows]') : null;
    if (!group || isField(at)) return;
    const stops = $$('button:not([disabled])', group).filter(shown);
    if (!stops.length) return;
    const index = stops.indexOf(at);
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Home') return stops[0].focus();
    if (event.key === 'End') return stops[stops.length - 1].focus();
    if (event.key === 'ArrowDown') return stops[Math.min(stops.length - 1, index + 1)].focus();
    if (index > 0) return stops[index - 1].focus();
    const above = group.dataset.duiArrows && document.querySelector(group.dataset.duiArrows);
    if (above) above.focus();
  }, true);

  // ---- The app's own menu (section 7.4) ------------------------------------
  // Rust renders one element `[data-dui-menu]` with Copy, Paste, Select
  // all and the screen's own entries. The script shows it on a right click
  // or the menu key, with what applies there.
  let menuFor = null;
  const menuOf = () => document.querySelector('[data-dui-menu]');
  function closeMenu(giveBack) {
    const menu = menuOf();
    if (!menu || !menu.classList.contains('on')) return;
    menu.classList.remove('on');
    const field = menuFor;
    if (giveBack && field && field.isConnected) field.focus({ preventScroll: true });
  }
  function openMenu(event) {
    const menu = menuOf();
    if (!menu || touchUi()) return;
    const target = event.target && event.target.closest ? event.target : document.activeElement;
    if (!target.closest('.dui-root') || target.closest('[data-dui-menu]')) return;
    const field = isField(target) ? target : null;
    const picked = field ? field.selectionEnd > field.selectionStart : String(getSelection() || '').length > 0;
    const offers = { copy: picked, paste: !!field && !field.readOnly, all: !!field };
    $$('[data-dui-do]', menu).forEach(item => { item.hidden = !offers[item.dataset.duiDo]; });
    const own = $$('[role="menuitem"]:not([data-dui-do])', menu);
    if (!own.length && !offers.copy && !offers.paste && !offers.all) return;
    event.preventDefault();
    menuFor = field || (document.activeElement !== document.body ? document.activeElement : null);
    menu.classList.add('on');
    // By the pointer; for the menu key, by the field.
    let [x, y] = [event.clientX, event.clientY];
    if (!x && !y) {
      const box = (field || target).getBoundingClientRect();
      [x, y] = [box.left + 16, box.top + 24];
    }
    const box = menu.getBoundingClientRect();
    x = Math.max(8, Math.min(innerWidth - box.width - 8, x));
    y = y + box.height + 8 > innerHeight ? Math.max(8, y - box.height) : y;
    Object.assign(menu.style, { left: x + 'px', top: y + 'px' });
    if (!reduced()) {
      const snap = spring('snap');
      startAnimation(menu, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: snap.ms, easing: snap.easing });
    }
    const first = $$('[role="menuitem"]', menu).find(item => !item.hidden);
    if (first) first.focus({ preventScroll: true });
  }
  document.addEventListener('contextmenu', openMenu);
  // On Android a long press in a text field is the system's: the word is
  // selected and Android's own bar comes over it (Cut, Copy, Paste, Select
  // all). Its web view asks the page first, with this event, and shows no
  // bar when the event is cancelled. Dioxus cancels every one of them in a
  // release build, from a listener on the document that is there before this
  // script (0.1.0 had no bar for it). So one from a text field stops here,
  // at the root, on its way up to the document. Every listener of this
  // script's on the document has nothing to do for it.
  //
  // Dioxus's `with_disable_context_menu(false)` is not the way: it also
  // turns the web view's debugging on, in a release build too.
  document.documentElement.addEventListener('contextmenu', event => {
    if (touchUi() && isField(event.target)) event.stopPropagation();
  });
  document.addEventListener('pointerdown', event => {
    const menu = menuOf();
    if (menu && menu.classList.contains('on') && !menu.contains(event.target)) closeMenu(false);
  }, true);
  document.addEventListener('keydown', event => {
    const menu = menuOf();
    if (!menu || !menu.classList.contains('on')) return;
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
    }
  }, true);
  window.addEventListener('blur', () => closeMenu(false));
  document.addEventListener('click', event => {
    const item = event.target.closest ? event.target.closest('[data-dui-menu] [role="menuitem"]') : null;
    if (!item) return;
    const menu = item.closest('[data-dui-menu]');
    const field = menuFor;
    closeMenu(true);
    const what = item.dataset.duiDo;
    if (!what) return;
    if (what === 'copy') {
      if (field) field.focus({ preventScroll: true });
      document.execCommand('copy');
    } else if (what === 'all') {
      if (field) { field.focus({ preventScroll: true }); field.select(); }
    } else if (what === 'paste') {
      tell(menu, 'paste');
    }
  });
  // The clipboard's text, read by the app, put where the caret was.
  // A paste from the app's own menu reaches the field as typed text
  // (`execCommand('insertText')`): it is marked while it goes in, so that
  // Typewriter moves at once for it and the hand rule does not take it for
  // typing (the hand is on the mouse).
  let menuPasting = false;
  function paste(text) {
    const field = menuFor && menuFor.isConnected && isField(menuFor) ? menuFor : null;
    if (!field || !text) return;
    menuPasting = true;
    try { insertText(field, text); } finally { menuPasting = false; }
  }

  // ---- More rows as a list nears its end (section 3) -----------------------
  // A mark `[data-dui-more]` at the end of a list says once, as it comes
  // within a screen of being seen, that there is room for more.
  const mores = new Map();
  function watchMore(mark) {
    if (mores.has(mark) || !window.IntersectionObserver) return;
    const area = mark.closest('[data-dui-scroll]');
    const seen = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      seen.disconnect();
      mores.delete(mark);
      tell(mark, 'more');
    }, { root: area, rootMargin: '0px 0px 600px 0px' });
    seen.observe(mark);
    mores.set(mark, seen);
  }
  function forgetMore(mark) {
    const seen = mores.get(mark);
    if (seen) seen.disconnect();
    mores.delete(mark);
  }

  // ---- Controls shown by nearness (sections 6.4, 7.7) ---------------------
  // While a note is written, a control comes back only when the pointer
  // goes to where it lives. An element with `data-dui-near="64"` is marked
  // `data-near` while the pointer is within that many pixels of it; the
  // style sheet says what that shows. Only a pointer that moves counts: a
  // list sliding away under a still pointer brings nothing back. An
  // element that also has `data-dui-reach` tells Rust once when the
  // pointer comes onto it.
  //
  // A touch on a touch screen shows them all, until the next key.
  let pointerAt = null, nearFrame = 0, touchShown = false;
  const nears = () => $$('[data-dui-near]');
  function setNear(element, near) {
    if (near === (element.dataset.near !== undefined)) return;
    if (near) element.dataset.near = ''; else delete element.dataset.near;
  }
  function measureNear() {
    nearFrame = 0;
    if (!pointerAt) return;
    const [x, y] = pointerAt;
    nears().forEach(element => {
      if (!shown(element)) { setNear(element, false); element._duiReached = false; return; }
      const box = element.getBoundingClientRect();
      const dx = Math.max(box.left - x, 0, x - box.right), dy = Math.max(box.top - y, 0, y - box.bottom);
      setNear(element, Math.hypot(dx, dy) <= (Number(element.dataset.duiNear) || 0));
      if (element.dataset.duiReach === undefined) return;
      const on = dx === 0 && dy === 0;
      if (on && !element._duiReached) tell(element, 'reach');
      element._duiReached = on;
    });
  }
  function forgetNear() {
    pointerAt = null;
    nears().forEach(element => { setNear(element, false); element._duiReached = false; });
  }
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const was = pointerAt;
    pointerAt = [event.clientX, event.clientY];
    if (!was || (was[0] === pointerAt[0] && was[1] === pointerAt[1])) return;
    if (!nearFrame) nearFrame = requestAnimationFrame(measureNear);
  }, { passive: true });
  document.addEventListener('pointerleave', forgetNear);
  window.addEventListener('blur', forgetNear);
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    touchShown = true;
    nears().forEach(element => setNear(element, true));
  }, true);
  document.addEventListener('keydown', () => {
    if (!touchShown) return;
    touchShown = false;
    nears().forEach(element => setNear(element, false));
  }, true);

  // ---- The hand back on the mouse (sections 1, 6.4, 7.14) -----------------
  // While a note is written (`data-dui-writing` on the screen), the screen
  // is marked `data-dui-hand` once a mouse or pen has moved `HAND_PX` or
  // more in a straight line from where it was first seen since the last
  // change typed: typing has stopped, so the note's icons are no longer
  // noise, and the style sheet brings them back. Any change a person makes
  // in a text field takes the mark away and starts again: a key, a
  // character an input method composes (every key of Pinyin, Japanese or
  // Korean is "Process"), an AltGr letter, Ctrl Backspace, a paste. So it
  // is the field's `input` that is heard, not the keys. The pointer
  // leaving the window only starts the measure again: the hand is still on
  // the mouse, and the icons it brought back stay.
  // Distance from a point, not a path summed: a hand resting on a mouse
  // shakes by a few pixels and adds up along a path without going
  // anywhere, and the moves Chromium sends after a layout change under a
  // still pointer (the list folding away) have no distance at all. A
  // touch shows them at once, as it shows the controls by nearness.
  const HAND_PX = 40;
  let handFrom = null;
  const writingScopes = () => $$('[data-dui-writing]').filter(scope => scope.dataset.duiWriting);
  function handBack(scopes) {
    scopes.forEach(scope => { if (scope.dataset.duiHand === undefined) scope.dataset.duiHand = ''; });
  }
  function handAway() {
    handFrom = null;
    $$('[data-dui-hand]').forEach(scope => { delete scope.dataset.duiHand; });
  }
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const scopes = writingScopes().filter(scope => scope.dataset.duiHand === undefined);
    if (!scopes.length) { if (!writingScopes().length) handFrom = null; return; }
    if (!handFrom) { handFrom = [event.clientX, event.clientY]; return; }
    if (Math.hypot(event.clientX - handFrom[0], event.clientY - handFrom[1]) >= HAND_PX) handBack(scopes);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { handFrom = null; });
  window.addEventListener('blur', () => { handFrom = null; });
  document.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') handBack(writingScopes()); }, true);
  // A change the person made in a text field, composing included: the hand
  // is on the keys. A shortcut that changes nothing (Ctrl O) leaves the
  // icons as they are, and so does a change the script makes itself (the
  // typing carrier's, which is not trusted).
  // A slider or a box ticked with the mouse is not typing, nor is a paste
  // from the app's menu, a drop, or a paste after a press (a middle
  // click): the hand is on the mouse.
  const TEXT_FIELDS = 'textarea, [contenteditable], input:not([type]), input[type="text"], input[type="search"], '
    + 'input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';
  document.addEventListener('input', event => {
    if (!event.isTrusted || menuPasting) return;
    const target = event.target;
    if (!target || !target.matches || !target.matches(TEXT_FIELDS)) return;
    if (event.inputType === 'insertFromDrop' || event.inputType === 'deleteByDrag'
      || (event.inputType === 'insertFromPaste' && twBy === 'pointer')) return;
    handAway();
  }, true);

  // ---- Typewriter (sections 5.5, 7.7, 7.14) -------------------------------
  // A text field `[data-dui-typewriter]`, while its screen's
  // `data-dui-writing` is `on`, holds the line the caret is on where the
  // field's first line sits with the page at its top: the optical line.
  // The page that scrolls (`[data-dui-scroll]`) is scrolled at once, and
  // the field eased up from where it was drawn (snap), so that a quick run
  // of lines is one movement, taken up from wherever it is. While typing,
  // the paragraphs but the caret's dim (`data-dui-dim`, by a mask the
  // style sheet draws from `--dui-tw-a` and `--dui-tw-b`, the caret's
  // paragraph's top and foot in the field), and 1.5 s without a key brings
  // them back. A paragraph is a line ended by Enter; a field of one never
  // dims. The caret moved by a key comes to the optical line; moved by a
  // press it only becomes the current paragraph, since the text must not
  // move under the pointer. Where the caret's line is is found by laying
  // the text out, to the end of the caret's paragraph, in a copy of the
  // field, once for each change or move of the caret; a field longer than
  // `TW_MOST` characters is left as it is. The caret is the selection's
  // moving end (Shift ↑ moves its start). The eased movement is at most
  // `TW_EASE_LINES` lines; a longer move (a paste, an undo) is made at
  // once.
  const TW_MOST = 100000, TW_PAUSE = 1500, TW_OFF = 450, TW_EASE_LINES = 3;
  const TW_JUMPS = new Set(['insertFromPaste', 'insertFromDrop', 'insertFromYank', 'historyUndo', 'historyRedo', 'deleteByCut']);
  // The selection's moving end, where the caret is drawn.
  const caretOf = field => (field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd);
  let twBy = 'key', twMirror = null, twDimTimer = 0, twOffTimer = 0;
  function typewriterOf(field) {
    if (!field || !field.matches || !field.matches('[data-dui-typewriter]')) return false;
    const scope = field.closest('[data-dui-writing]');
    return !!scope && scope.dataset.duiWriting === 'on';
  }
  function twGeometry(field) {
    if (!twMirror) {
      twMirror = document.createElement('div');
      twMirror.setAttribute('aria-hidden', 'true');
      document.body.append(twMirror);
    }
    const style = getComputedStyle(field), text = field.value, at = caretOf(field);
    Object.assign(twMirror.style, {
      position: 'absolute', left: '-9999px', top: '0', visibility: 'hidden', pointerEvents: 'none',
      whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: style.wordBreak, boxSizing: 'content-box',
      width: (field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + 'px',
      fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, fontStyle: style.fontStyle,
      letterSpacing: style.letterSpacing, lineHeight: style.lineHeight, tabSize: style.tabSize,
      paddingTop: style.paddingTop, paddingLeft: '0', paddingRight: '0', paddingBottom: '0', border: '0',
    });
    const start = text.lastIndexOf('\n', at - 1) + 1;
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const paragraph = document.createElement('span'), caret = document.createElement('span');
    caret.textContent = '\u200b';
    paragraph.append(document.createTextNode(text.slice(start, at)), caret, document.createTextNode(text.slice(at, end)));
    twMirror.textContent = '';
    // Nothing after the caret's paragraph is laid out: it moves nothing
    // above it.
    twMirror.append(document.createTextNode(text.slice(0, start)), paragraph);
    const top = twMirror.getBoundingClientRect().top, boxes = [...paragraph.getClientRects()];
    const geometry = {
      top: boxes[0].top - top, bottom: boxes[boxes.length - 1].bottom - top, caret: caret.getBoundingClientRect().top - top,
      last: end === text.length, one: text.indexOf('\n') < 0, pad: parseFloat(style.paddingTop),
      line: parseFloat(style.lineHeight) || 0,
    };
    twMirror.textContent = '';
    return geometry;
  }
  function twUndim(field, now) {
    clearTimeout(twDimTimer); clearTimeout(twOffTimer);
    if (field.dataset.duiDim !== undefined) delete field.dataset.duiDim;
    const off = () => { if (field.dataset.duiTw !== undefined) delete field.dataset.duiTw; };
    if (now || reduced()) off(); else twOffTimer = setTimeout(off, TW_OFF);
  }
  // The field emptied or given another text (Esc, a note opened) or left
  // (focus ended): a movement on its way stops, and the next change is
  // taken afresh.
  function twReset(field) {
    if (!field) return;
    if (field._duiLine) { field._duiLine.cancel(); field._duiLine = null; }
    field._duiTwValue = null;
    field._duiTwAt = null;
  }
  // Where a field eased by an earlier line is drawn now, from where it is
  // laid out: the next line takes the movement up from there.
  function twOffset(field) {
    const run = field._duiLine;
    if (!run || run.playState !== 'running') return 0;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(field).transform);
    run.cancel();
    return matrix.m42;
  }
  function twPin(field, geometry, jump) {
    const page = field.closest('[data-dui-scroll]');
    if (!page) return;
    // Whole lines: an inline box's top is a little below its line's, by
    // how much depends on what is on the line.
    const lines = geometry.line ? Math.round((geometry.caret - geometry.pad) / geometry.line) * geometry.line : geometry.caret - geometry.pad;
    const target = Math.max(0, Math.round(lines)), before = page.scrollTop;
    if (Math.abs(target - before) < 1) return;
    page._duiQuiet = true;
    page.scrollTop = target;
    const moved = page.scrollTop - before;
    // Nothing scrolled (the page at its end): a movement still on its way
    // is left to finish.
    if (!moved) { page._duiQuiet = false; return; }
    const offset = twOffset(field);
    if (reduced() || jump) return;
    // A few lines are eased; the rest of a long move is made at once, so
    // that a paste of fifty lines is not 1,200 px slid in 380 ms.
    const most = (geometry.line || 25) * TW_EASE_LINES;
    const from = Math.max(-most, Math.min(most, moved + offset));
    if (Math.abs(from) < 1) return;
    const snap = spring('snap');
    field._duiLine = startAnimation(field, [{ transform: `translateY(${from}px)` }, { transform: 'none' }],
      { duration: snap.ms, easing: snap.easing });
  }
  // `typed`: the text changed, so the others dim. `move`: the caret's line
  // comes to the optical line, at once if `jump`.
  function typewriter(field, typed, move, jump) {
    if (!field || !field.matches || !field.matches('[data-dui-typewriter]')) return;
    if (!typewriterOf(field) || field.value.length > TW_MOST) { twUndim(field, true); return; }
    field._duiTwValue = field.value;
    field._duiTwAt = caretOf(field);
    const geometry = twGeometry(field);
    if (move) twPin(field, geometry, jump);
    field.style.setProperty('--dui-tw-a', geometry.top + 'px');
    field.style.setProperty('--dui-tw-b', geometry.last ? '100%' : geometry.bottom + 'px');
    if (!typed) return;
    if (geometry.one) { twUndim(field, true); return; }
    clearTimeout(twOffTimer);
    if (field.dataset.duiTw === undefined) field.dataset.duiTw = '';
    if (field.dataset.duiDim === undefined) field.dataset.duiDim = '';
    clearTimeout(twDimTimer);
    twDimTimer = setTimeout(() => twUndim(field, false), TW_PAUSE);
  }
  // The page's field hears more than one `input` for one change (its own,
  // and the one the typing carrier passes on): a change already taken is
  // not taken again, so that the second does not cut the first's movement.
  document.addEventListener('input', event => {
    const field = event.target;
    if (!field || !field.matches || !field.matches('[data-dui-typewriter]')) return;
    if (field._duiTwValue === field.value && field._duiTwAt === caretOf(field)) return;
    typewriter(field, true, true, menuPasting || TW_JUMPS.has(event.inputType));
  }, true);
  document.addEventListener('keydown', () => { twBy = 'key'; }, true);
  document.addEventListener('pointerdown', () => { twBy = 'pointer'; }, true);
  // The caret moved without a change. One that a change just moved, and
  // which `input` has measured already, is not laid out again.
  document.addEventListener('selectionchange', () => {
    const field = document.activeElement;
    if (!typewriterOf(field)) return;
    if (field._duiTwValue === field.value && field._duiTwAt === caretOf(field)) return;
    typewriter(field, false, twBy === 'key');
  });
  // Focus coming in brings the caret's line to the optical line, and again
  // once a column that widened as it came has laid its lines out anew.
  function typewriterBegins(scope) {
    const field = scope.querySelector('[data-dui-typewriter]');
    if (!field || document.activeElement !== field) return;
    typewriter(field, false, true);
    setTimeout(() => typewriter(field, false, true), 950);
  }

  // ---- A press that leaves the cursor where it is (section 7.7) -----------
  // Inside `data-dui-keep-focus` (the rail's grains), a press does not take
  // the keyboard's focus from the note being written. The click still
  // happens.
  document.addEventListener('mousedown', event => {
    if (event.target.closest && event.target.closest('[data-dui-keep-focus]')) event.preventDefault();
  }, true);

  // ---- The page: done is at once (sections 6.1, 7.4) ----------------------
  // Esc, Ctrl Enter and Ctrl N on the page (`data-dui-page`) put the thought
  // on the pile and give a blank page. The attribute names the command key,
  // `ctrl` or `meta` (Cmd on a Mac). The rule is the app's own, key for key
  // (the desktop's `keys::empties_page`): Esc with no modifier, or the
  // command key with Enter or N and nothing else. Were the two to differ,
  // the next character would be saved over the note, or the old text would
  // become a second note. The field is emptied here, as the
  // key is pressed, before Rust has heard of it: whatever is typed next is
  // the next thought's, however quickly it comes. Rust keeps what the field
  // held, from what it had heard before the key.
  //
  // It listens before the page's own handlers: Dioxus marks a key the app
  // takes as handled before a listener after it would hear it. The app's
  // own menu takes Esc first while it is open; it is listened to before
  // this.
  document.addEventListener('keydown', event => {
    const field = event.target;
    if (event.defaultPrevented || event.isComposing || !field || !field.matches || !field.matches('[data-dui-page]')) return;
    const mac = field.dataset.duiPage === 'meta';
    const command = mac ? event.metaKey : event.ctrlKey;
    const other = mac ? event.ctrlKey : event.metaKey;
    if (event.altKey || event.shiftKey || other) return;
    const done = command
      ? event.key === 'Enter' || event.key.toLowerCase() === 'n'
      : event.key === 'Escape';
    if (!done) return;
    shootPage();
    twReset(field);
    field.value = '';
    field.setSelectionRange(0, 0);
    tellText(field, false, false);
  }, true);

  // ---- The window's top row (section 7.6) ---------------------------------
  // Where the app draws the window without the system's title bar, any
  // empty part of its top rows (`data-dui-drag`, the height in pixels)
  // moves it: a press there tells Rust, which hands the move to the system
  // until the button is let go. A double-click maximises or restores.
  const NOT_DRAG = 'button,a,input,textarea,select,label,[role="listbox"],[role="option"],[contenteditable],'
    + '[data-dui-modal],[data-dui-menu],.dui-find,.dui-taglist,.dui-toast,.dui-sb,[data-dui-resize],[data-dui-no-drag]';
  // An edge the app draws for resizing (`data-dui-resize`), where the web
  // view lies over the system's own border: a press there hands the
  // resizing to the system, from that edge.
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.pointerType !== 'mouse' || !event.target.closest) return;
    const edge = event.target.closest('[data-dui-resize]');
    if (!edge) return;
    event.preventDefault();
    tell(edge, 'resize');
  }, true);
  // A field marked `data-dui-drag-through` (the desktop's page) gives the
  // top rows to the window: scrolled, its text passes under them, and a
  // press there still moves the window, and two maximise it, rather than
  // putting the caret on a line half under the window's buttons.
  // Over that strip the field shows the arrow, not the text's I-beam: a
  // press there moves the window, so it must look like a title bar.
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || !event.target || !event.target.closest) return;
    const field = event.target.closest('[data-dui-drag-through]');
    if (!field) return;
    const area = field.closest('[data-dui-drag]');
    const inRow = !!area && event.clientY - area.getBoundingClientRect().top <= (Number(area.dataset.duiDrag) || 0);
    field.classList.toggle('dui-drag-row', inRow);
  }, { passive: true });
  let lastDragPress = null;
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.pointerType !== 'mouse' || !event.target.closest) return;
    const area = event.target.closest('[data-dui-drag]');
    const through = event.target.closest('[data-dui-drag-through]');
    if (!area || (!through && event.target.closest(NOT_DRAG))) return;
    const box = area.getBoundingClientRect();
    if (event.clientY - box.top > (Number(area.dataset.duiDrag) || 0)) return;
    event.preventDefault();
    // A pointer's press carries no count of clicks, and the press that
    // would is not sent once this one is taken: a second press soon after
    // the first and in the same place is the double-click. The same place
    // on the screen: after a short drag the window has moved with the
    // pointer, and a quick second grab is in the same place in the page.
    const now = Date.now(), last = lastDragPress;
    const again = last && now - last.at < 500 && Math.abs(event.screenX - last.x) < 5 && Math.abs(event.screenY - last.y) < 5;
    lastDragPress = again ? null : { at: now, x: event.screenX, y: event.screenY };
    tell(area, again ? 'maximize' : 'drag');
  }, true);

  // ---- A new thought settles onto the pile (sections 5.5 and 6.17) --------
  // When a new thought is let go, Rust marks its row in the list
  // `data-dui-settle`, with the shade of its grain. The row is held out of
  // sight while the thought's words gather into the grain where they began
  // and the grain is tossed onto the row: up 46 px on the toss curve, then
  // down on gravity's, moving across all the while. Where it lands the row
  // appears, the rows below give 3 px one after another, and dust puffs
  // out. A sync that redraws the list meanwhile does not show the row
  // early: what holds it is an animation, which a redraw leaves alone.
  //
  // Where the words were is taken as the key or press that lets them go
  // comes, before Rust has heard of it (the desktop's page,
  // `data-dui-page`), or from where an Android page closes to its grain
  // (`data-dui-from-kind="grain"`). Without either, or with reduced
  // motion, the row only fades in.
  const TOSS = 'cubic-bezier(.25,.7,.5,1)', GRAVITY = 'cubic-bezier(.55,0,.9,.45)';
  let pageShot = null, gathering = null;
  function shootPage() {
    const field = document.querySelector('[data-dui-page]');
    if (!field || !field.value.trim() || !shown(field)) return;
    const box = field.getBoundingClientRect(), style = getComputedStyle(field);
    const size = parseFloat(style.fontSize) || 15, line = parseFloat(style.lineHeight) || size * 1.65;
    const top = parseFloat(style.paddingTop) || 0, left = parseFloat(style.paddingLeft) || 0;
    pageShot = {
      at: performance.now(), text: field.value.slice(0, 600), size, line, font: style.fontFamily,
      left: box.left + left, top: box.top + top, width: Math.max(40, box.width - left * 2),
      height: Math.max(line, Math.min(box.height - top, line * 8)),
    };
  }
  document.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape' || (command && (event.key === 'Enter' || event.key.toLowerCase() === 'n'))) shootPage();
  }, true);
  document.addEventListener('pointerdown', shootPage, true);
  // The page's words as they were when the key or press came, drawn over
  // where they were: what gathers into a grain, or simply goes.
  function ghostOf(shot) {
    const ghost = document.createElement('div');
    ghost.className = 'dui-settle-ghost';
    ghost.textContent = shot.text;
    Object.assign(ghost.style, {
      left: shot.left + 'px', top: shot.top + 'px', width: shot.width + 'px', height: shot.height + 'px',
      fontSize: shot.size + 'px', lineHeight: shot.line + 'px', fontFamily: shot.font,
      transformOrigin: `0px ${shot.line / 2}px`,
    });
    document.body.append(ghost);
    return ghost;
  }

  // ---- The page after a note is let go (section 5.5) ----------------------
  // Rust marks the page's field `data-dui-let-go` when Done leaves a note:
  // "settle N" for a new thought, whose words gather into its grain
  // (`toss`), and "go N" for an old note, whose words fade where they were
  // (140 ms, exit). Either way the blank page's placeholder fades back in
  // (300 ms from 140 ms, enter), as the mockup's blank page does. N counts
  // the times, so each is drawn once, whether the field is the one that
  // was emptied as the key went down or a new one. Nothing moves with
  // reduced motion: the page is simply blank.
  let letGoSeen = '';
  function letGo(field) {
    const mark = field.dataset.duiLetGo || '';
    if (!mark || mark === letGoSeen) return;
    letGoSeen = mark;
    if (reduced() || document.hidden) return;
    if (mark.startsWith('go ') && pageShot && performance.now() - pageShot.at < 1500) {
      const ghost = ghostOf(pageShot);
      pageShot = null;
      after(startAnimation(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: tokens.exit, fill: 'forwards' }),
        140, () => ghost.remove());
    }
    startAnimation(field, [{ '--dui-placeholder': 0 }, { '--dui-placeholder': 1 }],
      { duration: 300, delay: 140, easing: tokens.enter, fill: 'backwards' });
  }

  function dust(x, y, colour) {
    for (let index = 0; index < 7; index++) {
      const speck = document.createElement('i');
      speck.className = 'dui-dust';
      Object.assign(speck.style, { left: x + 'px', top: y + 'px', background: colour });
      document.body.append(speck);
      const angle = Math.PI * (1.08 + 0.84 * index / 6), far = 8 + Math.random() * 12;
      const ms = 420 + Math.random() * 180;
      after(startAnimation(speck, [{ transform: 'none', opacity: 0.9 },
        { transform: `translate(${Math.cos(angle) * far}px, ${Math.sin(angle) * far * 0.7 + 7}px) scale(.4)`, opacity: 0 }],
      { duration: ms, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' }), ms, () => speck.remove());
    }
  }
  // The newest grain of the pile drops 46 px onto the top of the heap,
  // when the heap is in sight. Nothing else moves.
  function pileGrows(list) {
    const top = list.querySelector('[data-dui-pile] .dui-pile-top');
    const svg = top && top.ownerSVGElement;
    if (!svg || !onScreen(svg)) return;
    const scroller = scrollerOf(list).getBoundingClientRect(), box = svg.getBoundingClientRect();
    if (box.bottom < scroller.top || box.top > scroller.bottom) return;
    // In the picture's own measure, which is finer than the page's.
    const fine = svg.viewBox.baseVal.width / (box.width || 1);
    startAnimation(top, [{ transform: `translateY(${-46 * fine}px)`, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }],
      { duration: 640, easing: 'cubic-bezier(.55,0,1,.45)' });
  }
  function land(row, list, x, y, colour, hold) {
    hold.cancel();
    if (!row.isConnected) return;
    const snap = spring('snap');
    startAnimation(row, [{ opacity: 0, transform: 'scale(.96) translateY(-5px)', transformOrigin: '14px 16px' },
      { opacity: 1, transform: 'none', transformOrigin: '14px 16px' }], { duration: snap.ms, easing: snap.easing });
    // The rows below give a little under it, one after another.
    let below = row.nextElementSibling;
    for (let index = 0; below && index < 7; below = below.nextElementSibling) {
      if (below.dataset.key === undefined || below.classList.contains('dui-ghost')) continue;
      startAnimation(below, [{ transform: 'none' }, { transform: 'translateY(3px)', offset: 0.3 }, { transform: 'none' }],
        { duration: 420, delay: 30 + index * 24, easing: 'ease-out' });
      index += 1;
    }
    dust(x, y, colour);
    pileGrows(list);
  }
  // The row is held out of sight at once, and what to play is decided a
  // frame later: the change that marks the row may also be the one that
  // closes an Android page to its grain, whose watcher can hear of it
  // after the list's does.
  function settle(row, list) {
    const hold = startAnimation(row, [{ opacity: 0 }, { opacity: 0 }], { duration: 3000, fill: 'forwards' });
    requestAnimationFrame(() => toss(row, list, hold));
    // A page that is not being drawn runs no frame: the row comes back.
    setTimeout(() => { if (hold.playState !== 'finished' && !row._duiTossed) hold.cancel(); }, 1000);
  }
  function toss(row, list, hold) {
    const now = performance.now();
    const from = gathering && now - gathering.at < 1200 ? gathering
      : pageShot && now - pageShot.at < 1500 ? pageShot : null;
    gathering = null;
    pageShot = null;
    if (!from || reduced() || document.hidden || !shown(row)) {
      hold.cancel();
      startAnimation(row, [{ opacity: 0 }, { opacity: 1 }], { duration: reduced() ? tokens.reducedMs : 200, easing: tokens.standard });
      return;
    }
    row._duiTossed = true;
    const colour = row.dataset.duiGrain || 'hsl(32 46% 60%)';
    // The row it lands on is brought into sight first.
    const scroller = scrollerOf(list);
    const view = scroller.getBoundingClientRect(), box = row.getBoundingClientRect();
    if (box.top < view.top) scroller.scrollTop -= view.top - box.top + 8;
    else if (box.bottom > view.bottom) scroller.scrollTop += box.bottom - view.bottom + 8;
    let x, y, wait;
    if (from.text !== undefined) {
      // The words shrink toward where they began, fading as they go.
      const ghost = ghostOf(from);
      after(startAnimation(ghost, [{ transform: 'none', opacity: 1 }, { opacity: 0.8, offset: 0.5 }, { transform: 'scale(.04)', opacity: 0 }],
        { duration: 280, easing: 'cubic-bezier(.5,0,.75,.3)', fill: 'forwards' }), 280, () => ghost.remove());
      x = from.left + 4;
      y = from.top + from.line / 2;
      wait = 170;
    } else {
      // An Android page closing to its grain: the grain leaves as the
      // circle is nearly shut.
      x = from.x;
      y = from.y;
      wait = Math.max(0, 250 - (now - from.at));
    }
    const grain = document.createElement('i');
    grain.className = 'dui-grain';
    Object.assign(grain.style, { left: x + 'px', top: y + 'px', background: colour });
    document.body.append(grain);
    // The grain pops out where the words began (150 ms).
    startAnimation(grain, [{ transform: 'scale(0)' }, { transform: 'scale(1.2)', offset: 0.7 }, { transform: 'scale(1)' }],
      { duration: 150, delay: wait, easing: 'ease-out', fill: 'backwards' });
    setTimeout(() => {
      // Where the row is now: the list may have moved meanwhile.
      const target = row.isConnected ? row.getBoundingClientRect() : box;
      const tx = target.left + 14, ty = target.top + 16;
      const dx = tx - x, dy = ty - y, peak = Math.min(0, dy) - 46;
      const ms = Math.round(Math.max(480, Math.min(640, 440 + Math.hypot(dx, dy) * 0.25)));
      startAnimation(grain, [{ translate: '0 0' }, { translate: `${dx}px 0` }], { duration: ms, easing: 'cubic-bezier(.3,.4,.6,1)', fill: 'both' });
      const flight = startAnimation(grain, [
        { transform: 'translateY(0) scale(1)', easing: TOSS },
        { transform: `translateY(${peak}px) scale(.9)`, offset: 0.42, easing: GRAVITY },
        { transform: `translateY(${dy}px) scale(.75)` },
      ], { duration: ms, fill: 'forwards' });
      after(flight, ms, () => {
        grain.remove();
        land(row, list, tx, ty, colour, hold);
      });
    }, wait + 150);
  }
  // An archived note sinks into the pile: its grain appears at the row's
  // left edge and falls on gravity's curve, fading (720 ms).
  function sink(list, was) {
    const colour = was.row.dataset.duiGrain;
    if (!colour) return;
    const box = list.getBoundingClientRect();
    const grain = document.createElement('i');
    grain.className = 'dui-grain';
    Object.assign(grain.style, {
      left: box.left + was.x + 22 + 'px',
      top: box.top + was.y + was.h / 2 + 'px',
      background: colour,
    });
    document.body.append(grain);
    after(startAnimation(grain, [{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: 0.25 },
      { transform: 'translateY(0) scale(1)', opacity: 1, offset: 0.4 }, { transform: 'translateY(140px) scale(.7)', opacity: 0 }],
    { duration: 720, easing: GRAVITY, fill: 'forwards' }), 720, () => grain.remove());
  }
  // Rows of a list marked to settle that have not yet.
  function settleRows(list) {
    rowsOf(list).forEach(row => {
      if (row.dataset.duiSettle === undefined || row._duiSettled) return;
      row._duiSettled = true;
      settle(row, list);
    });
  }

  // ---- Focus while writing (section 7.7) ----------------------------------
  // Rust says on the screen's root whether a note is being written
  // (`data-dui-writing`: `hush` at the first key, `on` once focus has come
  // in) and in which style (`data-dui-focus`). The style sheet lays each
  // out; what depends on where the rows are is played here. Rail: the rows
  // fold to the left one after another, then the rail's grains pop in top
  // to bottom. Leaving any style: the rows come back in a cascade from the
  // left. Nearness starts again with each change: only a pointer that
  // moves after it counts.
  const writers = new Map();
  function rowsInSight(scope) {
    const list = scope.querySelector('[data-dui-list]');
    if (!list) return [];
    const view = list.getBoundingClientRect();
    return rowsOf(list).filter(row => {
      const box = row.getBoundingClientRect();
      return box.height && box.bottom > view.top && box.top < view.bottom;
    }).slice(0, 12);
  }
  // The list is folded away in focus, and at the first key with Focus
  // begins: On the first key (`fold`, 7.14).
  const folded = state => state === 'on' || state === 'fold';
  function writingChanged(scope, was, now) {
    forgetNear();
    // Out of writing, the icons are shown at rest; the next writing starts
    // with the hand on the keys.
    if (!now) { handFrom = null; delete scope.dataset.duiHand; }
    if (now === 'on') typewriterBegins(scope);
    else $$('[data-dui-typewriter]', scope).forEach(field => { twReset(field); twUndim(field, true); });
    if (reduced() || was === now) return;
    if (folded(now) && !folded(was) && scope.dataset.duiFocus === 'rail') {
      const rows = rowsInSight(scope);
      rows.forEach((row, index) => startAnimation(row,
        [{ transform: 'none', opacity: 1, transformOrigin: 'left center' },
          { transform: 'translateX(-24px) scaleX(.4)', opacity: 0, transformOrigin: 'left center' }],
        { duration: 180, delay: index * 18, easing: tokens.exit, fill: 'forwards' }));
      setTimeout(() => rows.forEach(row => row.getAnimations().forEach(run => run.cancel())), 760);
      const pop = spring('pop');
      const rail = scope.querySelector('[data-dui-rail]');
      const box = rail ? rail.getBoundingClientRect() : null;
      if (rail) {
        $$('button, [data-dui-stop]', rail)
          .filter(stop => stop.getBoundingClientRect().top < box.bottom)
          .slice(0, 40)
          .forEach((stop, index) => startAnimation(stop, [{ transform: 'scale(0)', opacity: 0 }, { transform: 'none', opacity: 1 }],
            { duration: pop.ms, easing: pop.easing, delay: 280 + index * 24, fill: 'backwards' }));
      }
    } else if (folded(was) && !folded(now)) {
      const snap = spring('snap');
      // A new thought's row waits for its grain.
      rowsInSight(scope).filter(row => row.dataset.duiSettle === undefined).forEach((row, index) => startAnimation(row,
        [{ transform: 'translateX(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: snap.ms, easing: snap.easing, delay: 230 + index * 22, fill: 'backwards' }));
    }
  }
  function watchWriting(scope) {
    if (writers.has(scope)) return;
    const state = { now: scope.dataset.duiWriting || '' };
    state.observer = new MutationObserver(() => {
      const now = scope.dataset.duiWriting || '';
      if (now === state.now) return;
      const was = state.now;
      state.now = now;
      writingChanged(scope, was, now);
    });
    state.observer.observe(scope, { attributes: true, attributeFilter: ['data-dui-writing'] });
    writers.set(scope, state);
  }
  function forgetWriting(scope) {
    const state = writers.get(scope);
    if (!state) return;
    state.observer.disconnect();
    writers.delete(scope);
  }

  // ---- A file's tile, and files arriving (sections 5.5, 6.5, 7.3) --------
  // An element `[data-dui-press]` that is not a button is pressed by Space
  // and Enter as one is: a file's tile.
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
    const target = event.target;
    if (!target || !target.matches || !target.matches('[data-dui-press]')) return;
    event.preventDefault();
    target.click();
  });
  // Where files were last dropped: a new tile grows out of it. Windows'
  // web view gives a drop no place, so the element it was dropped on
  // stands for it.
  document.addEventListener('drop', event => {
    if (event.clientX || event.clientY) { lastPress = [event.clientX, event.clientY]; return; }
    const on = window.dxDragLastElement || event.target;
    if (on && on.getBoundingClientRect) lastPress = centreOf(on);
  }, true);
  // While files are dragged over the window, an element `[data-dui-drop]`
  // has the class `dropping`, which shows what a drop would do. Windows'
  // web view says only when the pointer moves onto another element, so a
  // leave waits a moment for the arrival that follows it.
  let dropLeft = 0;
  const dropTarget = () => document.querySelector('[data-dui-drop]');
  const dragsFiles = event => !event.dataTransfer || !event.dataTransfer.types
    || [...event.dataTransfer.types].includes('Files') || event.dataTransfer.types.length === 0;
  ['dragenter', 'dragover'].forEach(name => document.addEventListener(name, event => {
    const target = dropTarget();
    if (!target || !dragsFiles(event) || document.querySelector('[data-dui-modal].on')) return;
    clearTimeout(dropLeft);
    if (!target.classList.contains('dropping')) target.classList.add('dropping');
  }, true));
  document.addEventListener('dragleave', () => {
    clearTimeout(dropLeft);
    dropLeft = setTimeout(() => { const target = dropTarget(); if (target) target.classList.remove('dropping'); }, 90);
  }, true);
  document.addEventListener('drop', () => {
    clearTimeout(dropLeft);
    const target = dropTarget();
    if (target) target.classList.remove('dropping');
  }, true);

  // A picture pasted into the page: `onPastedFiles` hears the files of a
  // paste into the field `selector` names that has no text, and the paste
  // puts nothing in the field. Only what a note can take is sent over to
  // the app: at most 20 files (`limits::MAX_FILES_PER_NOTE`), each named
  // but without its bytes past 10 MiB (`limits::MAX_FILE_BYTES`), which
  // the app then says is too large.
  const PASTE_MOST = 10 * 1024 * 1024, PASTE_FILES = 20;
  let pastedTo = null;
  function onPastedFiles(selector, send) { pastedTo = { selector, send }; }
  const asBase64 = file => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  document.addEventListener('paste', event => {
    if (!pastedTo || !event.clipboardData || !event.target || !event.target.closest) return;
    if (!event.target.closest(pastedTo.selector)) return;
    const data = event.clipboardData;
    if (data.getData('text/plain')) return;
    const files = [...(data.files || [])].slice(0, PASTE_FILES);
    if (!files.length) return;
    event.preventDefault();
    const { send } = pastedTo;
    Promise.all(files.map(async file => ({
      name: file.name || 'image.png',
      type: file.type || '',
      size: file.size,
      data: file.size > PASTE_MOST ? null : await asBase64(file),
    }))).then(send);
  }, true);

  // ---- The file preview (section 6.16) ------------------------------------
  // `[data-dui-modal="preview"]` is a dialog like a panel, opened by its
  // class `on`. It grows out of the tile its `data-dui-from` names and
  // shrinks back into it; ← and → say `previous` and `next`; Space closes
  // it, as Esc does; a press on its backdrop closes it on the desktop and
  // hides or shows its controls on Android, where a swipe down closes it
  // and one sideways goes to the next file. A picture zooms: below.
  let previewStep = 1;
  // An animation that has begun and not ended: running, or held (the motion
  // check's stepped clock holds every animation it steps).
  const unfinished = run => !!run && (run.playState === 'running' || run.playState === 'paused');
  const stageOf = modal => modal.querySelector('[data-dui-pv-stage]');
  // The tile, or while the shelf is folded the file's square on its line
  // (6.5), which carries the tile's ID with `-mini` after it: the one the
  // shelf shows, never the other, which is see-through and inert. Brought
  // into sight within the shelf first, if the squares or the tiles have
  // been scrolled away from it (under the preview's backdrop, so nobody
  // sees the shelf scroll), and given up on if it still cannot be seen:
  // the file then fades where it is rather than shrinking into nothing.
  const tileOf = modal => {
    const id = modal.dataset.duiFrom || '';
    const tile = document.getElementById(id);
    if (!tile) return null;
    const shelf = tile.closest('.dui-shelf');
    const folded = !!shelf && shelf.hasAttribute('data-folded');
    const target = folded ? document.getElementById(id + '-mini') : (tile.querySelector('.dui-file-thumb') || tile);
    if (!target) return null;
    if (shelf) bringIntoShelf(target, shelf);
    return mostlySeen(target) ? target : null;
  };
  // The scrolling boxes between an element and the page's own.
  function scrollersOf(element, upTo) {
    const found = [];
    for (let at = element.parentElement; at && at !== upTo && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (/(auto|scroll|hidden)/.test(style.overflowX + style.overflowY)) found.push(at);
    }
    return found;
  }
  // Scrolls the shelf's squares or its tiles, and nothing else, so that
  // `element` is in sight in them.
  function bringIntoShelf(element, shelf) {
    for (const box of scrollersOf(element, shelf)) {
      const outer = box.getBoundingClientRect(), inner = element.getBoundingClientRect();
      if (box.scrollWidth > box.clientWidth) {
        if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left + 4;
        else if (inner.right > outer.right) box.scrollLeft += inner.right - outer.right + 4;
      }
      if (box.scrollHeight > box.clientHeight) {
        if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top + 4;
        else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom + 4;
      }
    }
  }
  // Whether most of `element` can be seen (three quarters of it), both
  // ways: in the window, and inside every box that clips it. The last row
  // of tiles can stay cut by a few pixels at the foot of their room.
  function mostlySeen(element) {
    if (!onScreen(element)) return false;
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    let left = Math.max(box.left, 0), right = Math.min(box.right, innerWidth);
    let top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
    for (const clip of scrollersOf(element, null)) {
      const outer = clip.getBoundingClientRect();
      left = Math.max(left, outer.left); right = Math.min(right, outer.right);
      top = Math.max(top, outer.top); bottom = Math.min(bottom, outer.bottom);
    }
    const seen = Math.max(0, right - left) * Math.max(0, bottom - top);
    return seen >= 0.75 * box.width * box.height;
  }
  // The box of what the stage shows (the file, or what stands in for it),
  // or a part of the stage's middle.
  function shownBox(stage) {
    const item = stage.querySelector(':scope > .dui-pv-track > .dui-pv-item');
    const shown = [item && !item.classList.contains('waiting') ? item : null, ...stage.querySelectorAll(':scope > .dui-pv-track > .dui-pv-ghost > *')];
    for (const one of shown) {
      const inner = one && Math.abs(atOf(one)) < 1 ? one.firstElementChild : null;
      const box = inner && (inner.tagName === 'IMG' ? drawnBox(inner) : inner.getBoundingClientRect());
      if (box && box.width > 8 && box.height > 8) return box;
    }
    const whole = stage.getBoundingClientRect();
    const w = whole.width * 0.6, h = whole.height * 0.6;
    return { left: whole.left + (whole.width - w) / 2, top: whole.top + (whole.height - h) / 2, width: w, height: h };
  }
  function towardsTile(stage, tile) {
    const a = tile.getBoundingClientRect(), b = shownBox(stage), whole = stage.getBoundingClientRect();
    const k = Math.max(0.04, Math.min(a.width / b.width, a.height / b.height));
    // The stage scales about its own middle; the box shown moves with it.
    const bx = b.left + b.width / 2 - (whole.left + whole.width / 2);
    const by = b.top + b.height / 2 - (whole.top + whole.height / 2);
    const dx = a.left + a.width / 2 - (whole.left + whole.width / 2) - bx * k;
    const dy = a.top + a.height / 2 - (whole.top + whole.height / 2) - by * k;
    return `translate(${dx}px, ${dy}px) scale(${k})`;
  }
  // What is around the file (the backdrop, the buttons, the dots, the
  // name) fades with it, both ways (280 ms, standard), so that the whole
  // screen changes as one movement (#323). It was left to the style
  // sheet's transitions, which never ran: opening, the preview comes from
  // `display: none`, from which nothing transitions; closing, it was cut
  // in the first frame too. Each fades from the opacity it has, so that
  // controls Android has hidden (`bare`) or a name not hovered stay
  // unseen.
  function fadeAround(modal, state, opening) {
    // Each fades from what is on screen: where a fade is still running (a
    // close straight after opening), from where it has got to; the
    // backdrop of a preview swiped down, from where the finger left it.
    const now = new Map();
    for (const run of state.fades || []) {
      const element = run.effect && run.effect.target;
      if (element && unfinished(run)) now.set(element, parseFloat(getComputedStyle(element).opacity) || 0);
    }
    (state.fades || []).forEach(run => run.cancel());
    const ms = reduced() ? tokens.reducedMs : 280;
    const bare = modal.classList.contains('bare');
    const parts = [
      ['.dui-pv-scrim', 1],
      ['.dui-pv-bar', bare ? 0 : 1],
      ['.dui-pv-dots', null],
      ['.dui-pv-name', null],
    ];
    state.fades = [];
    for (const [selector, shownAt] of parts) {
      const element = modal.querySelector(selector);
      if (!element) continue;
      const shownNow = shownAt === null ? parseFloat(getComputedStyle(element).opacity) || 0 : shownAt;
      if (!shownNow) continue;
      let from = opening ? 0 : shownNow;
      if (now.has(element)) from = now.get(element);
      else if (!opening && selector === '.dui-pv-scrim' && typeof modal.duiScrimAt === 'number') from = modal.duiScrimAt;
      if (selector === '.dui-pv-scrim') element.style.opacity = '';
      const frames = [{ opacity: from }, { opacity: opening ? shownNow : 0 }];
      state.fades.push(startAnimation(element, frames, { duration: ms, easing: tokens.standard, fill: opening ? 'none' : 'forwards' }));
    }
    delete modal.duiScrimAt;
    return ms;
  }
  function previewOpened(modal, state) {
    modal.classList.remove('leaving', 'bare');
    previewStep = 1;
    // What is on the stage as it opens (the thumbnail standing in, mostly):
    // the picture that replaces it takes its place without going empty.
    // A picture opened straight away (one fetched first) waits, undrawn,
    // until it is decoded, its thumbnail standing in for it meanwhile.
    endSlide(modal, state);
    clearGhosts(modal);
    letKeptGo(modal, state);
    const item = currentItem(modal);
    state.item = item;
    state.file = item ? item.dataset.file : null;
    state.asked = [];
    if (item) {
      placeAt(item, 0);
      if (item.querySelector('img[data-dui-zoom]') && !item.duiReady) {
        item.classList.add('waiting');
        standAt(modal, state.file, 0);
      }
    }
    const stage = stageOf(modal), tile = tileOf(modal);
    if (state.run) state.run.cancel();
    state.run = null;
    fadeAround(modal, state, true);
    if (!stage) { afterOpening(modal, state, item); return; }
    if (reduced() || !tile) {
      state.run = startAnimation(stage, [{ opacity: 0 }, { opacity: 1 }], { duration: reduced() ? tokens.reducedMs : 200, easing: tokens.standard });
      afterOpening(modal, state, item);
      return;
    }
    // It grows out of its tile (420 ms, enter).
    const grow = from => startAnimation(stage, [{ transform: towardsTile(stage, from), opacity: 0.5 }, { transform: 'none', opacity: 1 }],
      { duration: 420, easing: tokens.enter });
    const run = grow(tile);
    state.run = run;
    afterOpening(modal, state, item);
    // The window may change size as it opens: on Android the keyboard goes
    // as the preview takes the focus, and the page under it moves. The
    // file still grows out of its tile where the tile is now: the movement
    // is begun again from there at the time it had reached, before a frame
    // is drawn from the old place.
    let current = run;
    const resized = () => {
      if (state.run !== current || current.playState !== 'running' || !modal.classList.contains('on')) return;
      const at = current.currentTime;
      current.cancel();
      const now = tileOf(modal);
      if (!now) return;
      current = grow(now);
      current.currentTime = at;
      state.run = current;
    };
    addEventListener('resize', resized);
    setTimeout(() => removeEventListener('resize', resized), 520);
  }
  // The file on the stage as the preview opens is asked for (a large
  // picture) once the preview has grown, and so is one Rust draws while it
  // grows; one that can be drawn takes its place then.
  function afterOpening(modal, state, item) {
    if (item && item.querySelector('img[data-dui-zoom]') && !item.duiReady) load(modal, state, item);
    const grown = () => {
      if (!modal.classList.contains('on')) return;
      if (unfinished(state.run)) { setTimeout(grown, 50); return; }
      settled(modal, state);
    };
    setTimeout(grown, 50);
  }
  function previewClosed(modal, state) {
    const stage = stageOf(modal), tile = tileOf(modal);
    // A zoomed picture is let go of first, at once, so that the preview
    // shrinks into its tile from the picture as it fitted, not from twice
    // that, mostly scrolled away; and opens again unzoomed. What was kept
    // decoded goes at once: the app has let go of its bytes.
    endSlide(modal, state);
    letKeptGo(modal, state);
    const zoomed = currentItem(modal) && currentItem(modal).querySelector('img[data-dui-zoom]');
    if (zoomed) { holdView(zoomed); setView(zoomed, { s: 1, x: 0, y: 0 }); }
    // Closed while it still grows: it shrinks from where it has got to, its
    // size and its opacity, not from the whole file at once (rule 7 of 5.2;
    // the mockup starts from the item's transform too). Measured before the
    // growing is let go, and the tile after it, from the stage at rest.
    const growing = !!stage && unfinished(state.run);
    const style = growing ? getComputedStyle(stage) : null;
    const fromTransform = growing && style.transform !== 'none' ? style.transform : 'none';
    const fromOpacity = growing ? parseFloat(style.opacity) : 1;
    if (state.run) state.run.cancel();
    modal.classList.add('leaving');
    if (!stage) { modal.classList.remove('leaving'); return; }
    const fadeMs = fadeAround(modal, state, false);
    const finish = () => {
      if (modal.classList.contains('on')) return;
      modal.classList.remove('leaving');
      (state.fades || []).forEach(run => run.cancel());
      state.fades = [];
    };
    let run, ms;
    if (reduced() || !tile) {
      ms = reduced() ? tokens.reducedMs : 160;
      run = startAnimation(stage, [{ transform: fromTransform, opacity: fromOpacity }, { transform: fromTransform, opacity: 0 }], { duration: ms, easing: tokens.exit, fill: 'forwards' });
    } else {
      // It shrinks back into the tile (320 ms, standard).
      ms = 320;
      run = startAnimation(stage, [{ transform: fromTransform, opacity: fromOpacity }, { transform: towardsTile(stage, tile), opacity: 0.4 }],
        { duration: ms, easing: tokens.standard, fill: 'forwards' });
    }
    state.run = run;
    // It is let go once both the file and what is around it have gone: with
    // no tile in sight the file fades in 160 ms, and the backdrop was cut at
    // a fifth of its fade.
    const last = fadeMs > ms && state.fades.length ? state.fades[0] : run;
    after(last, Math.max(ms, fadeMs), () => { finish(); if (state.run === run) run.cancel(); });
  }
  function previewKey(event, modal) {
    const at = event.target;
    const media = at && at.closest && at.closest('video, audio, .dui-pv-wave');
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !media) {
      event.preventDefault();
      slide(modal, event.key === 'ArrowRight' ? 1 : -1);
      return true;
    }
    // Space presses a button that has the keyboard, plays a sound and
    // scrolls text or a PDF; anywhere else it closes.
    if (event.key === ' ' && !media && !(at && at.closest && at.closest('button, [data-dui-scroll] pre, .dui-pv-pdf'))) {
      event.preventDefault();
      tell(modal, 'dismiss');
      return true;
    }
    return false;
  }
  document.addEventListener('click', event => {
    const modal = event.target.closest && event.target.closest('[data-dui-modal="preview"].on');
    if (!modal) return;
    const nav = event.target.closest('.dui-pv-nav');
    if (nav) { slide(modal, nav.classList.contains('prev') ? -1 : 1); return; }
    const backdrop = event.target.matches('[data-dui-pv-stage], .dui-pv-track, .dui-pv-item, .dui-pv-scrim, .dui-pv-failed');
    if (!backdrop) return;
    if (previewGestured) { previewGestured = false; return; }
    if (touchUi()) modal.classList.toggle('bare');
    else tell(modal, 'dismiss');
  });
  // What the preview shows is not handed out by the web view: no menu of
  // its own (Save image as, Save video as) and no dragging it out of the
  // window, which would write a copy where it was dropped. The app's own
  // menu, whose entries are the note's, is not shown over it either.
  ['contextmenu', 'dragstart'].forEach(name => document.addEventListener(name, event => {
    if (!event.target.closest || !event.target.closest('[data-dui-modal="preview"]')) return;
    event.preventDefault();
    event.stopPropagation();
  }, true));
  // ---- A picture zoomed, and the step between files (A83) -----------------
  // A picture's view is `{ s, x, y }`: its scale, and how far its middle is
  // moved from where it fits, in CSS px. It is drawn as `translate(x, y)
  // scale(s)` about its middle, so the picture keeps the box it fits in and
  // the web view draws it from its own pixels at every scale: one smaller
  // than the stage stays as sharp as it can be. The maths is apart, and
  // tested (crates/dirt-ui/tests/js/preview.test.mjs).
  const ZOOM_MOST = 4, ZOOM_TAP = 2, ZOOM_MS = 280;
  // A finger let go of at this speed (px/ms) or more flings: a picture
  // coasts on, a swipe steps however short it was.
  const FLING = 0.4;
  // How far a fling carries a picture for each px/ms it was let go of at.
  const COAST_MS = 250;
  const previewMaths = {
    // How far something pulled `over` past where it may go is drawn past
    // it: less and less the further it is pulled, never as far as `room`.
    rubber(over, room) {
      if (!over || !(room > 0)) return 0;
      return Math.sign(over) * (1 - 1 / ((Math.abs(over) * 0.55) / room + 1)) * room;
    },
    // A scale pinched past its limits, drawn with a give.
    softScale(s, least = 1, most = ZOOM_MOST) {
      if (s > most) return most * (1 + previewMaths.rubber(s / most - 1, 0.5));
      if (s < least) return least * (1 - previewMaths.rubber(1 - s / least, 0.45));
      return s;
    },
    // The view at scale `s` that keeps the point (`fx`, `fy`) of the
    // screen where it is; `c` is the picture's middle as it fits.
    zoomAbout(view, s, fx, fy, c) {
      const k = s / view.s;
      return { s, x: fx - c.x - k * (fx - c.x - view.x), y: fy - c.y - k * (fy - c.y - view.y) };
    },
    // How far a picture's middle may be moved on one axis: `mid` is its
    // middle as it fits, `size` its size as drawn, `lo` and `hi` the
    // window's edges. Larger than the window, it may go until one of its
    // edges meets the window's; no larger, it stays where it fits, moved
    // only as far as keeps the whole of it in the window.
    panRange(mid, size, lo, hi) {
      if (size > hi - lo) return [hi - mid - size / 2, lo - mid + size / 2];
      const p = Math.min(Math.max(0, lo - mid + size / 2), hi - mid - size / 2);
      return [p, p];
    },
    // Both ranges at scale `s`. `g` is where the picture fits (`x`, `y`
    // its middle, `w`, `h` its size) and the window (`left`, `top`,
    // `right`, `bottom`).
    ranges(s, g) {
      return {
        x: previewMaths.panRange(g.x, g.w * s, g.left, g.right),
        y: previewMaths.panRange(g.y, g.h * s, g.top, g.bottom),
      };
    },
    // Where a view comes to rest: its scale within the limits, about the
    // point (`fx`, `fy`) (the picture's middle unless named), and moved no
    // further than its ranges. At 1× it fits exactly.
    rest(view, g, fx, fy) {
      const s = Math.min(ZOOM_MOST, Math.max(1, view.s));
      const at = s === view.s ? view : previewMaths.zoomAbout(view, s, fx === undefined ? g.x + view.x : fx, fy === undefined ? g.y + view.y : fy, g);
      const r = previewMaths.ranges(s, g);
      const clamp = (v, [a, b]) => Math.min(b, Math.max(a, v));
      return { s, x: clamp(at.x, r.x), y: clamp(at.y, r.y) };
    },
    // The view drawn while fingers or a pointer hold it: past its ranges
    // with a give, as much as the window is wide or high.
    held(view, g) {
      const r = previewMaths.ranges(view.s, g);
      const give = (v, [a, b], room) => (v < a ? a + previewMaths.rubber(v - a, room) : v > b ? b + previewMaths.rubber(v - b, room) : v);
      return { s: view.s, x: give(view.x, r.x, g.right - g.left), y: give(view.y, r.y, g.bottom - g.top) };
    },
    // Where a picture let go of at `v` px/ms coasts to from `at`: as far as
    // a fling of that speed carries it, and no further than its range.
    coast(at, v, [a, b]) {
      return Math.min(b, Math.max(a, at + v * COAST_MS));
    },
    // Whether a swipe sideways steps when let go of: 1 to the next file,
    // -1 to the one before, 0 back where it was. `dx` is how far it went
    // (to the left is negative), `v` its speed at the end in px/ms, `width`
    // the stage's. A fling steps the way it was going; a slow drag steps
    // once past a third of the stage, and not if it was flung back.
    stepOf(dx, v, width, several) {
      if (!several || !dx) return 0;
      if (Math.abs(v) >= FLING) return Math.sign(v) === Math.sign(dx) && Math.abs(dx) > 24 ? -Math.sign(dx) : 0;
      return Math.abs(dx) > width / 3 ? -Math.sign(dx) : 0;
    },
    // A finger's speed (px/ms) from its last moves (`t`, `x`, `y`), over
    // the last 100 ms of them; none if it was held still for 60 ms before
    // it was let go of at `end`.
    speed(samples, end) {
      const last = samples[samples.length - 1];
      if (!last || end - last.t > 60) return { x: 0, y: 0 };
      let first = last;
      for (let k = samples.length - 1; k >= 0 && last.t - samples[k].t <= 100; k--) first = samples[k];
      const dt = last.t - first.t;
      return dt > 0 ? { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt } : { x: 0, y: 0 };
    },
  };

  const views = new WeakMap(), viewRuns = new WeakMap();
  const pictureView = picture => views.get(picture) || { s: 1, x: 0, y: 0 };
  const viewTransform = view => `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
  const zoomedIn = picture => pictureView(picture).s > 1.001;
  // The file on the stage now, never one the ghost layer keeps.
  const currentItem = modal => modal.querySelector('[data-dui-pv-stage] > .dui-pv-track > .dui-pv-item');
  const currentPicture = modal => {
    const item = currentItem(modal);
    return item && !item.classList.contains('waiting') ? item.querySelector('img[data-dui-zoom]') : null;
  };
  // Where the picture fits, and the window it may move in.
  // Where the item is laid out, not where it is drawn: the track moved
  // under a finger, or sliding back, does not move where its picture fits.
  // Null for a picture no longer on the stage: one let go of after its
  // file was stepped away from, kept in the ghost layer or gone.
  function geometryOf(picture) {
    const item = picture.closest('.dui-pv-item');
    const track = item && item.parentElement;
    const stage = track && track.classList.contains('dui-pv-track') ? track.parentElement : null;
    if (!stage) return null;
    const box = stage.getBoundingClientRect();
    const left = box.left + track.offsetLeft + item.offsetLeft, top = box.top + track.offsetTop + item.offsetTop;
    // As large as fits in the item, never larger than itself, in its middle:
    // worked out, since the box the page gives is rounded to whole pixels,
    // which zoomed four times left it a pixel or two short of an edge.
    const iw = item.clientWidth, ih = item.clientHeight, nw = picture.naturalWidth, nh = picture.naturalHeight;
    const k = nw && nh ? Math.min(1, iw / nw, ih / nh) : 0;
    const w = k ? nw * k : picture.offsetWidth, h = k ? nh * k : picture.offsetHeight;
    return { x: left + iw / 2, y: top + ih / 2, w, h, left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  }
  function setView(picture, view) {
    const zoomed = view.s > 1.001;
    views.set(picture, view);
    picture.style.transform = view.s === 1 && !view.x && !view.y ? '' : viewTransform(view);
    picture.classList.toggle('zoom', zoomed);
  }
  // The view as drawn now: a movement it is in is stopped where it has
  // got to, so that a finger catches a picture still coasting.
  function holdView(picture) {
    const run = viewRuns.get(picture);
    viewRuns.delete(picture);
    if (run && unfinished(run)) {
      const drawn = getComputedStyle(picture).transform;
      run.cancel();
      const m = drawn && drawn !== 'none' ? new DOMMatrixReadOnly(drawn) : null;
      setView(picture, m ? { s: m.a, x: m.e, y: m.f } : { s: 1, x: 0, y: 0 });
    } else if (run) {
      run.cancel();
    }
    return pictureView(picture);
  }
  // Moves the picture from the view it has to `to`: at once with reduced
  // motion.
  function moveView(picture, to, ms, easing) {
    const from = holdView(picture);
    setView(picture, to);
    if (reduced() || !ms) return;
    if (Math.abs(from.s - to.s) < 1e-3 && Math.hypot(from.x - to.x, from.y - to.y) < 0.5) return;
    const run = startAnimation(picture, [{ transform: viewTransform(from) }, { transform: viewTransform(to) }], { duration: ms, easing });
    viewRuns.set(picture, run);
    after(run, ms, () => { if (viewRuns.get(picture) === run) viewRuns.delete(picture); });
  }
  // Kept within its edges where the stage has changed size, unless a hand
  // holds it (it settles when let go of).
  function refit(modal) {
    const picture = currentPicture(modal);
    if (!picture || !zoomedIn(picture) || (gesture && gesture.picture === picture) || (panning && panning.picture === picture)) return;
    holdView(picture);
    setView(picture, previewMaths.rest(pictureView(picture), geometryOf(picture)));
  }
  // How far an element is drawn moved sideways now, its movements
  // included.
  function drawnX(element) {
    const drawn = getComputedStyle(element).transform;
    return drawn && drawn !== 'none' ? new DOMMatrixReadOnly(drawn).m41 : 0;
  }
  // A double click or a double tap: zoomed to 2× about the point pressed
  // (kept under it, unless that would leave the picture short of an edge),
  // or back to fit (280 ms, enter, as the mockup's).
  function toggleZoom(picture, x, y) {
    const now = holdView(picture);
    if (now.s > 1.001) { moveView(picture, { s: 1, x: 0, y: 0 }, ZOOM_MS, tokens.enter); return; }
    const g = geometryOf(picture);
    const fx = Math.min(g.x + g.w / 2, Math.max(g.x - g.w / 2, x));
    const fy = Math.min(g.y + g.h / 2, Math.max(g.y - g.h / 2, y));
    moveView(picture, previewMaths.rest(previewMaths.zoomAbout(now, ZOOM_TAP, fx, fy, g), g), ZOOM_MS, tokens.enter);
  }
  // Settled where it may rest, from where a hand let it go: a picture
  // pulled past an edge comes back, one pinched past a limit returns to
  // it about the point between the fingers.
  function settleView(picture, g, fx, fy) {
    if (!g) return;
    moveView(picture, previewMaths.rest(pictureView(picture), g, fx, fy), ZOOM_MS, tokens.enter);
  }
  // Let go of while moving, a picture coasts on, slowing as a thing
  // thrown does (the toss curve), and stops at its edge.
  function coastView(picture, g, v) {
    if (!g) return;
    const now = pictureView(picture), r = previewMaths.ranges(now.s, g);
    const inside = now.x >= r.x[0] - 0.5 && now.x <= r.x[1] + 0.5 && now.y >= r.y[0] - 0.5 && now.y <= r.y[1] + 0.5;
    if (!inside) { settleView(picture, g); return; }
    const speed = Math.hypot(v.x, v.y);
    if (speed < 0.05) return;
    const to = { s: now.s, x: previewMaths.coast(now.x, v.x, r.x), y: previewMaths.coast(now.y, v.y, r.y) };
    const far = Math.hypot(to.x - now.x, to.y - now.y);
    if (far < 1) return;
    moveView(picture, to, Math.round(Math.min(900, Math.max(160, (2.8 * far) / speed))), TOSS);
  }

  document.addEventListener('dblclick', event => {
    if (touchUi() || !event.target.closest) return;
    const modal = event.target.closest('[data-dui-modal="preview"].on');
    const picture = modal && currentPicture(modal);
    if (!picture) return;
    if (zoomedIn(picture) || event.target === picture) toggleZoom(picture, event.clientX, event.clientY);
  });
  // The wheel zooms the picture about the pointer, between 1× and 4×, as
  // far as it is turned, with no movement of its own: on its own, or with
  // Ctrl, as a touchpad's pinch comes. It does nothing else in the
  // preview (a zoomed picture is moved by a drag), and it is taken from
  // the web view, whose own zoom Ctrl and the wheel would otherwise be.
  // Turned sideways only, or while the file slides, it does nothing.
  document.addEventListener('wheel', event => {
    if (!event.target.closest) return;
    const modal = event.target.closest('[data-dui-modal="preview"].on');
    if (!modal || event.target.closest('.dui-scroll, button')) return;
    const picture = currentPicture(modal);
    if (!picture) return;
    event.preventDefault();
    const state = modals.get(modal);
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
    const dy = event.deltaY * unit;
    const g = geometryOf(picture);
    if (!dy || !g || (state && trackMoving(modal, state))) return;
    const now = holdView(picture);
    const s = Math.min(ZOOM_MOST, Math.max(1, now.s * Math.exp(-dy * 0.0025)));
    setView(picture, previewMaths.rest(previewMaths.zoomAbout(now, s, event.clientX, event.clientY, g), g));
  }, { passive: false });
  // A mouse or pen dragging a zoomed picture moves it, with a give past
  // its edges that it comes back from when let go of.
  let panning = null;
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button || !event.target.closest) return;
    const picture = event.target.closest('img[data-dui-zoom].zoom');
    if (!picture || !picture.closest('[data-dui-pv-stage] > .dui-pv-track > .dui-pv-item')) return;
    event.preventDefault();
    panning = { picture, id: event.pointerId, x: event.clientX, y: event.clientY, from: holdView(picture), g: geometryOf(picture) };
    picture.classList.add('held');
    try { picture.setPointerCapture(event.pointerId); } catch (error) { /* the pointer has gone */ }
  });
  window.addEventListener('pointermove', event => {
    if (!panning || event.pointerId !== panning.id) return;
    const { from, g } = panning;
    setView(panning.picture, previewMaths.held({ s: from.s, x: from.x + event.clientX - panning.x, y: from.y + event.clientY - panning.y }, g));
  }, { passive: true });
  const endPan = event => {
    if (!panning || event.pointerId !== panning.id) return;
    const { picture } = panning;
    panning = null;
    picture.classList.remove('held');
    settleView(picture, geometryOf(picture));
  };
  window.addEventListener('pointerup', endPan);
  window.addEventListener('pointercancel', endPan);

  // ---- The step: the next file slides in as the one shown slides out -----
  // The file and the ghost layer beside it are in one track
  // (`.dui-pv-track`), and a step moves the track alone, a window's width
  // and 16 px (the gap between two files side by side) at a time, so that
  // what leaves is wholly gone. Nothing in it moves by itself: each thing
  // keeps its place along it (`duiAt`, px from the file's place). So the
  // web view runs the step as one movement of one element, which it can
  // draw by itself while the page is busy, and nothing is ever taken off
  // one movement and put on another part way, which drew it back at its
  // place for a frame.
  //
  // What slides in is a copy of what stands in for the file, from the
  // deck Rust draws (`.dui-pv-deck`: each file's thumbnail, or its kind),
  // placed beside the file shown, the way the step goes. Rust is told at
  // once and draws the file, in its own time: its new item is put where
  // the file is along the track and stays undrawn (`waiting`) until it can
  // be drawn whole; what was shown is kept in the ghost layer, where it
  // is, while it can still be seen. When the track comes to rest it is
  // put back at its place and everything in it moved by as much the other
  // way, in one go (`land`). A picture is shown in place of what stood in
  // for it once decoded, and a large one only once nothing moves: drawing
  // it the first time costs the web view its decoding again, and the page
  // waits for that (A83).
  const SLIDE_GAP = 16;
  // A picture of more pixels than this is shown only once nothing moves.
  const LARGE_PICTURE = 4e6;
  const slideDistance = () => innerWidth + SLIDE_GAP;
  const trackOf = modal => modal.querySelector('[data-dui-pv-stage] > .dui-pv-track');
  const ghostLayer = modal => modal.querySelector('.dui-pv-track > .dui-pv-ghost');
  const deckOf = modal => modal.querySelector('[data-dui-pv-stage] > .dui-pv-deck');
  const deckCards = modal => { const deck = deckOf(modal); return deck ? [...deck.children] : []; };
  const deckFiles = modal => deckCards(modal).map(card => card.dataset.file);
  const severalOn = modal => deckFiles(modal).length > 1;
  // Where something in the track is kept, px from the file's place.
  const atOf = element => element.duiAt || 0;
  function placeAt(element, at) {
    element.duiAt = at;
    element.style.transform = at ? `translateX(${at}px)` : '';
  }
  function clearGhosts(modal) {
    const layer = ghostLayer(modal);
    if (layer) layer.replaceChildren();
  }
  // The file `dir` from `file`, going round at the ends, as Rust's step does.
  function fileFrom(modal, file, dir) {
    const files = deckFiles(modal);
    if (!files.length) return null;
    const at = Math.max(0, files.indexOf(file));
    return files[(at + dir + files.length * 2) % files.length];
  }
  // A thumbnail smaller than a thumbnail can be (`dirt_core::files::
  // thumbnail::EDGE`, given by the deck) is the picture's own size, and
  // stands in at that size, as the picture is drawn.
  function ownSize(modal, img) {
    const deck = deckOf(modal);
    const edge = Number(deck && deck.dataset.edge) || 256;
    const mark = () => { if (img.naturalWidth && Math.max(img.naturalWidth, img.naturalHeight) < edge) img.classList.add('own'); };
    if (img.complete) mark(); else img.addEventListener('load', mark, { once: true });
  }
  // What stands in for `file` `at` px along the track: what is there for
  // it already (the file itself, drawn, or a copy kept), or a copy from
  // the deck.
  function standAt(modal, file, at) {
    const layer = ghostLayer(modal);
    if (!layer || !file) return null;
    const near = element => element.dataset.file === file && Math.abs(atOf(element) - at) < 1;
    const item = currentItem(modal);
    if (item && near(item) && !item.classList.contains('waiting')) return item;
    const kept = [...layer.children].find(near);
    if (kept) return kept;
    // A picture kept and staged beside the file shown, drawn already: it
    // is moved where it is wanted, out of sight as it is.
    const staged = [...layer.children].find(one => one.classList.contains('sharp') && one.dataset.file === file && outOfSight(modal, one));
    if (staged) { placeAt(staged, at); return staged; }
    const sharp = sharpStand(modal, file, at);
    if (sharp) return sharp;
    const card = deckCards(modal).find(one => one.dataset.file === file);
    if (!card) return null;
    const copy = card.cloneNode(true);
    copy.querySelectorAll('img').forEach(img => ownSize(modal, img));
    layer.appendChild(copy);
    placeAt(copy, at);
    return copy;
  }
  // Keeps an item Rust has taken out of the page in the ghost layer, where
  // it was along the track and as it was drawn: the same element, whose
  // picture is already decoded (a copy would ask for bytes the app may
  // already have let go of). It takes no pointer and no focus there.
  function toGhost(modal, element) {
    const layer = ghostLayer(modal);
    if (!layer) return null;
    element.setAttribute('inert', '');
    layer.appendChild(element);
    placeAt(element, atOf(element));
    return element;
  }
  // ---- Pictures kept decoded (6.16, read ahead and kept) ----
  // The app holds the bytes of the pictures either side of the one shown,
  // read ahead once nothing moves, and of those shown a moment ago, and
  // says so in the deck (`data-dui-held`, the address). Once nothing moves
  // the page asks for them, one at a time, the nearest first, and decodes
  // each (`img.decode()`) in a holder that is never drawn
  // (`.dui-pv-keep`). An item that slides out of sight goes there too,
  // decoded already. A step to a picture kept brings it in itself, sharp,
  // in place of its thumbnail. Those of the files either side are staged
  // where a step would bring them from, a window's width away, once
  // nothing moves, each its own layer for the compositor: so the web view
  // draws each at its size before a step, and a step only moves what is
  // drawn. Drawn first as it came into sight, a large picture held up the
  // emulator's every frame for two seconds while it was drawn at that
  // size from its pixels. Once nothing moves it takes the place
  // of the picture in Rust's item, which is then never asked for: a second
  // asking would be decoded again from nothing, since nothing the app
  // hands over is kept by the web view (`no-store`). Asking for a large
  // picture holds up the page's main thread while its bytes cross, so
  // nothing is asked for while anything moves, and an asking whose bytes
  // have not come is given up when a step or a finger begins.
  //
  // A decoded picture is its width × height × 4 bytes: 96 MB for 24
  // million pixels. So at most `KEPT_MOST` are kept, and of those over
  // `LARGE_PICTURE` only as many as `largeKeptMost` allows with the one
  // shown, fewer where the device says it has little memory; the farthest
  // from the file shown go first. What the app lets go of goes from here
  // too, and all of it as the preview closes.
  const KEPT_MOST = 6;
  function largeKeptMost() {
    const memory = navigator.deviceMemory;
    if (typeof memory !== 'number') return 3;
    return memory >= 4 ? 3 : memory >= 2 ? 2 : 1;
  }
  const keepLayer = modal => modal.querySelector('[data-dui-pv-stage] > .dui-pv-keep');
  // The address the app holds a file's bytes at, from the deck, or ''.
  function heldAt(modal, file) {
    const card = deckCards(modal).find(one => one.dataset.file === file);
    return (card && card.dataset.duiHeld) || '';
  }
  // The address a picture was asked for by.
  const pictureAddress = img => img.dataset.duiKept || img.dataset.duiSrc || '';
  const keptReady = img => !!img.duiDecoded && img.complete && img.naturalWidth > 0;
  const largeImg = img => !!img && img.naturalWidth * img.naturalHeight > LARGE_PICTURE;
  // Steps between two files, the shorter way round.
  function deckDistance(modal, file, from) {
    const files = deckFiles(modal);
    const a = files.indexOf(file), b = files.indexOf(from);
    if (a < 0 || b < 0) return Infinity;
    const d = Math.abs(a - b);
    return Math.min(d, files.length - d);
  }
  // A picture decoded already for `address`: kept, standing in, or in
  // an item that slid away.
  function decodedFor(modal, address) {
    if (!address) return null;
    const layer = ghostLayer(modal), keep = keepLayer(modal);
    const all = [...(keep ? keep.children : []), ...(layer ? layer.querySelectorAll(':scope > .dui-pv-stand.sharp > img, :scope > .dui-pv-item img[data-dui-zoom]') : [])];
    return all.find(img => pictureAddress(img) === address && keptReady(img)) || null;
  }
  function dropKept(img) {
    const stand = img.parentElement && img.parentElement.classList.contains('sharp') ? img.parentElement : null;
    img.removeAttribute('src');
    img.remove();
    if (stand) stand.remove();
  }
  // Whether something in the track is out of the window's sight.
  function outOfSight(modal, element) {
    const track = trackOf(modal);
    return Math.abs(atOf(element) + (track ? drawnX(track) : 0)) >= slideDistance() - 1;
  }
  // The pictures kept of the files either side of the one shown, staged
  // where a step would bring them from.
  function stageBeside(modal, state) {
    const layer = ghostLayer(modal);
    if (!layer) return;
    for (const dir of [1, -1]) {
      const file = fileFrom(modal, state.file, dir);
      if (!file || file === state.file || [...layer.children].some(one => one.classList.contains('sharp') && one.dataset.file === file)) continue;
      sharpStand(modal, file, dir * slideDistance());
    }
  }
  // The window has changed size: what is staged beside the file shown, a
  // window's width away, is taken back and staged again at the new width,
  // once the track is at rest; while it moves, its landing does that.
  function restageBeside(modal, state) {
    const D = slideDistance();
    if (state.stagedAt === undefined) { state.stagedAt = D; return; }
    if (state.stagedAt === D) return;
    state.stagedAt = D;
    if (state.slideRun || state.to) { state.restage = true; return; }
    const layer = ghostLayer(modal);
    if (!layer) return;
    [...layer.querySelectorAll(':scope > .dui-pv-stand.sharp')].filter(one => atOf(one) !== 0).forEach(one => retire(modal, one));
    stillNow(modal, state);
  }
  // Whether a picture staged, `at` px along the track once it rests, is
  // still staged beside the file shown, and stays.
  function stagedBeside(modal, state, element, at) {
    const img = element.classList.contains('sharp') ? element.firstElementChild : null;
    return !!img && Math.abs(Math.abs(at) - slideDistance()) < 1 && element.dataset.file === fileFrom(modal, state.file, at > 0 ? 1 : -1)
      && heldAt(modal, element.dataset.file) === pictureAddress(img);
  }
  // What stands in for `file` `at` px along the track, when its picture is
  // kept decoded: the picture itself.
  function sharpStand(modal, file, at) {
    const address = heldAt(modal, file), keep = keepLayer(modal), layer = ghostLayer(modal);
    const img = address && keep && layer ? [...keep.children].find(one => one.dataset.duiKept === address && keptReady(one)) : null;
    if (!img) return null;
    const stand = document.createElement('div');
    stand.className = 'dui-pv-stand sharp';
    stand.dataset.file = file;
    stand.appendChild(img);
    layer.appendChild(stand);
    placeAt(stand, at);
    return stand;
  }
  // Something in the ghost layer gone out of sight as the track rests:
  // a picture in it that is decoded and that the app still holds is kept;
  // the rest goes.
  function retire(modal, element) {
    const img = element.querySelector('img[data-dui-kept], img[data-dui-zoom]');
    const address = img ? pictureAddress(img) : '';
    const keep = keepLayer(modal);
    const file = element.dataset.file;
    if (img && keep && address && keptReady(img) && modal.classList.contains('on') && heldAt(modal, file) === address
      && ![...keep.children].some(one => one.dataset.duiKept === address)) {
      holdView(img);
      setView(img, { s: 1, x: 0, y: 0 });
      img.removeAttribute('style');
      img.className = 'dui-pv-picture';
      img.dataset.duiKept = address;
      img.dataset.file = file;
      keep.appendChild(img);
    }
    element.remove();
  }
  // Takes the place of the picture in Rust's item with the one kept for
  // it (`item.duiKeep`), decoded, as it is drawn: the same attributes, the
  // same box. Whatever it stood in from goes. False if it can no longer.
  function adoptKept(item) {
    const kept = item.duiKeep;
    item.duiKeep = null;
    const picture = item.querySelector('img[data-dui-src]');
    if (!kept || !picture || picture.getAttribute('src') || !kept.isConnected || !keptReady(kept) || pictureAddress(kept) !== picture.dataset.duiSrc) return false;
    const from = kept.closest('.dui-pv-ghost > *');
    holdView(kept);
    views.delete(kept);
    kept.removeAttribute('style');
    for (const name of ['class', 'alt', 'draggable', 'data-dui-zoom', 'data-dui-src', 'data-dui-small']) {
      const value = picture.getAttribute(name);
      if (value === null) kept.removeAttribute(name); else kept.setAttribute(name, value);
    }
    kept.removeAttribute('data-dui-kept');
    kept.removeAttribute('data-file');
    picture.replaceWith(kept);
    if (from) from.remove();
    return true;
  }
  // Nothing moves: the preview is open and grown, the track at rest, and
  // no finger on it.
  const restingNow = (modal, state) => modal.classList.contains('on') && !trackMoving(modal, state) && !unfinished(state.run)
    && !(gesture && gesture.modal === modal && !gesture.spent);
  // Keeps no more than the limits allow, the nearest the file shown first,
  // and nothing the app no longer holds.
  function trimKept(modal, state) {
    const keep = keepLayer(modal);
    if (!keep) return;
    const item = state.item;
    const waitingFor = item && item.duiKeep;
    const layer = ghostLayer(modal);
    const staged = layer ? [...layer.querySelectorAll(':scope > .dui-pv-stand.sharp > img')].filter(img => outOfSight(modal, img.parentElement)) : [];
    const kept = [...keep.children, ...staged].filter(img => img !== waitingFor && !(state.keeping && state.keeping.img === img));
    const wanted = kept.filter(img => {
      if (heldAt(modal, img.dataset.file) === img.dataset.duiKept && img.dataset.file !== state.file) return true;
      dropKept(img);
      return false;
    }).sort((a, b) => deckDistance(modal, a.dataset.file, state.file) - deckDistance(modal, b.dataset.file, state.file));
    let large = item && (largePicture(item) || largeImg(waitingFor)) ? 1 : 0;
    let count = 0;
    const most = largeKeptMost();
    for (const img of wanted) {
      const big = largeImg(img);
      if (count >= KEPT_MOST || (big && large >= most)) {
        state.passed.add(img.dataset.duiKept);
        dropKept(img);
        continue;
      }
      count += 1;
      if (big) large += 1;
    }
  }
  // Asks for the next picture to keep, once nothing moves: the nearest the
  // file shown that the app holds and the page has not decoded. One at a
  // time; each, done, asks for the next.
  function keepNext(modal, state) {
    if (state.keeping || !restingNow(modal, state)) return;
    const keep = keepLayer(modal);
    if (!keep) return;
    if (state.passedFor !== state.file) { state.passedFor = state.file; state.passed = new Set(); }
    const shown = state.file;
    const card = deckCards(modal)
      .filter(one => one.dataset.duiHeld && one.dataset.file !== shown && !state.passed.has(one.dataset.duiHeld) && !decodedFor(modal, one.dataset.duiHeld))
      .sort((a, b) => deckDistance(modal, a.dataset.file, shown) - deckDistance(modal, b.dataset.file, shown))[0];
    if (!card) return;
    const address = card.dataset.duiHeld, file = card.dataset.file;
    const img = new Image();
    img.className = 'dui-pv-picture';
    img.alt = '';
    img.draggable = false;
    img.dataset.duiKept = address;
    img.dataset.file = file;
    const run = { img };
    state.keeping = run;
    const done = ok => {
      if (state.keeping !== run) return;
      state.keeping = null;
      if (ok && modal.classList.contains('on') && heldAt(modal, file) === address) {
        img.duiDecoded = true;
        trimKept(modal, state);
      } else {
        state.passed.add(address);
        dropKept(img);
      }
      setTimeout(() => stillNow(modal, state), 0);
    };
    // A decoding that never ends gives the picture up after 15 s, so that
    // keeping goes on with the next. Longer than `whenReady`'s 4 s: no one
    // waits on it, and a large picture on a slow phone may take that long.
    img.addEventListener('load', () => {
      if (state.keeping !== run) return;
      img.decode().then(() => done(true), () => done(false));
      setTimeout(() => done(false), KEEP_DECODE_WAIT_MS);
    }, { once: true });
    img.addEventListener('error', () => done(false), { once: true });
    keep.appendChild(img);
    img.src = address;
  }
  // A step or a finger begins: an asking whose bytes have not come is
  // given up, and asked again once nothing moves. One being decoded goes
  // on, off the page's thread.
  function abandonKeeping(modal, state) {
    const run = state.keeping;
    if (!run || run.img.complete) return;
    state.keeping = null;
    dropKept(run.img);
  }
  function letKeptGo(modal, state) {
    if (state.keeping) dropKept(state.keeping.img);
    state.keeping = null;
    state.passed = new Set();
    state.toldStill = null;
    const keep = keepLayer(modal);
    if (keep) [...keep.children].forEach(dropKept);
    // What is staged out of sight would come into it as the preview
    // shrinks into its tile.
    const layer = ghostLayer(modal);
    if (layer) [...layer.querySelectorAll(':scope > .dui-pv-stand.sharp')].filter(one => outOfSight(modal, one)).forEach(one => one.remove());
  }
  // Nothing moves and the file shown is drawn: Rust is told, once for each
  // item, and reads the pictures either side ahead; and the page goes on
  // keeping what the app holds.
  function stillNow(modal, state) {
    if (!restingNow(modal, state)) return;
    const item = state.item;
    if (item && item.isConnected && item.dataset.file === state.file && !item.classList.contains('waiting') && state.toldStill !== item) {
      state.toldStill = item;
      tell(modal, 'still');
    }
    trimKept(modal, state);
    stageBeside(modal, state);
    keepNext(modal, state);
  }
  // The track held where it is drawn, its movement stopped there; how far
  // it is moved.
  function holdTrack(modal, state) {
    const track = trackOf(modal);
    if (!track) return 0;
    const x = drawnX(track);
    const run = state.slideRun;
    state.slideRun = null;
    if (run) run.cancel();
    track.style.transform = x ? `translateX(${x}px)` : '';
    return x;
  }
  // The track moved from where it is drawn to where the file stepped to is
  // in the middle, on the glide spring's curve, and at rest there.
  function moveTrack(modal, state, ms) {
    const track = trackOf(modal);
    const from = holdTrack(modal, state);
    const to = -state.to;
    if (!track || reduced() || Math.abs(from - to) < 0.5) { landTrack(modal, state); return; }
    const run = startAnimation(track, [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
      { duration: ms, easing: spring('glide').easing, fill: 'forwards' });
    track.style.transform = '';
    state.slideRun = run;
    after(run, ms, () => { if (state.slideRun === run) landTrack(modal, state); });
  }
  // The track at rest where it was going: put back at its place, and
  // everything in it moved by as much the other way, in one go, so that
  // nothing is drawn anywhere else. What is out of sight goes.
  function landTrack(modal, state) {
    const track = trackOf(modal);
    const run = state.slideRun;
    state.slideRun = null;
    if (run) run.cancel();
    if (track) track.style.transform = '';
    const to = state.to;
    state.to = 0;
    const D = slideDistance();
    const layer = ghostLayer(modal);
    if (layer) {
      [...layer.children].forEach(kept => {
        const at = atOf(kept) - to;
        if (Math.abs(at) >= D - 1 && !stagedBeside(modal, state, kept, at)) retire(modal, kept); else placeAt(kept, at);
      });
      // The window changed size while it moved: what was placed by the old
      // width goes (a decoded picture back to be kept), and is staged again.
      if (state.restage) [...layer.children].filter(kept => Math.abs(atOf(kept)) >= 1).forEach(kept => retire(modal, kept));
    }
    state.restage = false;
    const item = currentItem(modal);
    if (item) {
      if (item.dataset.file === state.file) placeAt(item, atOf(item) - to);
      else { item.classList.add('waiting'); placeAt(item, 0); }
    }
    settled(modal, state);
    // Rust has not drawn the file stepped to: if it never does (a step it
    // did not take), what it shows is shown again.
    if (item && item.dataset.file !== state.file) {
      const file = state.file;
      setTimeout(() => {
        const now = currentItem(modal);
        if (state.file !== file || state.slideRun || !now || now.dataset.file === file || !modal.classList.contains('on')) return;
        state.file = now.dataset.file;
        state.asked = [];
        clearGhosts(modal);
        placeAt(now, 0);
        if (now.duiReady) takeOver(modal, now); else now.classList.add('waiting');
      }, 2500);
    }
  }
  // A step still on its way lands at once.
  function endSlide(modal, state) {
    if (state.slideRun || state.to) landTrack(modal, state);
  }
  // Whether the track moves, or a finger holds it.
  const trackMoving = (modal, state) => !!state.slideRun || !!state.to || drawnX(trackOf(modal) || modal) !== 0;
  // Steps to the next file (`dir` 1) or the one before (-1), from where the
  // track is drawn: still, part way through a step (they add up), or under
  // a finger (`touch`), which takes the rest of its way in up to 340 ms,
  // where ← and → take 260 ms. Both on the glide spring's curve, as a
  // large surface moves (5.3). With one file there is nothing to step to:
  // a key nudges it and it comes back.
  function slide(modal, dir, touch = false) {
    const state = modals.get(modal);
    if (!state) return;
    abandonKeeping(modal, state);
    previewStep = dir;
    const track = trackOf(modal);
    if (!track) return;
    if (!severalOn(modal)) {
      if (!touch && !reduced() && !state.slideRun) {
        const run = startAnimation(track, [{ transform: 'none' }, { transform: `translateX(${-dir * 24}px)` }, { transform: 'none' }], { duration: 300, easing: tokens.standard });
        state.slideRun = run;
        after(run, 300, () => { if (state.slideRun === run) landTrack(modal, state); });
      }
      return;
    }
    const file = fileFrom(modal, state.file, dir);
    tell(modal, dir > 0 ? 'next' : 'previous');
    state.asked.push(file);
    state.file = file;
    const from = drawnX(track);
    const D = slideDistance();
    state.to += dir * D;
    standAt(modal, file, state.to);
    const way = Math.abs(-state.to - from);
    moveTrack(modal, state, touch ? Math.round(Math.max(180, Math.min(340, (340 * way) / D))) : 260);
  }
  // Let go of short of a step: the track goes back to the file it was
  // going to (on the glide spring's curve over 300 ms), and the one
  // beside it, out of sight.
  function slideBack(modal) {
    const state = modals.get(modal);
    if (state) moveTrack(modal, state, 300);
  }
  // Whether an item can be drawn whole now: a picture decoded, or nothing
  // to wait for. A picture's `load` comes before it is decoded: drawn
  // then, the web view decodes it as it draws, and the page waits for that.
  function whenReady(item, then) {
    let done = false;
    const once = () => { if (!done) { done = true; then(); } };
    const picture = item.querySelector('img');
    if (!picture) { once(); return; }
    // A decode that never ends leaves the thumbnail up no longer than 4 s:
    // the picture is drawn then, decoded or not.
    if (picture.decode) {
      picture.decode().then(() => { picture.duiDecoded = true; once(); }, once);
      const waited = () => { if (done || !item.isConnected) return; if (picture.complete) once(); else setTimeout(waited, DECODE_WAIT_MS); };
      setTimeout(waited, DECODE_WAIT_MS);
      return;
    }
    if (picture.complete) { once(); return; }
    picture.addEventListener('load', once, { once: true });
    picture.addEventListener('error', once, { once: true });
  }
  // The box a picture is drawn in: inside its element's box when it is
  // contained (a stand-in), or the element's box.
  function drawnBox(picture) {
    const box = picture.getBoundingClientRect();
    if (getComputedStyle(picture).objectFit !== 'contain' || !picture.naturalWidth || !picture.naturalHeight) return box;
    const k = Math.min(box.width / picture.naturalWidth, box.height / picture.naturalHeight);
    const w = picture.naturalWidth * k, h = picture.naturalHeight * k;
    return { left: box.left + (box.width - w) / 2, top: box.top + (box.height - h) / 2, width: w, height: h };
  }
  // Asks for the file's picture, unless Rust left that to the script
  // (`data-dui-src`, a large one) and something moves: the track, a finger
  // holding it, or the preview opening. Then it is asked for once nothing
  // does (`duiLater`). The web view takes a picture's bytes on its main
  // thread in one piece, and on the desktop drew no frame meanwhile. Once
  // it is decoded, the item can be drawn.
  // A picture the page keeps decoded for the same address is not asked
  // for at all: it takes this one's place (`adoptKept`). A small one
  // (`data-dui-small`) is asked for at once, moving or not.
  function load(modal, state, item) {
    const picture = item.querySelector('img[data-dui-src]');
    if (picture && !picture.getAttribute('src')) {
      const kept = decodedFor(modal, picture.dataset.duiSrc);
      if (kept) {
        item.duiKeep = kept;
        item.duiLater = false;
        item.duiReady = true;
        revealItem(modal, state);
        return;
      }
      if (!picture.hasAttribute('data-dui-small') && (trackMoving(modal, state) || unfinished(state.run))) { item.duiLater = true; return; }
      picture.src = picture.dataset.duiSrc;
    }
    item.duiLater = false;
    whenReady(item, () => {
      if (state.item !== item) return;
      item.duiReady = true;
      revealItem(modal, state);
    });
  }
  // What waited for nothing to move.
  function settled(modal, state) {
    const item = state.item;
    // Closed: Rust has let go of the file's bytes, and nothing is asked for.
    if (!item || !item.isConnected || !modal.classList.contains('on')) return;
    if (item.duiLater) load(modal, state, item); else revealItem(modal, state);
    stillNow(modal, state);
  }
  const DECODE_WAIT_MS = 4000;
  const KEEP_DECODE_WAIT_MS = 15000;
  const largePicture = item => {
    const picture = item.querySelector('img[data-dui-zoom]');
    return !!picture && picture.naturalWidth * picture.naturalHeight > LARGE_PICTURE;
  };
  // Rust's item for the file shown, once it can be drawn whole, takes the
  // place of what stands in for it: at once while it is small, a large
  // picture once nothing moves.
  function revealItem(modal, state) {
    const item = state.item;
    if (!item || !item.isConnected || !item.classList.contains('waiting') || !item.duiReady) return;
    if (item.dataset.file !== state.file || !modal.classList.contains('on')) return;
    if (item.duiKeep) {
      // The picture kept stands in for it, sharp, until nothing moves.
      if (trackMoving(modal, state) || unfinished(state.run)) return;
      if (!adoptKept(item)) {
        item.duiReady = false;
        load(modal, state, item);
        return;
      }
      item.duiAdopted = true;
    } else if (largePicture(item) && (trackMoving(modal, state) || unfinished(state.run))) return;
    takeOver(modal, item);
    stillNow(modal, state);
  }
  // The file takes the place of what stood in for it, where it is along
  // the track: it fades in over it (160 ms, standard), which stays drawn
  // under it until it has, and then fades (80 ms). Nothing moves, and nothing
  // changes size: the thumbnail stands in at the picture's size (as large
  // as fits both ways, or its own size where the thumbnail is). What is
  // drawn in another box (a picture smaller than the stage and larger
  // than a thumbnail, what stands in for a file that is not a picture)
  // fades out as it comes, rather than be left around it. The same
  // thumbnail, read as the file is (Rust's stand-in while it reads), shows
  // at once. A file in place of one removed comes in 48 px from the side
  // it was stepped to (280 ms, enter).
  function takeOver(modal, item) {
    const layer = ghostLayer(modal);
    const at = atOf(item);
    const stands = layer ? [...layer.children].filter(kept => kept.dataset.file === item.dataset.file && Math.abs(atOf(kept) - at) < 1) : [];
    const to = item.querySelector('img');
    // Rust's thumbnail is not put over the file itself, still drawn there
    // (stepped back to before it had gone): the file comes in its place.
    if (to && to.classList.contains('dui-pv-standin') && stands.some(stand => stand.querySelector('img[data-dui-zoom]'))) return;
    item.classList.remove('waiting');
    if (item.duiEnter) {
      item.duiEnter = false;
      stands.forEach(stand => stand.remove());
      if (reduced()) { startAnimation(item, [{ opacity: 0.6 }, { opacity: 1 }], { duration: tokens.reducedMs + 30, easing: tokens.standard }); return; }
      startAnimation(item, [{ opacity: 0, transform: `translateX(${at + previewStep * 48}px)` }, { opacity: 1, transform: at ? `translateX(${at}px)` : 'none' }],
        { duration: 280, easing: tokens.enter });
      return;
    }
    const adopted = !!item.duiAdopted;
    item.duiAdopted = false;
    if (!stands.length) {
      // A picture kept was drawn already, there: nothing changes.
      if (!adopted && (!to || !to.classList.contains('dui-pv-standin'))) startAnimation(item, [{ opacity: 0.6 }, { opacity: 1 }], { duration: reduced() ? tokens.reducedMs : 160, easing: tokens.standard });
      return;
    }
    if (to && to.classList.contains('dui-pv-standin')) { stands.forEach(stand => stand.remove()); return; }
    const ms = reduced() ? tokens.reducedMs : 160;
    startAnimation(item, [{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: tokens.standard });
    const box = to && drawnBox(to);
    // One in the same box goes once the file covers it, in 80 ms: its blur
    // reaches a little past the box, and would go at once.
    const last = reduced() ? 0 : 80;
    stands.forEach(stand => {
      const from = stand.querySelector('img');
      const other = from && box && drawnBox(from);
      const same = other && Math.abs(other.width - box.width) <= 2 && Math.abs(other.height - box.height) <= 2;
      const timing = same ? { duration: last, delay: ms } : { duration: ms };
      const run = startAnimation(stand, [{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: tokens.standard, fill: 'forwards' });
      after(run, same ? ms + last : ms, () => stand.remove());
    });
  }
  // A new item on the stage: the file stepped to (or one stepped through),
  // the same file read, or the next file in place of one removed.
  function previewItemChanged(modal, state) {
    const item = currentItem(modal);
    if (!item || item === state.item) return;
    const was = state.item;
    state.item = item;
    const file = item.dataset.file;
    if (!modal.classList.contains('on')) {
      endSlide(modal, state);
      clearGhosts(modal);
      state.file = file;
      state.asked = [];
      return;
    }
    // Rust at a file a step went to, or through.
    const asked = state.asked.indexOf(file);
    if (asked >= 0) state.asked.splice(0, asked + 1);
    // Not stepped to, not the file shown, and not the file Rust showed
    // already (read again, as a picture is after its thumbnail).
    const replaced = asked < 0 && file !== state.file && !(was && was.dataset.file === file);
    if (replaced) {
      // Another file in place of the one shown, which was removed.
      endSlide(modal, state);
      clearGhosts(modal);
      state.file = file;
      state.asked = [];
      item.duiEnter = true;
    } else if (was && !was.classList.contains('waiting')) {
      // What was shown stays drawn where it is along the track: as it
      // slides away (until the track rests), or standing in for the same
      // file read again.
      toGhost(modal, was);
    }
    placeAt(item, file === state.file ? state.to : 0);
    item.classList.add('waiting');
    // The thumbnail Rust shows while it reads a picture stands in at the
    // picture's size, as the deck's copy of it does.
    item.querySelectorAll('img.dui-pv-standin').forEach(img => ownSize(modal, img));
    load(modal, state, item);
  }

  // ---- Android: the preview's gestures (6.16) ----------------------------
  // One finger: a swipe down closes, a swipe sideways steps, a tap on the
  // backdrop hides and shows the controls; on a zoomed picture it moves
  // the picture instead, with a give at its edges and a coast when let go
  // of moving, and never steps or closes. Two taps zoom about the point
  // tapped and back. Two fingers zoom a picture about the point between
  // them, following them, with a give past 1× and 4× that it settles
  // back from. Anywhere on the preview but its buttons. Touch events, as
  // the web view takes a drag of pointer events for its own scrolling. On
  // text or a PDF, which scroll, a finger moving up or down scrolls them,
  // and only one moving sideways is a swipe: otherwise a PDF that fills
  // the screen could not be left.
  //
  // A touch keeps going to the element it began on, even once that element
  // is taken out of the page, and then no longer reaches the document: a
  // picture's stand-in replaced by the picture as a finger moves. So the
  // gesture listens on that element as well, and each touch event is taken
  // once, wherever it is heard first. A finger sideways moves the track,
  // and with it whatever is in it, so that a file Rust draws in the place
  // of its stand-in as the finger moves is where the stand-in was: both
  // had jumped to the middle for a moment (#336).
  let gesture = null, previewGestured = false, lastTap = null;
  const onceOnly = event => { if (event.__duiPreview) return false; event.__duiPreview = true; return true; };
  const midpoint = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  const apart = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  function followTouch(target) {
    const stop = () => {
      target.removeEventListener('touchmove', movePreviewSwipe);
      target.removeEventListener('touchend', ended);
      target.removeEventListener('touchcancel', ended);
    };
    const ended = event => { endPreviewSwipe(event); if (!event.touches || !event.touches.length) stop(); };
    target.addEventListener('touchmove', movePreviewSwipe, { passive: true });
    target.addEventListener('touchend', ended, { passive: true });
    target.addEventListener('touchcancel', ended, { passive: true });
  }
  // A file taken while it moved (`holdTrack`, `drag.taken`) and then not
  // dragged sideways (a scroll took the finger, a second finger came, or
  // it went up or down) slides back from where it was taken, the file
  // beside it with it: otherwise it stayed off its place.
  function putBack(drag) {
    if (!drag || !drag.taken) return;
    drag.taken = false;
    slideBack(drag.modal);
  }
  // A drag begun and not finished is let go of where it is: back to rest.
  function dropDrag(drag) {
    if (drag && !drag.mode) putBack(drag);
    if (!drag || !drag.mode) return;
    const scrim = drag.modal.querySelector('.dui-pv-scrim');
    if (scrim) scrim.style.opacity = '';
    if (drag.mode === 'x') { slideBack(drag.modal); return; }
    const track = trackOf(drag.modal);
    if (!track) return;
    const pop = spring('pop');
    startAnimation(track, [{ transform: track.style.transform || 'none' }, { transform: 'none' }], { duration: pop.ms, easing: pop.easing });
    track.style.transform = '';
  }
  document.addEventListener('touchstart', event => {
    const modal = event.target.closest && event.target.closest('[data-dui-modal="preview"].on');
    if (!modal) return;
    const watched = modals.get(modal);
    if (watched) abandonKeeping(modal, watched);
    // A tap after a swipe is a tap again.
    previewGestured = false;
    followTouch(event.target);
    const picture = currentPicture(modal);
    if (event.touches.length >= 2) {
      if (gesture && !gesture.pinch) dropDrag(gesture);
      if (!picture || event.touches.length > 2) {
        // A third finger ends a pinch or a move where it was: the picture
        // settles within its limits and edges, as if let go of.
        const held = gesture && (gesture.pinch || gesture.pan) ? gesture : null;
        if (held) settleView(held.picture, geometryOf(held.picture), held.at ? held.at.x : undefined, held.at ? held.at.y : undefined);
        gesture = { spent: true, modal, picture: held ? held.picture : null };
        return;
      }
      const [a, b] = event.touches;
      gesture = { pinch: true, modal, picture, d0: apart(a, b), m0: midpoint(a, b), from: holdView(picture), g: geometryOf(picture) };
      gesture.at = gesture.m0;
      return;
    }
    if (event.touches.length !== 1 || event.target.closest('button, video, .dui-pv-audio')) { gesture = null; return; }
    const touch = event.touches[0];
    const samples = [{ t: event.timeStamp, x: touch.clientX, y: touch.clientY }];
    // A finger on a zoomed picture, or anywhere while one is zoomed, holds
    // it, catching it if it still coasts.
    if (picture) holdView(picture);
    if (picture && zoomedIn(picture)) {
      gesture = { pan: true, modal, picture, x: touch.clientX, y: touch.clientY, from: pictureView(picture), g: geometryOf(picture), samples, moved: false };
      return;
    }
    // A finger on the file while it still moves, sliding back or coming in
    // from a step, takes it from where it is drawn, and with it what is
    // beside it: the whole track.
    const state = modals.get(modal);
    const base = state ? holdTrack(modal, state) : 0;
    const taken = !!base || !!(state && state.to);
    gesture = { x: touch.clientX, y: touch.clientY, mode: null, d: 0, base, taken, shown: base, modal, samples,
      scrolls: !!event.target.closest('[data-dui-scroll]') };
  }, { passive: true });
  function movePreviewSwipe(event) {
    if (!onceOnly(event)) return;
    const drag = gesture;
    if (!drag || drag.spent) return;
    if (drag.pinch) {
      if (event.touches.length < 2) return;
      const [a, b] = event.touches;
      const at = midpoint(a, b), s = (drag.from.s * apart(a, b)) / drag.d0;
      const moved = { s: drag.from.s, x: drag.from.x + at.x - drag.m0.x, y: drag.from.y + at.y - drag.m0.y };
      const asked = previewMaths.zoomAbout(moved, s, at.x, at.y, drag.g);
      const drawn = previewMaths.zoomAbout(asked, previewMaths.softScale(s), at.x, at.y, drag.g);
      drag.at = at;
      setView(drag.picture, previewMaths.held(drawn, drag.g));
      stats.moves += 1;
      return;
    }
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    drag.samples.push({ t: event.timeStamp, x: touch.clientX, y: touch.clientY });
    if (drag.samples.length > 12) drag.samples.shift();
    const dx = touch.clientX - drag.x, dy = touch.clientY - drag.y;
    if (drag.pan) {
      if (Math.hypot(dx, dy) > 8) drag.moved = true;
      if (!drag.moved) return;
      setView(drag.picture, previewMaths.held({ s: drag.from.s, x: drag.from.x + dx, y: drag.from.y + dy }, drag.g));
      stats.moves += 1;
      return;
    }
    if (!drag.mode && Math.hypot(dx, dy) > 8) drag.mode = Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
    // A file taken as it moved and then moved up or down goes back in
    // place, and the finger does nothing more: neither scrolls it (the
    // scroll it starts is its own) nor closes the preview.
    if (drag.mode === 'y' && drag.taken) {
      putBack(drag);
      gesture = drag.scrolls ? null : { spent: true, modal: drag.modal };
      return;
    }
    // Up or down on what scrolls is its own scrolling.
    if (drag.mode === 'y' && drag.scrolls) { gesture = null; return; }
    const track = trackOf(drag.modal), state = modals.get(drag.modal);
    if (!drag.mode || !track || !state) return;
    stats.moves += 1;
    if (drag.mode === 'y') {
      // Down: the file (or what stands in for it) goes with the finger,
      // smaller, and the backdrop fades.
      const d = Math.max(0, dy);
      track.style.transform = `translateY(${d}px) scale(${1 - Math.min(d, 300) / 1200})`;
      const scrim = drag.modal.querySelector('.dui-pv-scrim');
      if (scrim) scrim.style.opacity = String(1 - Math.min(d, 300) / 400);
      drag.d = dy;
      return;
    }
    // Sideways: the file follows the finger, from where it was drawn when
    // the finger took it, and the one it would step to comes into sight
    // beside it. With nothing to step to it gives, less and less.
    const stage = stageOf(drag.modal);
    const width = stage ? stage.clientWidth : innerWidth;
    const several = severalOn(drag.modal);
    const shown = drag.base + (several ? dx : previewMaths.rubber(dx, width));
    track.style.transform = `translateX(${shown}px)`;
    drag.shown = shown;
    // How far the file stepped to is off its place.
    const off = shown + state.to;
    drag.d = off;
    if (!several || !off) return;
    const side = off < 0 ? 1 : -1;
    standAt(drag.modal, fileFrom(drag.modal, state.file, side), state.to + side * slideDistance());
  }
  document.addEventListener('touchmove', movePreviewSwipe, { passive: true });
  // A tap: the second within 320 ms and 30 px of the first is a double tap,
  // which zooms a picture about the point tapped, or back.
  function tapped(modal, x, y, t) {
    const near = lastTap && t - lastTap.t < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30;
    lastTap = near ? null : { x, y, t };
    if (!near) return;
    const picture = currentPicture(modal);
    if (!picture) return;
    const box = picture.getBoundingClientRect();
    const on = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    if (zoomedIn(picture) || on) toggleZoom(picture, x, y);
  }
  function endPreviewSwipe(event) {
    if (!onceOnly(event)) return;
    const drag = gesture;
    if (!drag) return;
    // A pinch or a pan let go of: what is staged beside the file shown,
    // taken back if the phone was turned meanwhile, is staged again.
    if (drag.pinch || drag.pan || drag.spent) {
      setTimeout(() => {
        const state = modals.get(drag.modal);
        if (state && !gesture) stillNow(drag.modal, state);
      }, 0);
    }
    const cancelled = event.type === 'touchcancel';
    if (drag.spent) {
      if (!event.touches || !event.touches.length) {
        gesture = null;
        // Settled already as it was ended, unless that has finished.
        if (drag.picture && !viewRuns.has(drag.picture)) settleView(drag.picture, geometryOf(drag.picture));
      }
      previewGestured = true;
      return;
    }
    if (drag.pinch) {
      // Judged as the first finger lifts: the second is not left to pan.
      gesture = event.touches && event.touches.length ? { spent: true, modal: drag.modal } : null;
      previewGestured = true;
      lastTap = null;
      settleView(drag.picture, geometryOf(drag.picture), drag.at.x, drag.at.y);
      return;
    }
    if (event.touches && event.touches.length) return;
    gesture = null;
    const touch = event.changedTouches && event.changedTouches[0];
    if (drag.pan) {
      previewGestured = drag.moved;
      if (!drag.moved) { if (touch && !cancelled) tapped(drag.modal, touch.clientX, touch.clientY, event.timeStamp); return; }
      lastTap = null;
      if (cancelled) { settleView(drag.picture, geometryOf(drag.picture)); return; }
      coastView(drag.picture, geometryOf(drag.picture), previewMaths.speed(drag.samples, event.timeStamp));
      return;
    }
    const { mode, d, modal } = drag;
    const track = trackOf(modal), state = modals.get(modal);
    previewGestured = !!mode;
    if (!mode) {
      // A file taken while it moved and let go of without moving slides
      // back from there. A large picture held back while the finger was
      // down is drawn now.
      if (drag.taken) slideBack(modal);
      else if (state) settled(modal, state);
      if (touch && !cancelled) tapped(modal, touch.clientX, touch.clientY, event.timeStamp);
      return;
    }
    lastTap = null;
    const scrim = modal.querySelector('.dui-pv-scrim');
    const scrimAt = scrim && scrim.style.opacity !== '' ? parseFloat(scrim.style.opacity) : null;
    if (track && !cancelled && mode === 'y' && d > 110) {
      // It fades on from where the finger left the backdrop, which stays
      // there until the closing takes it (or comes back, if it does not).
      if (scrimAt !== null) modal.duiScrimAt = scrimAt;
      tell(modal, 'dismiss');
      setTimeout(() => { track.style.transform = ''; if (scrim) scrim.style.opacity = ''; }, 400);
      return;
    }
    if (!track) { if (scrim) scrim.style.opacity = ''; return; }
    if (mode === 'x') {
      const stage = stageOf(modal);
      const width = stage ? stage.clientWidth : innerWidth;
      const v = previewMaths.speed(drag.samples, event.timeStamp).x;
      const dir = cancelled ? 0 : previewMaths.stepOf(d, v, width, severalOn(modal));
      if (dir) slide(modal, dir, true);
      else slideBack(modal);
      return;
    }
    dropDrag(drag);
  }
  document.addEventListener('touchend', endPreviewSwipe, { passive: true });
  document.addEventListener('touchcancel', endPreviewSwipe, { passive: true });

  // ---- A sound in the preview (section 6.16) -------------------------------
  // `[data-dui-audio]` holds the sound's address: the clay button plays and
  // pauses it, the bars are the sound's shape and fill with clay as it
  // plays, a press on them seeks, and the time is under them. The shape is
  // read from the sound itself; one the web view cannot read is drawn
  // flat, and still plays.
  const BARS = 46;
  const clock = seconds => {
    const whole = Math.max(0, Math.floor(seconds || 0));
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  };
  function soundShape(address) {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return Promise.resolve(null);
    return fetch(address).then(answer => answer.arrayBuffer()).then(bytes => {
      const context = new Context();
      return context.decodeAudioData(bytes).then(sound => {
        context.close();
        const data = sound.getChannelData(0), step = Math.max(1, Math.floor(data.length / BARS));
        const peaks = [];
        for (let bar = 0; bar < BARS; bar++) {
          let peak = 0;
          for (let at = bar * step; at < Math.min(data.length, (bar + 1) * step); at += 16) peak = Math.max(peak, Math.abs(data[at]));
          peaks.push(peak);
        }
        const most = Math.max(...peaks, 0.001);
        return peaks.map(peak => 14 + 86 * (peak / most));
      });
    }).catch(() => null);
  }
  function watchSound(card) {
    if (card._duiSound) return;
    const sound = new Audio(card.dataset.duiAudio);
    sound.preload = 'auto';
    card._duiSound = sound;
    const wave = card.querySelector('.dui-pv-wave'), time = card.querySelector('.dui-pv-time');
    const button = card.querySelector('.dui-pv-play');
    const draw = heights => {
      wave.replaceChildren(...heights.map(height => { const bar = document.createElement('i'); bar.style.height = height + '%'; return bar; }));
    };
    draw(new Array(BARS).fill(30));
    soundShape(card.dataset.duiAudio).then(heights => { if (heights && card.isConnected) draw(heights); });
    const show = () => {
      const done = sound.duration ? sound.currentTime / sound.duration : 0;
      const filled = Math.round(done * BARS);
      [...wave.children].forEach((bar, index) => bar.classList.toggle('done', index < filled));
      time.textContent = sound.duration && isFinite(sound.duration) ? `${clock(sound.currentTime)} / ${clock(sound.duration)}` : clock(sound.currentTime);
    };
    const playing = on => {
      card.classList.toggle('playing', on);
      button.setAttribute('aria-label', on ? 'Pause' : 'Play');
      button.dataset.tip = on ? 'Pause' : 'Play';
    };
    sound.addEventListener('timeupdate', show);
    sound.addEventListener('loadedmetadata', show);
    sound.addEventListener('play', () => playing(true));
    sound.addEventListener('pause', () => playing(false));
    sound.addEventListener('ended', () => { playing(false); sound.currentTime = 0; show(); });
    button.addEventListener('click', () => { if (sound.paused) sound.play().catch(() => {}); else sound.pause(); });
    wave.addEventListener('click', event => {
      if (!sound.duration || !isFinite(sound.duration)) return;
      const box = wave.getBoundingClientRect();
      sound.currentTime = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * sound.duration;
      show();
    });
  }
  function forgetSound(card) {
    const sound = card._duiSound;
    if (!sound) return;
    sound.pause();
    sound.removeAttribute('src');
    sound.load();
    card._duiSound = null;
  }

  // ---- A PDF's pages, by the bundled renderer (sections 6.16, 11) ---------
  // `[data-dui-pdf]` holds a PDF's address. PDF.js is loaded from the
  // folder the app bundles it in the first time a PDF is shown. Each page
  // is a canvas as wide as the column allows, drawn when it comes near
  // sight; the PDF's own scripts never run.
  let pdfjs = null;
  function loadPdfJs() {
    if (!pdfjs) {
      const folder = new URL((tokens.pdfjs || '/assets/pdfjs').replace(/\/?$/, '/'), location.href);
      pdfjs = import(new URL('pdf.min.mjs', folder).href).then(library => {
        library.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', folder).href;
        return { library, folder };
      });
      pdfjs.catch(() => { pdfjs = null; });
    }
    return pdfjs;
  }
  function pdfFailed(holder, why) {
    holder.replaceChildren();
    const said = document.createElement('p');
    said.className = 'dui-pv-pdf-failed';
    said.textContent = 'The pages could not be drawn. Open it in another app to see them.';
    said.title = String(why || '');
    holder.append(said);
  }
  function watchPdf(holder) {
    if (holder._duiPdf) return;
    const state = { task: null, observer: null, gone: false };
    holder._duiPdf = state;
    loadPdfJs().then(({ library, folder }) => {
      if (state.gone) return null;
      state.task = library.getDocument({
        url: holder.dataset.duiPdf,
        cMapUrl: new URL('cmaps/', folder).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('standard_fonts/', folder).href,
        wasmUrl: new URL('wasm/', folder).href,
        enableXfa: false,
      });
      return state.task.promise;
    }).then(pdf => {
      if (!pdf || state.gone) return;
      const width = Math.min(holder.clientWidth || 760, 900);
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      state.observer = new IntersectionObserver(entries => entries.forEach(entry => {
        if (!entry.isIntersecting || entry.target._duiDrawn) return;
        entry.target._duiDrawn = true;
        const number = Number(entry.target.dataset.page);
        pdf.getPage(number).then(page => {
          if (state.gone) return;
          const unscaled = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / unscaled.width) * ratio });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          entry.target.append(canvas);
          return page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        }).catch(() => { entry.target._duiDrawn = false; });
      }), { root: holder.closest('[data-dui-scroll]'), rootMargin: '600px 0px' });
      // Every page has its place at once, as large as its first page
      // says, so the scrollbar is right from the start.
      return pdf.getPage(1).then(first => {
        const box = first.getViewport({ scale: 1 });
        const height = (width / box.width) * box.height;
        for (let number = 1; number <= pdf.numPages; number++) {
          const page = document.createElement('div');
          page.className = 'dui-pv-page';
          page.dataset.page = String(number);
          page.style.width = width + 'px';
          page.style.minHeight = height + 'px';
          page.setAttribute('aria-label', `Page ${number} of ${pdf.numPages}`);
          holder.append(page);
          state.observer.observe(page);
        }
      });
    }).catch(error => { if (!state.gone) pdfFailed(holder, error); });
  }
  function forgetPdf(holder) {
    const state = holder._duiPdf;
    if (!state) return;
    state.gone = true;
    if (state.observer) state.observer.disconnect();
    if (state.task) state.task.destroy();
    holder._duiPdf = null;
  }

  // ---- Quick capture (sections 5.5 and 7.2) --------------------------------
  // The desktop's quick capture is a small window of its own, kept ready
  // and shown by the hotkey. Its box (`data-dui-capture`) is made afresh
  // each time it opens, and comes into focus: from 97% and 10 px up,
  // blurred 10 px, to sharp (snap; the blur on enter, 260 ms; the mockup's
  // fade in, 280 ms). Put away, Rust sets the attribute to how it goes:
  //
  // - `tray`: the box shrinks to its grain (`data-dui-grain`) over 600 ms
  //   while Rust carries the window to the tray icon, across quickly and
  //   down slowly then fast, so that the path curves; where it lands a
  //   ring pulses once.
  // - `fall`: the same grain, which falls and fades where the window was,
  //   where the tray's place cannot be known.
  // - `fade`: nothing was written; it fades (280 ms, standard).
  //
  // The script says `away` as the box begins to shrink, which is when Rust
  // starts moving the window, and `gone` when it has finished, when Rust
  // hides the window. With reduced motion the box only fades, and says no
  // `away`, so the window does not move. Each box has an ID of its own
  // for these, and one removed from the page (a new box opened while it
  // left) says nothing more.
  const CAPTURE_MS = 600, CAPTURE_DOWN = 'cubic-bezier(.6,0,.9,.45)';
  function captureOpened(box) {
    if (reduced()) {
      startAnimation(box, [{ opacity: 0 }, { opacity: 1 }], { duration: tokens.reducedMs });
      return;
    }
    const snap = spring('snap');
    startAnimation(box, [{ transform: 'translateY(-10px) scale(.97)' }, { transform: 'none' }], { duration: snap.ms, easing: snap.easing });
    startAnimation(box, [{ filter: 'blur(10px)' }, { filter: 'blur(0)' }], { duration: 260, easing: tokens.enter });
    startAnimation(box, [{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: tokens.standard });
  }
  function captureLeft(box, how) {
    if (box._duiLeaving) return;
    box._duiLeaving = true;
    box.getAnimations().forEach(run => run.cancel());
    // A box replaced by a new one while it left is gone from the page:
    // it says nothing more, and draws no ring.
    const gone = () => { if (box.isConnected) tell(box, 'gone'); };
    if (how === 'fade' || reduced()) {
      const ms = reduced() ? tokens.reducedMs : 280;
      after(startAnimation(box, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: tokens.standard, fill: 'forwards' }), ms, gone);
      return;
    }
    tell(box, 'away');
    const grain = box.dataset.duiGrain || 'hsl(32 46% 60%)';
    const width = box.offsetWidth || 1, height = box.offsetHeight || 1;
    // Its words go first; the box closes into a round of the grain's shade.
    [...box.children].forEach(child => startAnimation(child, [{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: tokens.exit, fill: 'forwards' }));
    const end = how === 'fall' ? [{ opacity: 1, offset: 0.45 }, { opacity: 0 }] : [{ opacity: 1 }];
    const last = end[end.length - 1];
    Object.assign(last, { transform: `scale(${12 / width}, ${12 / height})`, borderRadius: '50%', backgroundColor: grain, boxShadow: 'none' });
    const shrink = startAnimation(box, [{ transform: 'none', opacity: 1, borderRadius: '16px', backgroundColor: getComputedStyle(box).backgroundColor }].concat(end),
      { duration: CAPTURE_MS, easing: CAPTURE_DOWN, fill: 'forwards' });
    after(shrink, CAPTURE_MS, () => {
      if (how !== 'tray' || !box.isConnected) return gone();
      // The tray icon pulses once as the grain lands on it.
      const place = box.getBoundingClientRect();
      const ring = document.createElement('i');
      ring.className = 'dui-capture-pulse';
      Object.assign(ring.style, { left: place.left + place.width / 2 + 'px', top: place.top + place.height / 2 + 'px' });
      document.body.append(ring);
      after(startAnimation(ring, [{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(2.6)', opacity: 0 }],
        { duration: 560, easing: tokens.enter, fill: 'forwards' }), 560, () => { ring.remove(); gone(); });
    });
  }
  function watchCapture(box) {
    if (box._duiCapture) return;
    box._duiCapture = new MutationObserver(() => {
      const how = box.dataset.duiCapture;
      if (how && how !== 'open') captureLeft(box, how);
    });
    box._duiCapture.observe(box, { attributes: true, attributeFilter: ['data-dui-capture'] });
    if (box.dataset.duiCapture === 'open') captureOpened(box);
    else captureLeft(box, box.dataset.duiCapture);
  }
  function forgetCapture(box) {
    if (box._duiCapture) box._duiCapture.disconnect();
    box._duiCapture = null;
  }

  // ---- Voice (sections 5.5 and 6.18) --------------------------------------
  // The mic (`data-dui-mic`) is one gesture everywhere, followed here from
  // the press to the release. The press says `listen` at once, so that the
  // first word is heard. Then: let go within 280 ms, a tap, says `lock`
  // (hands-free, until ✓ or ✕), as does sliding 60 px up while held;
  // sliding 90 px to the left says `throw`; letting go after holding says
  // `keep`. A press taken away by the system is thrown away. A click from
  // the keyboard is a tap. The mockup's numbers.
  const HOLD_MS = 280, LOCK_PX = 60, THROW_PX = 90;
  let talk = null;
  const micOf = event => (event.target.closest ? event.target.closest('[data-dui-mic]') : null);
  function endTalk(kind) {
    const was = talk;
    talk = null;
    if (!was) return;
    was.mic.classList.remove('held');
    if (kind) tell(was.mic, kind);
  }
  document.addEventListener('pointerdown', event => {
    const mic = micOf(event);
    if (!mic || event.button !== 0 || mic.disabled) return;
    event.preventDefault();
    hideTip();
    try { mic.setPointerCapture(event.pointerId); } catch (_) { /* gone already */ }
    talk = { mic, pointer: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
    mic.classList.add('held');
    tell(mic, 'listen');
  }, true);
  document.addEventListener('pointermove', event => {
    if (!talk || event.pointerId !== talk.pointer) return;
    const dx = event.clientX - talk.x, dy = event.clientY - talk.y;
    if (dy < -LOCK_PX) endTalk('lock');
    else if (dx < -THROW_PX) endTalk('throw');
  }, true);
  document.addEventListener('pointerup', event => {
    if (!talk || event.pointerId !== talk.pointer) return;
    endTalk(performance.now() - talk.at < HOLD_MS ? 'lock' : 'keep');
  }, true);
  document.addEventListener('pointercancel', event => {
    if (talk && event.pointerId === talk.pointer) endTalk('throw');
  }, true);
  document.addEventListener('click', event => {
    const mic = micOf(event);
    if (!mic) return;
    event.preventDefault();
    if (event.detail === 0 && !mic.disabled) tell(mic, 'lock');
  }, true);

  // While listening (`data-dui-voice="listening"`) a row of grains moves
  // with the voice, like sand on a drum: still in silence, most in the
  // middle, higher as it gets louder, from the level Rust gives
  // (`data-dui-level`), eased so that it does not flicker. A soft ring
  // around ✓ breathes with it. Reduced motion keeps the grains in a still
  // row, and only their strength changes. When Rust says how it ended:
  //
  // - `kept`: the row gathers into one grain in its middle (260 ms, exit),
  //   and the new note's row takes the grain from there to settle onto the
  //   pile, as a typed thought's does;
  // - `thrown`: the grains blow off to the left, blurring (260 ms, exit);
  // - `nothing`: nothing was heard, and the row shakes once (320 ms).
  //
  // Then it fades and says `gone`.
  function drawGrains(view, state) {
    const canvas = view.querySelector('.dui-voice-grains');
    const target = Math.min(1, Math.max(0, parseFloat(view.dataset.duiLevel) || 0));
    state.level += (target - state.level) * 0.2;
    if (canvas && canvas.clientWidth) {
      const dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const pen = canvas.getContext('2d');
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      pen.clearRect(0, 0, w, h);
      const count = Math.max(8, Math.floor(w / 10)), t = performance.now() / 1000, still = reduced();
      for (let index = 0; index < count; index++) {
        const middle = Math.sin(Math.PI * (index + 0.5) / count);
        const height = still ? 0 : state.level * middle * h * 0.4;
        const beat = Math.sin(t * 9 + index * 0.9) * 0.6 + Math.sin(t * 13.7 + index * 2.3) * 0.4;
        pen.globalAlpha = 0.45 + 0.55 * Math.min(1, state.level * middle * 1.6 + 0.15);
        pen.fillStyle = state.sand[index % state.sand.length];
        pen.beginPath();
        pen.arc(5 + index * (w - 10) / (count - 1), h / 2 + beat * height, 2.3 + state.level * middle * 1.4, 0, 7);
        pen.fill();
      }
    }
    const keep = view.querySelector('.dui-voice-keep');
    if (keep) keep.style.setProperty('--lvl', state.level.toFixed(3));
    if (!state.ended && view.isConnected) state.frame = requestAnimationFrame(() => drawGrains(view, state));
  }
  function voiceEnded(view, state, how) {
    if (state.ended) return;
    state.ended = true;
    cancelAnimationFrame(state.frame);
    const keep = view.querySelector('.dui-voice-keep');
    if (keep) keep.style.setProperty('--lvl', '0');
    const canvas = view.querySelector('.dui-voice-grains');
    const gone = () => { if (view.isConnected) tell(view, 'gone'); };
    const fadeOut = () => {
      const ms = reduced() ? tokens.reducedMs : 160;
      after(startAnimation(view, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: tokens.standard, fill: 'forwards' }), ms, gone);
    };
    if (how === 'kept' && canvas) {
      const box = canvas.getBoundingClientRect();
      gathering = { x: box.left + box.width / 2, y: box.top + box.height / 2, at: performance.now() };
    }
    if (reduced() || !canvas) return fadeOut();
    if (how === 'kept') {
      after(startAnimation(canvas, [{ transform: 'none', opacity: 1 }, { transform: 'scaleX(.03)', opacity: 0 }],
        { duration: 260, easing: tokens.exit, fill: 'forwards' }), 260, fadeOut);
    } else if (how === 'thrown') {
      after(startAnimation(canvas, [{ transform: 'none', opacity: 1, filter: 'blur(0)' }, { transform: 'translateX(-70px)', opacity: 0, filter: 'blur(5px)' }],
        { duration: 260, easing: tokens.exit, fill: 'forwards' }), 260, fadeOut);
    } else {
      after(startAnimation(view, [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }],
        { duration: 320, easing: 'ease-out' }), 320, fadeOut);
    }
  }
  function watchVoice(view) {
    if (view._duiVoice) return;
    const state = { level: 0, frame: 0, ended: false, sand: (view.dataset.duiSand || 'hsl(32 46% 60%)').split(';') };
    view._duiVoice = state;
    state.observer = new MutationObserver(() => {
      const how = view.dataset.duiVoice;
      if (how && how !== 'listening') voiceEnded(view, state, how);
    });
    state.observer.observe(view, { attributes: true, attributeFilter: ['data-dui-voice'] });
    if (view.dataset.duiVoice !== 'listening') voiceEnded(view, state, view.dataset.duiVoice);
    else state.frame = requestAnimationFrame(() => drawGrains(view, state));
  }
  function forgetVoice(view) {
    const state = view._duiVoice;
    if (!state) return;
    state.ended = true;
    cancelAnimationFrame(state.frame);
    state.observer.disconnect();
    view._duiVoice = null;
  }
  // A voice note's words fade in where its name was (280 ms, standard),
  // when they arrive: its title says `made` where it said `waiting`.
  // Nothing else moves.
  function wordsArrived(records) {
    records.forEach(record => {
      const title = record.target;
      if (record.oldValue === 'waiting' && title.dataset.duiWords === 'made' && !reduced()) {
        startAnimation(title, [{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: tokens.standard });
      }
    });
  }

  // ---- The shelf: room kept for it at the foot of what scrolls (6.5) -----
  // The shelf lies at the bottom of the note's scrolling page (sticky). A
  // browser brings the caret into sight at the page's bottom edge, behind
  // the shelf, so the page keeps the shelf's height, and the 18 px its top
  // fades over, as scroll padding: then the caret stops above it, as text
  // is typed, as Enter is pressed and as the shelf grows. WebView2 and
  // Android's web view both honour it when they bring the caret into
  // sight (measured, #329).
  const SHELF_FADE = 18;
  // The shelves in the page, and whether their room is off for a moment
  // (below).
  const shelves = new Set();
  let roomOff = false;
  const shelfRoom = new ResizeObserver(entries => entries.forEach(entry => keepShelfRoom(entry.target)));
  // A page read to its end (the end in sight, or no further from it than
  // the room the shelf kept) scrolls on by as much as the shelf grows (it
  // comes, it unfolds, or a file comes): the end of the note, and a caret there,
  // ride up with the shelf instead of going under it. Shrinking, the page
  // keeps its end by itself. A page read elsewhere is left where it is.
  // A shelf out of sight (Zen, inert) keeps no room: the caret may go to
  // the bottom edge. A shelf that came with its note (`with-note`) is
  // measured as it is, with no ride: the page has only just opened, on
  // Android while it grows out of its card, and its lines stay with it.
  function keepShelfRoom(shelf) {
    const page = shelf._duiPage;
    if (!page) return;
    if (shelf.inert) {
      page.style.scrollPaddingBottom = '';
      return;
    }
    const height = shelf.offsetHeight, was = shelf._duiHeight;
    shelf._duiHeight = height;
    if (!roomOff) page.style.scrollPaddingBottom = (height + SHELF_FADE) + 'px';
    // The room is the shelf and its fade; a shelf just come (the first
    // file attached, or a note opened) had none. The slack is the text's
    // own room under its last line.
    const before = was ? was + SHELF_FADE : 0;
    const grew = height - (was || 0);
    if (grew <= 0) return;
    const fromEnd = page.scrollHeight - grew - (page.scrollTop + page.clientHeight);
    if (fromEnd <= before + 32) page.scrollTop += height + SHELF_FADE - before;
  }
  function watchShelf(shelf) {
    // A shelf that comes with a file attached to a note that had none:
    // its first square pops into the line as every later one does.
    if (shelf.dataset.duiShelf !== 'with-note' && shown(shelf)) {
      $$('[data-dui-enter="pop-in"]', shelf).forEach((square, index) => popIn(square, Math.min(index, 6) * 70));
    }
    const page = shelf.parentElement && shelf.parentElement.closest('[data-dui-scroll]');
    if (!page) return;
    shelf._duiPage = page;
    if (shelf.dataset.duiShelf === 'with-note') shelf._duiHeight = shelf.offsetHeight;
    shelf._duiHidden = new MutationObserver(() => keepShelfRoom(shelf));
    shelf._duiHidden.observe(shelf, { attributes: true, attributeFilter: ['inert'] });
    shelfRoom.observe(shelf);
    keepShelfRoom(shelf);
    shelves.add(shelf);
    page._duiSeen = page.scrollTop;
    if (!page._duiSeenSet) {
      page._duiSeenSet = true;
      page.addEventListener('scroll', () => { page._duiSeen = page.scrollTop; }, { passive: true });
    }
    // A focus that came with no key or press (a screen reader's cursor)
    // and scrolled the page anyway: the page goes back to where its last
    // scroll left it, before the frame is drawn.
    shelf._duiFocusIn = event => {
      if (event.target === shelf || !shelf.contains(event.target) || roomOff) return;
      const before = page._duiSeen;
      if (Math.abs(page.scrollTop - before) > 0.5) page.scrollTop = before;
    };
    shelf.addEventListener('focusin', shelf._duiFocusIn);
  }
  // The room the page keeps for the shelf lies over the shelf itself, so
  // the browser, bringing a control on the shelf into sight as it takes
  // the focus, scrolled the page up by as much at each Tab (review, #329).
  // The shelf is always in sight. So as a Tab or a press is about to move
  // the focus, the pages keep no room, and the browser finds nothing to
  // scroll; the room is back by the next frame. (The browser scrolls
  // before it tells of the focus, so this cannot wait for `focusin`.)
  function shelfRoomOffForAMoment() {
    if (!shelves.size || roomOff) return;
    roomOff = true;
    shelves.forEach(shelf => { if (shelf._duiPage) shelf._duiPage.style.scrollPaddingBottom = '0px'; });
    requestAnimationFrame(() => {
      roomOff = false;
      shelves.forEach(keepShelfRoom);
    });
  }
  document.addEventListener('keydown', event => { if (event.key === 'Tab') shelfRoomOffForAMoment(); }, true);
  document.addEventListener('pointerdown', event => {
    if (event.target && event.target.closest && event.target.closest('[data-dui-shelf]')) shelfRoomOffForAMoment();
  }, true);
  function forgetShelf(shelf) {
    shelfRoom.unobserve(shelf);
    if (shelf._duiHidden) shelf._duiHidden.disconnect();
    shelf._duiHidden = null;
    if (shelf._duiFocusIn) shelf.removeEventListener('focusin', shelf._duiFocusIn);
    shelf._duiFocusIn = null;
    shelves.delete(shelf);
    const page = shelf._duiPage;
    shelf._duiPage = null;
    if (page && !page.querySelector('[data-dui-shelf]')) page.style.scrollPaddingBottom = '';
  }

  // ---- Finding what Rust renders -----------------------------------------
  const WATCHED = '[data-dui-shelf],[data-dui-list],[data-dui-modal],[data-dui-scroll],[data-dui-toast],[data-dui-more],[data-dui-focus],[data-dui-grow],[data-dui-bars],[data-dui-audio],[data-dui-pdf],[data-dui-capture],[data-dui-voice],[data-dui-let-go],.dui-confirm';
  function arrived(element) {
    if (element.matches('[data-dui-shelf]')) watchShelf(element);
    if (element.matches('[data-dui-list]')) watchList(element);
    if (element.matches('[data-dui-modal]')) watchModal(element);
    if (element.matches('[data-dui-scroll]')) watchScroll(element);
    if (element.matches('[data-dui-toast]') && !element.classList.contains('dui-toast-ghost')) toastShown(element);
    if (element.matches('.dui-confirm')) confirmShown(element);
    if (element.matches('[data-dui-more]')) watchMore(element);
    if (element.matches('[data-dui-focus]')) watchWriting(element);
    if (element.matches('[data-dui-grow]')) watchGrow(element);
    if (element.matches('[data-dui-bars]')) tellBars();
    if (element.matches('[data-dui-audio]')) watchSound(element);
    if (element.matches('[data-dui-pdf]')) watchPdf(element);
    if (element.matches('[data-dui-capture]')) watchCapture(element);
    if (element.matches('[data-dui-voice]')) watchVoice(element);
    if (element.matches('[data-dui-let-go]')) letGo(element);
  }
  function left(element, parent) {
    if (element.matches('[data-dui-shelf]')) forgetShelf(element);
    if (element.matches('[data-dui-list]')) forgetList(element);
    if (element.matches('[data-dui-modal]')) forgetModal(element);
    if (element.matches('[data-dui-scroll]')) forgetScroll(element);
    if (element.matches('[data-dui-more]')) forgetMore(element);
    if (element.matches('[data-dui-focus]')) forgetWriting(element);
    if (element.matches('[data-dui-grow]')) forgetGrow(element);
    if (element.matches('[data-dui-bars]')) setTimeout(tellBars, 0);
    if (element.matches('[data-dui-audio]')) forgetSound(element);
    if (element.matches('[data-dui-pdf]')) forgetPdf(element);
    if (element.matches('[data-dui-capture]')) forgetCapture(element);
    if (element.matches('[data-dui-voice]')) forgetVoice(element);
    if (element.matches('[data-dui-toast]') && !element.classList.contains('dui-toast-ghost')) {
      // The copy closes where the toast was: the toast's place, or the
      // error's above it.
      toastGone(element, parent && parent.closest ? parent.closest('.dui-toasts, .dui-toasts-err, .dui-toast-layer') : null);
    }
    if (element.matches('.dui-confirm') && parent && parent.closest) {
      const host = parent.closest('[data-dui-confirm-host]');
      if (host) setTimeout(() => confirmGone(host), 0);
    }
  }
  const each = (node, parent, visit) => {
    if (node.nodeType !== 1 || node.classList.contains('dui-ghost')) return;
    // What the preview keeps in its ghost layer was let go of as it left
    // the stage, and is not taken up again there, nor let go of twice: a
    // PDF or a sound watched again would ask for bytes the app has
    // already let go of.
    if (parent && parent.closest && parent.closest('.dui-pv-ghost')) return;
    if (node.matches(WATCHED)) visit(node, parent);
    $$(WATCHED, node).forEach(inner => visit(inner, parent));
  };
  function watchPage() {
    new MutationObserver(records => records.forEach(record => {
      record.removedNodes.forEach(node => each(node, record.target, left));
      record.addedNodes.forEach(node => each(node, record.target, arrived));
    })).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(wordsArrived)
      .observe(document.body, { attributes: true, attributeFilter: ['data-dui-words'], attributeOldValue: true, subtree: true });
    // The page's field stays when the key that let its note go emptied
    // it: the mark changes on it.
    new MutationObserver(records => records.forEach(record => letGo(record.target)))
      .observe(document.body, { attributes: true, attributeFilter: ['data-dui-let-go'], subtree: true });
    $$(WATCHED).forEach(element => arrived(element));
  }

  let installed = false;
  function install(options) {
    if (installed) return;
    installed = true;
    tokens = Object.assign({}, options.tokens, { pdfjs: options.pdfjs });
    platform = options.platform;
    if (document.body) watchPage(); else document.addEventListener('DOMContentLoaded', watchPage);
  }

  window.DirtUi = { install, apply, connect, frames, reduced, stats, knowsLinear, animate, focus, setValue, mergeInto, appendText, paste, back, jump, onPastedFiles, typedAgain, previewMaths };
})();
