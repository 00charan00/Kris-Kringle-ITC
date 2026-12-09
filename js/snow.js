// Falling snow on a single fixed canvas. It never takes clicks (pointer-events: none),
// stops drawing while the tab is hidden, and can be turned off; the choice is kept in localStorage.
import { h } from './ui.js';

const STORAGE_KEY = 'kk:snow';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Snow is on unless this browser turned it off, or the person prefers reduced motion. */
export function snowPreference() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'on') return true;
    if (saved === 'off') return false;
  } catch {
    /* storage unavailable */
  }
  return !reducedMotion();
}

export function saveSnowPreference(on) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable */
  }
}

/** A six-armed crystal, drawn once and reused as an image. */
function crystalSprite(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const r = size / 2;
  ctx.translate(r, r);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.shadowColor = 'rgba(16, 57, 42, 0.35)';
  ctx.shadowBlur = 2;
  ctx.lineWidth = size / 14;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r * 0.85);
    ctx.moveTo(0, -r * 0.5);
    ctx.lineTo(-r * 0.22, -r * 0.68);
    ctx.moveTo(0, -r * 0.5);
    ctx.lineTo(r * 0.22, -r * 0.68);
    ctx.stroke();
  }
  return c;
}

export function createSnow() {
  let canvas = null;
  let ctx = null;
  let flakes = [];
  let frame = 0;
  let last = 0;
  let width = 0;
  let height = 0;
  let wind = 0;
  let windTarget = 0;
  let sprite = null;

  const makeFlake = (anywhere) => {
    const depth = Math.random(); // 0 = far away, 1 = close
    const crystal = Math.random() < 0.06;
    return {
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -20,
      r: crystal ? 7 + depth * 7 : 1 + depth * 2.6,
      speed: 18 + depth * 46 + (crystal ? -6 : 0), // px per second
      sway: 10 + Math.random() * 24,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.2,
      angle: Math.random() * Math.PI,
      alpha: 0.45 + depth * 0.5,
      crystal,
    };
  };

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const target = Math.max(35, Math.min(150, Math.round((width * height) / 11000)));
    while (flakes.length < target) flakes.push(makeFlake(true));
    flakes.length = target;
  }

  function draw(now) {
    frame = requestAnimationFrame(draw);
    const dt = Math.min(0.05, (now - last) / 1000 || 0); // clamp after a pause
    last = now;
    if (Math.random() < 0.004) windTarget = (Math.random() - 0.5) * 40;
    wind += (windTarget - wind) * dt * 0.5;

    ctx.clearRect(0, 0, width, height);
    for (const f of flakes) {
      f.phase += dt;
      f.y += f.speed * dt;
      f.x += (Math.cos(f.phase) * f.sway + wind * (0.4 + f.r / 10)) * dt;
      f.angle += f.spin * dt;
      if (f.y - f.r > height) Object.assign(f, makeFlake(false));
      if (f.x < -20) f.x = width + 20;
      else if (f.x > width + 20) f.x = -20;

      ctx.globalAlpha = f.alpha;
      if (f.crystal) {
        ctx.save();
        ctx.translate(f.x, f.y);
        ctx.rotate(f.angle);
        ctx.drawImage(sprite, -f.r, -f.r, f.r * 2, f.r * 2);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        // A faint outline keeps white flakes visible over the cream page.
        ctx.lineWidth = 0.6;
        ctx.strokeStyle = 'rgba(31, 107, 69, 0.22)';
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  const onResize = () => {
    clearTimeout(onResize.t);
    onResize.t = setTimeout(resize, 150);
  };
  const onVisibility = () => {
    if (!canvas) return;
    if (document.hidden) cancelAnimationFrame(frame);
    else {
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
  };

  function start() {
    if (canvas) return;
    canvas = h('canvas', { class: 'snow', 'aria-hidden': 'true' });
    ctx = canvas.getContext('2d');
    sprite = sprite || crystalSprite(64);
    document.body.append(canvas);
    flakes = [];
    resize();
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    last = performance.now();
    if (!document.hidden) frame = requestAnimationFrame(draw);
  }

  function stop() {
    if (!canvas) return;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.remove();
    canvas = null;
    flakes = [];
  }

  return {
    setEnabled(on) {
      if (on) start();
      else stop();
    },
    get enabled() {
      return !!canvas;
    },
  };
}
