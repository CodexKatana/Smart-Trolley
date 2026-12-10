const STORAGE_KEY = 'smartTrolley.fxStudio.v1';
const DEFAULTS = Object.freeze({ glassShatter: true, silkPage: true, flashlightMode: false, pourScroll: true, pondRipple: true });
const LABELS = Object.freeze({ glassShatter: 'Glass Shatter', silkPage: 'Silk Page', flashlightMode: 'Flashlight Mode', pourScroll: 'Pour Scroll', pondRipple: 'Pond Ripple' });
const TONES = Object.freeze({
  cyan: { rgb: '56,189,248' },
  amber: { rgb: '245,158,11' },
  crimson: { rgb: '239,68,68' }
});

function readSettings() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
    return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, typeof saved[key] === 'boolean' ? saved[key] : value]));
  } catch { return { ...DEFAULTS }; }
}

function clamp(value, minimum, maximum) { return Math.max(minimum, Math.min(maximum, value)); }

function cubic(value, first, second) {
  const inverse = 1 - value;
  return 3 * inverse * inverse * value * first + 3 * inverse * value * value * second + value * value * value;
}

function silkEase(progress) {
  let low = 0, high = 1, parameter = progress;
  for (let index = 0; index < 7; index += 1) {
    const estimate = cubic(parameter, .22, .36);
    if (estimate < progress) low = parameter; else high = parameter;
    parameter = (low + high) / 2;
  }
  return cubic(parameter, 1, 1);
}

function findTarget(target, selector) { return target instanceof Element ? target.closest(selector) : null; }

function pointFor(target) {
  const rectangle = target?.getBoundingClientRect?.();
  return rectangle && rectangle.width && rectangle.height
    ? { x: rectangle.left + rectangle.width / 2, y: rectangle.top + rectangle.height / 2 }
    : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** Bind the non-blocking visual effects studio and its shared animation loop. @param {object} app Shared app state. @returns {void} Nothing. */
export function bindEffects(app) {
  const canvas = document.getElementById('fxCanvas');
  const context = (() => { try { return canvas?.getContext('2d', { alpha: true }) || null; } catch { return null; } })();
  const panel = document.getElementById('fxStudioPanel');
  const trigger = document.getElementById('fxStudioToggle');
  const closeButton = document.getElementById('fxStudioClose');
  const testButton = document.getElementById('fxTestShatter');
  const flashlightLayer = document.getElementById('fxFlashlight');
  const pourIndicator = document.getElementById('fxPourIndicator');
  const mainContent = document.getElementById('main-content');
  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
  const settings = readSettings();
  const motion = {
    shards: [], ripples: [], curtain: null, enteringView: null, enterCleanupAt: 0,
    pointer: { x: window.innerWidth / 2, y: window.innerHeight / 2, targetX: window.innerWidth / 2, targetY: window.innerHeight / 2, moving: false },
    scroll: { y: 0, skew: 0, targetY: 0, targetSkew: 0, active: false, lastY: window.scrollY || 0, lastAt: 0 }
  };
  let animationFrame = 0;
  let lastFrameAt = 0;
  let criticalSignature = '';
  let lastInteractionTarget = null;
  let lastInteractionAt = 0;
  let destroyed = false;
  let bodyObserver = null;

  function now() { return window.performance?.now?.() ?? Date.now(); }

  function motionReduced() {
    return Boolean(app.reducedMotion || document.body.classList.contains('reduced-motion') || reducedQuery?.matches);
  }

  function writeSettings() {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* Visual preferences are optional when browser storage is blocked. */ }
  }

  function saveLightPosition() {
    if (!flashlightLayer) return;
    flashlightLayer.style.setProperty('--fx-light-x', `${motion.pointer.x.toFixed(1)}px`);
    flashlightLayer.style.setProperty('--fx-light-y', `${motion.pointer.y.toFixed(1)}px`);
  }

  function updatePourProgress() {
    if (!pourIndicator) return;
    const scrollRoot = document.scrollingElement || document.documentElement;
    const maximum = Math.max(0, scrollRoot.scrollHeight - window.innerHeight);
    const progress = maximum > 0 ? clamp(scrollRoot.scrollTop / maximum, 0, 1) : 0;
    pourIndicator.style.setProperty('--fx-pour-progress', `${(progress * 100).toFixed(2)}%`);
  }

  function clearScrollTransform() {
    motion.scroll.y = 0;
    motion.scroll.skew = 0;
    motion.scroll.targetY = 0;
    motion.scroll.targetSkew = 0;
    motion.scroll.active = false;
    mainContent?.classList.remove('fx-scroll-active');
    mainContent?.style.removeProperty('--fx-scroll-y');
    mainContent?.style.removeProperty('--fx-scroll-skew');
    pourIndicator?.classList.remove('is-moving');
  }

  function clearTransientEffects() {
    if (animationFrame) window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    motion.shards.length = 0;
    motion.ripples.length = 0;
    motion.curtain = null;
    motion.pointer.moving = false;
    if (motion.enteringView) motion.enteringView.classList.remove('fx-entering');
    motion.enteringView = null;
    motion.enterCleanupAt = 0;
    clearScrollTransform();
    context?.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }

  function syncMotionPolicy() {
    if (motionReduced()) clearTransientEffects();
    const flashlightOn = settings.flashlightMode && !motionReduced();
    document.body.classList.toggle('fx-flashlight-active', flashlightOn);
    if (flashlightOn) saveLightPosition();
    if (pourIndicator) pourIndicator.hidden = !settings.pourScroll;
    updatePourProgress();
    if (!motionReduced() && motion.pointer.moving) scheduleFrame();
  }

  function resizeCanvas() {
    if (!canvas) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(window.innerWidth * pixelRatio));
    canvas.height = Math.max(1, Math.floor(window.innerHeight * pixelRatio));
    if (context) context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    motion.pointer.targetX = clamp(motion.pointer.targetX, 0, window.innerWidth);
    motion.pointer.targetY = clamp(motion.pointer.targetY, 0, window.innerHeight);
    if (settings.flashlightMode && !motionReduced()) saveLightPosition();
  }

  function hasFrameWork() {
    return motion.shards.length > 0 || motion.ripples.length > 0 || Boolean(motion.curtain) || motion.pointer.moving || motion.scroll.active;
  }

  function scheduleFrame() {
    if (destroyed || animationFrame || document.hidden || motionReduced() || !hasFrameWork()) return;
    animationFrame = window.requestAnimationFrame(drawFrame);
  }

  function makeShards(x, y, tone = 'cyan') {
    if (!settings.glassShatter || !context || motionReduced()) return false;
    const shade = TONES[tone] || TONES.cyan;
    const count = 24 + Math.floor(Math.random() * 13);
    const offset = Math.random() * Math.PI * 2;
    for (let index = 0; index < count; index += 1) {
      const angle = offset + index / count * Math.PI * 2 + (Math.random() - .5) * .17;
      const speed = 2.1 + Math.random() * 5.4;
      const verticesCount = 3 + Math.floor(Math.random() * 3);
      const size = 4 + Math.random() * 10;
      const vertices = Array.from({ length: verticesCount }, (_, vertexIndex) => {
        const vertexAngle = vertexIndex / verticesCount * Math.PI * 2 + (Math.random() - .5) * .3;
        const radius = size * (.48 + Math.random() * .55);
        return { x: Math.cos(vertexAngle) * radius, y: Math.sin(vertexAngle) * radius };
      });
      motion.shards.push({
        x: x + Math.cos(angle) * (Math.random() * 9), y: y + Math.sin(angle) * (Math.random() * 9),
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1.2, gravity: .12 + Math.random() * .12,
        rotation: Math.random() * Math.PI * 2, angular: (Math.random() - .5) * .16,
        age: 0, lifetime: 680 + Math.random() * 560, vertices, rgb: shade.rgb, size
      });
    }
    if (motion.shards.length > 180) motion.shards.splice(0, motion.shards.length - 180);
    scheduleFrame();
    return true;
  }

  function addShatterAt(target, tone = 'cyan') {
    const point = pointFor(target);
    return makeShards(point.x, point.y, tone);
  }

  function addRipple(x, y, tone) {
    if (!settings.pondRipple || !context || motionReduced()) return;
    const shade = TONES[tone] || TONES.cyan;
    const startedAt = now();
    for (let index = 0; index < 3; index += 1) motion.ripples.push({ x, y, rgb: shade.rgb, start: startedAt + index * 62, lifetime: 620 + index * 55, radius: 22 + Math.random() * 18 });
    if (motion.ripples.length > 90) motion.ripples.splice(0, motion.ripples.length - 90);
    scheduleFrame();
  }

  function rippleTone(target) {
    if (findTarget(target, '#unscannedButton, #resolveScanButton, .hazard-chip, .refusal-banner, .dispatch-block, .status-exceeded, [data-sku="CLN-ALK5"], [data-sku="LUB-ISO46"]')) return 'crimson';
    if (findTarget(target, '.alert-item.warning, .status-near, #dispatchButton, #settingsForm, .metric-card:nth-child(2), .metric-card:nth-child(3)')) return 'amber';
    return 'cyan';
  }

  function drawShards(timestamp, delta) {
    for (let index = motion.shards.length - 1; index >= 0; index -= 1) {
      const shard = motion.shards[index];
      shard.age += delta;
      if (shard.age >= shard.lifetime) { motion.shards.splice(index, 1); continue; }
      shard.x += shard.vx * delta / 16.667;
      shard.y += shard.vy * delta / 16.667;
      shard.vy += shard.gravity * delta / 16.667;
      shard.vx *= Math.pow(.986, delta / 16.667);
      shard.vy *= Math.pow(.994, delta / 16.667);
      shard.rotation += shard.angular * delta / 16.667;
      const opacity = 1 - shard.age / shard.lifetime;
      context.save();
      context.translate(shard.x, shard.y);
      context.rotate(shard.rotation);
      context.globalAlpha = opacity;
      context.shadowBlur = 10;
      context.shadowColor = `rgba(${shard.rgb},.58)`;
      context.beginPath();
      shard.vertices.forEach((vertex, pointIndex) => pointIndex ? context.lineTo(vertex.x, vertex.y) : context.moveTo(vertex.x, vertex.y));
      context.closePath();
      const facet = context.createLinearGradient(-shard.size, -shard.size, shard.size, shard.size);
      facet.addColorStop(0, `rgba(${shard.rgb},.17)`);
      facet.addColorStop(1, `rgba(7,11,18,.64)`);
      context.fillStyle = facet;
      context.strokeStyle = `rgba(${shard.rgb},${.64 * opacity})`;
      context.lineWidth = 1.1;
      context.fill();
      context.stroke();
      context.beginPath();
      context.moveTo(shard.vertices[0].x, shard.vertices[0].y);
      context.lineTo(0, 0);
      context.strokeStyle = `rgba(186,230,253,${.34 * opacity})`;
      context.lineWidth = .65;
      context.stroke();
      context.restore();
    }
  }

  function drawRipples(timestamp) {
    for (let index = motion.ripples.length - 1; index >= 0; index -= 1) {
      const ripple = motion.ripples[index];
      const elapsed = timestamp - ripple.start;
      if (elapsed < 0) continue;
      const progress = clamp(elapsed / ripple.lifetime, 0, 1);
      if (progress >= 1) { motion.ripples.splice(index, 1); continue; }
      const eased = 1 - (1 - progress) * (1 - progress);
      context.save();
      context.globalAlpha = (1 - progress) * .62;
      context.strokeStyle = `rgba(${ripple.rgb},.9)`;
      context.shadowColor = `rgba(${ripple.rgb},.62)`;
      context.shadowBlur = 9;
      context.lineWidth = 1.5 - progress * .55;
      context.beginPath();
      context.arc(ripple.x, ripple.y, ripple.radius * eased, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha *= .48;
      context.lineWidth = .75;
      context.beginPath();
      context.arc(ripple.x, ripple.y, ripple.radius * eased * .72, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
  }

  function drawSilkCurtain(timestamp) {
    if (!motion.curtain) return;
    const elapsed = timestamp - motion.curtain.start;
    const progress = clamp(elapsed / 480, 0, 1);
    if (progress >= 1) { motion.curtain = null; return; }
    if (!context) return;
    const workspace = document.querySelector('.workspace');
    const rectangle = workspace?.getBoundingClientRect();
    if (!rectangle || !rectangle.width || !rectangle.height) return;
    const eased = silkEase(progress);
    const front = -rectangle.width * .16 + eased * rectangle.width * 1.42;
    const amplitude = 18 + Math.sin(progress * Math.PI) * 12;
    context.save();
    context.beginPath();
    context.rect(rectangle.left, rectangle.top, rectangle.width, rectangle.height);
    context.clip();
    context.beginPath();
    context.moveTo(rectangle.left, rectangle.top);
    context.lineTo(rectangle.left + front, rectangle.top);
    const steps = 24;
    for (let step = 1; step <= steps; step += 1) {
      const y = rectangle.height * step / steps;
      const fold = Math.sin(y * .014 + progress * 10) * amplitude;
      context.lineTo(rectangle.left + front + fold, rectangle.top + y);
    }
    context.lineTo(rectangle.left, rectangle.top + rectangle.height);
    context.closePath();
    const gradient = context.createLinearGradient(rectangle.left + front - 210, 0, rectangle.left + front + 35, 0);
    gradient.addColorStop(0, 'rgba(7,11,18,.04)');
    gradient.addColorStop(.52, 'rgba(15,31,48,.3)');
    gradient.addColorStop(.88, 'rgba(56,189,248,.19)');
    gradient.addColorStop(1, 'rgba(56,189,248,.04)');
    context.globalAlpha = Math.sin(progress * Math.PI) ** .35;
    context.fillStyle = gradient;
    context.fill();
    for (let foldIndex = 0; foldIndex < 4; foldIndex += 1) {
      const offset = 28 + foldIndex * 23;
      context.beginPath();
      for (let step = 0; step <= steps; step += 1) {
        const y = rectangle.height * step / steps;
        const x = rectangle.left + front - offset + Math.sin(y * .014 + progress * 10 + foldIndex * .66) * amplitude;
        if (step) context.lineTo(x, rectangle.top + y); else context.moveTo(x, rectangle.top + y);
      }
      context.strokeStyle = `rgba(125,211,252,${.12 - foldIndex * .018})`;
      context.lineWidth = foldIndex === 0 ? 1.15 : .7;
      context.stroke();
    }
    context.restore();
  }

  function tickScroll() {
    const scroll = motion.scroll;
    scroll.y += (scroll.targetY - scroll.y) * .33;
    scroll.skew += (scroll.targetSkew - scroll.skew) * .33;
    scroll.targetY *= .78;
    scroll.targetSkew *= .78;
    mainContent?.style.setProperty('--fx-scroll-y', `${scroll.y.toFixed(2)}px`);
    mainContent?.style.setProperty('--fx-scroll-skew', `${scroll.skew.toFixed(3)}deg`);
    if (Math.abs(scroll.y) < .025 && Math.abs(scroll.skew) < .008 && Math.abs(scroll.targetY) < .025 && Math.abs(scroll.targetSkew) < .008) {
      clearScrollTransform();
    }
  }

  function drawFrame(timestamp) {
    animationFrame = 0;
    if (destroyed || document.hidden) return;
    if (motionReduced()) { clearTransientEffects(); syncMotionPolicy(); return; }
    const delta = lastFrameAt ? clamp(timestamp - lastFrameAt, 8, 34) : 16.667;
    lastFrameAt = timestamp;
    const pointer = motion.pointer;
    if (settings.flashlightMode && Math.hypot(pointer.targetX - pointer.x, pointer.targetY - pointer.y) > .45) {
      pointer.x += (pointer.targetX - pointer.x) * .2;
      pointer.y += (pointer.targetY - pointer.y) * .2;
      saveLightPosition();
      pointer.moving = Math.hypot(pointer.targetX - pointer.x, pointer.targetY - pointer.y) > .45;
    } else pointer.moving = false;
    if (motion.scroll.active) tickScroll();
    context?.clearRect(0, 0, window.innerWidth, window.innerHeight);
    drawSilkCurtain(timestamp);
    if (context) { drawShards(timestamp, delta); drawRipples(timestamp); }
    if (motion.enteringView && timestamp >= motion.enterCleanupAt) {
      motion.enteringView.classList.remove('fx-entering');
      motion.enteringView = null;
      motion.enterCleanupAt = 0;
    }
    if (hasFrameWork()) scheduleFrame(); else lastFrameAt = 0;
  }

  function openPanel(open, restoreFocus = false) {
    if (!panel || !trigger) return;
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    trigger.setAttribute('aria-label', open ? 'Close FX Studio controls' : 'Open FX Studio controls');
    if (open) panel.querySelector('[data-fx-toggle]')?.focus();
    else if (restoreFocus) trigger.focus();
  }

  function syncControls() {
    panel?.querySelectorAll('[data-fx-toggle]').forEach(input => { input.checked = Boolean(settings[input.dataset.fxToggle]); });
    if (testButton) testButton.disabled = !settings.glassShatter;
  }

  function setEffect(key, enabled, announce = true) {
    if (!Object.hasOwn(settings, key)) return undefined;
    settings[key] = Boolean(enabled);
    writeSettings();
    if (!settings.glassShatter) motion.shards.length = 0;
    if (!settings.pondRipple) motion.ripples.length = 0;
    if (!settings.silkPage) {
      motion.curtain = null;
      motion.enteringView?.classList.remove('fx-entering');
      motion.enteringView = null;
      motion.enterCleanupAt = 0;
    }
    if (!settings.pourScroll) clearScrollTransform();
    syncControls();
    syncMotionPolicy();
    if (announce) app.toast(`${LABELS[key]} ${settings[key] ? 'enabled' : 'disabled'}.`);
    if (hasFrameWork()) scheduleFrame();
    return settings[key];
  }

  function transitionPage() {
    if (!settings.silkPage || motionReduced()) return;
    const activeView = document.querySelector('.view.active');
    if (!activeView) return;
    motion.enteringView?.classList.remove('fx-entering');
    activeView.classList.remove('fx-entering');
    void activeView.offsetWidth;
    activeView.classList.add('fx-entering');
    motion.enteringView = activeView;
    motion.curtain = { start: now() };
    motion.enterCleanupAt = motion.curtain.start + 660;
    scheduleFrame();
  }

  function syncCriticalState() {
    const hazmatBreach = app.alerts?.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
    const overload = app.metrics?.status === 'LIMIT_EXCEEDED';
    const signature = [hazmatBreach && 'HAZMAT_BREACH', overload && 'OVERLOAD'].filter(Boolean).join('|');
    if (!signature) { criticalSignature = ''; return; }
    if (signature === criticalSignature) return;
    criticalSignature = signature;
    addShatterAt(document.getElementById('activeAlerts') || document.getElementById('opticalBar'), 'crimson');
  }

  function onReset() {
    if (app.initializing) return;
    const recent = now() - lastInteractionAt < 1800 ? lastInteractionTarget : null;
    const fallback = document.querySelector(`#view-${app.activeView} .metric-card`) || document.getElementById('rapidShelfGrid');
    addShatterAt(recent || fallback, 'cyan');
  }

  function onPointerDown(event) {
    if (event.isPrimary === false || (typeof event.button === 'number' && event.button !== 0)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    lastInteractionTarget = target.closest('button, .metric-card, .catalog-card') || target;
    lastInteractionAt = now();
    if (settings.flashlightMode && !motionReduced()) {
      motion.pointer.targetX = event.clientX;
      motion.pointer.targetY = event.clientY;
      motion.pointer.moving = true;
      scheduleFrame();
    }
    if (settings.pondRipple && target.closest('button, .metric-card')) addRipple(event.clientX, event.clientY, rippleTone(target));
  }

  function onPointerMove(event) {
    if (!settings.flashlightMode || motionReduced()) return;
    motion.pointer.targetX = event.clientX;
    motion.pointer.targetY = event.clientY;
    motion.pointer.moving = true;
    scheduleFrame();
  }

  function onClick(event) {
    if (!event.shiftKey) return;
    const card = findTarget(event.target, '.metric-card, .catalog-card');
    if (card) addShatterAt(card, 'cyan');
  }

  function onScroll() {
    updatePourProgress();
    if (!settings.pourScroll || motionReduced()) return;
    const scroll = motion.scroll;
    const currentY = window.scrollY || document.documentElement.scrollTop || 0;
    const time = now();
    const elapsed = scroll.lastAt ? Math.max(8, time - scroll.lastAt) : 16;
    const distance = currentY - scroll.lastY;
    scroll.lastY = currentY;
    scroll.lastAt = time;
    if (Math.abs(distance) < .35) return;
    const velocity = clamp(distance / elapsed, -3, 3);
    scroll.targetY = clamp(-velocity * 1.2, -1.35, 1.35);
    scroll.targetSkew = clamp(velocity * .12, -.18, .18);
    scroll.active = true;
    mainContent?.classList.add('fx-scroll-active');
    pourIndicator?.classList.add('is-moving');
    scheduleFrame();
  }

  function onKeydown(event) {
    if (event.key === 'Escape' && panel && !panel.hidden) { event.preventDefault(); openPanel(false, true); return; }
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'f' && !event.repeat) {
      event.preventDefault();
      setEffect('flashlightMode', !settings.flashlightMode);
    }
  }

  function onOutsideClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (panel && !panel.hidden && !target?.closest('.fx-studio-wrap')) openPanel(false, false);
  }

  function onVisibilityChange() {
    if (document.hidden) { if (animationFrame) window.cancelAnimationFrame(animationFrame); animationFrame = 0; lastFrameAt = 0; }
    else if (hasFrameWork()) scheduleFrame();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTransientEffects();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointermove', onPointerMove, { capture: true });
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('click', onOutsideClick);
    document.removeEventListener('keydown', onKeydown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('scroll', onScroll, { passive: true });
    window.removeEventListener('resize', resizeCanvas);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    if (reducedQuery?.removeEventListener) reducedQuery.removeEventListener('change', onReducedChange);
    else reducedQuery?.removeListener?.(onReducedChange);
    bodyObserver?.disconnect();
    document.body.classList.remove('fx-flashlight-active');
  }

  function onPageHide(event) { if (!event.persisted) destroy(); else clearTransientEffects(); }
  function onPageShow(event) { if (event.persisted) { destroyed = false; resizeCanvas(); syncMotionPolicy(); } }
  function onReducedChange() { syncMotionPolicy(); }

  trigger?.addEventListener('click', () => openPanel(panel?.hidden));
  closeButton?.addEventListener('click', () => openPanel(false, true));
  panel?.addEventListener('change', event => {
    const input = findTarget(event.target, '[data-fx-toggle]');
    if (input) setEffect(input.dataset.fxToggle, input.checked);
  });
  testButton?.addEventListener('click', event => {
    if (addShatterAt(event.currentTarget, 'cyan')) openPanel(false, true);
    else app.toast(motionReduced() ? 'Glass Shatter is paused by Reduced Motion.' : 'Enable Glass Shatter in FX Studio to run the demo.');
  });
  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
  document.addEventListener('click', onClick, true);
  document.addEventListener('click', onOutsideClick);
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', resizeCanvas, { passive: true });
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  if (reducedQuery?.addEventListener) reducedQuery.addEventListener('change', onReducedChange);
  else reducedQuery?.addListener?.(onReducedChange);
  if (typeof MutationObserver === 'function') {
    bodyObserver = new MutationObserver(syncMotionPolicy);
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  resizeCanvas();
  syncControls();
  syncMotionPolicy();
  app.features.fx = {
    toggle: key => setEffect(key, !settings[key]),
    close: restoreFocus => openPanel(false, restoreFocus),
    transitionPage,
    syncCriticalState,
    onReset,
    triggerShatterAtElement: (target, tone = 'cyan') => addShatterAt(target, tone),
    destroy
  };
}
