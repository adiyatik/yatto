/* ==========================================================================
   yatto.lol — shared ambience: background video, grain, particles, cursor,
   osd clock + rec timer, toast, motion toggle.  No dependencies.
   Pages talk to it through window.YATTO.
   ========================================================================== */
(() => {
'use strict';

const root = document.documentElement, body = document.body;
const $ = s => document.querySelector(s);
const fine = matchMedia('(hover:hover) and (pointer:fine)').matches;
const weak = (navigator.hardwareConcurrency || 4) < 4 || (navigator.deviceMemory || 4) < 4 || (navigator.connection && navigator.connection.saveData);

const Y = window.YATTO = window.YATTO || {};
Y.level = 0;            // 0–1 bass energy, fed by the player
Y.spectrum = null;      // Uint8Array of frequency bins, fed by the player
Y.playing = false;
Y.entered = !body.classList.contains('pre');
Y.fine = fine;
Y.frame = [];           // callbacks run every animation frame: fn(t, dt)
Y.mouse = { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0, seen: false };

/* ---------- motion preference (remembered) ---------- */
let fxOn = true;   // on for everyone, whatever the OS motion setting says; the MOTION button turns effects off
try{ const s = localStorage.getItem('yatto-fx'); if (s === 'on' || s === 'off') fxOn = s === 'on'; }catch(e){}
Y.fx = () => fxOn;
function paintFx(){
  root.classList.toggle('fx-off', !fxOn);
  document.querySelectorAll('[data-fx]').forEach(b => {
    b.setAttribute('aria-pressed', String(fxOn));
    const t = b.querySelector('b'); if (t) t.textContent = fxOn ? 'on' : 'off';
  });
}
function setFx(on){
  fxOn = on; try{ localStorage.setItem('yatto-fx', on ? 'on' : 'off'); }catch(e){}
  paintFx(); syncVideo(); on ? start() : stop(true);
  (Y.onFx || []).forEach(f => f(on));
}
document.addEventListener('click', e => { const b = e.target.closest('[data-fx]'); if (b) setFx(!fxOn); });
paintFx();

/* ---------- toast ---------- */
const toastEl = $('.toast'); let toastT;
Y.toast = msg => {
  if (!toastEl) return;
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), 1800);
};

/* ---------- background footage: the clips in .bg crossfade one into the next, forever ---------- */
let vids = [...document.querySelectorAll('.bg video')], cur = 0, fading = false;
const FADE = 1.8;                                        // seconds, matches the css transition
function playV(v){ const p = v.play(); if (p && p.catch) p.catch(() => {}); }
function crossfade(){
  if (fading || vids.length < 2) return;
  const from = vids[cur], nxt = (cur + 1) % vids.length, to = vids[nxt];
  fading = true; to.currentTime = 0; playV(to);
  to.classList.add('on'); from.classList.remove('on');
  setTimeout(() => { from.pause(); fading = false; }, FADE * 1000 + 100);
  cur = nxt;
}
function syncVideo(){
  if (!vids.length) return;
  if (fxOn && Y.entered && !document.hidden) playV(vids[cur]);
  else vids.forEach(v => v.pause());
}
vids.forEach(v => {
  v.addEventListener('timeupdate', () => { if (v === vids[cur] && v.duration && v.currentTime > v.duration - FADE - .2) crossfade(); });
  v.addEventListener('ended', () => { if (v === vids[cur]){ if (vids.length > 1) crossfade(); else { v.currentTime = 0; playV(v); } } });
  v.addEventListener('error', () => {                    // a clip that won't load drops out; the rest keep going
    const was = vids[cur]; vids = vids.filter(x => x !== v); v.remove();
    if (!vids.length) return;
    cur = Math.max(0, vids.indexOf(was)); if (cur < 0) cur = 0;
    vids[cur].classList.add('on'); if (vids.length === 1) vids[0].loop = true; syncVideo();
  }, true);
});
if (vids.length){
  cur = Math.floor(Math.random() * vids.length);         // a different clip opens each visit
  vids[cur].classList.add('on');
  if (vids.length === 1) vids[0].loop = true;
}

/* ---------- film grain: one noise tile, shifted by css ---------- */
(() => {
  const el = $('.bg-grain'); if (!el) return;
  try{
    const s = 180, c = document.createElement('canvas'); c.width = c.height = s;
    const x = c.getContext('2d'), d = x.createImageData(s, s), a = d.data;
    for (let i = 0; i < a.length; i += 4){ const v = Math.random() * 255 | 0; a[i] = a[i+1] = a[i+2] = v; a[i+3] = 110 + Math.random() * 145 | 0; }
    x.putImageData(d, 0, 0);
    el.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
  }catch(e){ el.style.display = 'none'; }
})();

/* ---------- particles: dust with depth, light streaks, faint spectrum ---------- */
const cv = $('#fx'), g = cv && cv.getContext && cv.getContext('2d');
let W = 0, H = 0, dpr = 1, parts = [], streaks = [], raf = 0, last = 0, ramp = 0, nextStreak = 0;
/* weather: set by the page from live nyc conditions — Y.setWeather('rain' | 'snow' | 'storm' | 'fog' | null, 0–1) */
let wxKind = null, wxAmt = 0, wxShow = 0, drops = [], flakes = [], flash = 0, nextBolt = 0;
Y.setWeather = (kind, amount) => {
  wxKind = kind || null; wxAmt = kind ? Math.max(.15, Math.min(1, amount || .6)) : 0;
  root.classList.toggle('wx-fog', kind === 'fog');
  buildWeather();
};
function buildWeather(){
  const small = Math.min(innerWidth, innerHeight) < 600, k = (small ? .6 : 1) * (weak ? .6 : 1);
  const rain = wxKind === 'rain' || wxKind === 'storm', snow = wxKind === 'snow';
  const nr = rain ? Math.round(Math.min(340, W * H / 4600) * wxAmt * k) : 0;
  const ns = snow ? Math.round(Math.min(280, W * H / 5200) * wxAmt * k) : 0;
  while (drops.length < nr) drops.push(dropSeed({}, true)); drops.length = nr;
  while (flakes.length < ns) flakes.push(flakeSeed({}, true)); flakes.length = ns;
}
function dropSeed(d, any){
  d.z = Math.random(); d.x = Math.random() * (W + 200) - 100; d.y = any ? Math.random() * H : -40 - Math.random() * 200;
  d.v = 900 + d.z * 900; d.len = 14 + d.z * 34; d.a = .16 + d.z * .34; d.w = .7 + d.z * 1.2; return d;
}
function flakeSeed(f, any){
  f.z = Math.pow(Math.random(), 1.4); f.x = Math.random() * W; f.y = any ? Math.random() * H : -10 - Math.random() * 60;
  f.r = 1.6 + f.z * 5.4; f.v = 26 + f.z * 80; f.a = .5 + f.z * .5; f.ph = Math.random() * 6.28; f.sw = .6 + Math.random() * 1.2; return f;
}

function sprite(soft){
  const s = 64, c = document.createElement('canvas'); c.width = c.height = s;
  const x = c.getContext('2d'), r = x.createRadialGradient(s/2, s/2, 0, s/2, s/2, s/2);
  if (soft){ r.addColorStop(0, 'rgba(255,255,255,.95)'); r.addColorStop(.08, 'rgba(255,255,255,.7)'); r.addColorStop(.3, 'rgba(226,232,255,.2)'); r.addColorStop(.62, 'rgba(226,232,255,.06)'); }
  else { r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.3, 'rgba(255,255,255,.75)'); r.addColorStop(.6, 'rgba(240,244,255,.14)'); }
  r.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = r; x.fillRect(0, 0, s, s); return c;
}
const SPR = g ? [sprite(false), sprite(true)] : [];

function seed(p, anywhere){
  const z = Math.pow(Math.random(), 1.7);              // most dust is far away
  p.z = z;
  p.r = 1.1 + z * z * 15 + Math.random() * 1.2;        // far: pin-points · near: soft bokeh
  p.soft = z > .42 ? 1 : 0;
  p.a = p.soft ? .1 + Math.random() * .2 : .28 + Math.random() * .42;
  p.x = Math.random() * W;
  p.y = anywhere ? Math.random() * H : H + p.r * 2;
  p.vy = -(2.5 + z * 11 + Math.random() * 3);          // px / s, drifting up
  p.vx = (Math.random() - .5) * (2 + z * 6);
  p.ph = Math.random() * 6.283; p.sp = .25 + Math.random() * .7;
  p.ox = 0; p.oy = 0;
  return p;
}
function build(){
  if (!g) return;
  const small = Math.min(innerWidth, innerHeight) < 600;
  dpr = Math.min(small ? 1.5 : 1.5, devicePixelRatio || 1);
  W = cv.clientWidth || innerWidth; H = cv.clientHeight || innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  let n = Math.round(Math.min(78, Math.max(16, W * H / 24000)));
  if (small) n = Math.round(n * .7);
  if (weak) n = Math.round(n * .6);
  parts = Array.from({ length: n }, () => seed({}, true));
  drops = []; flakes = []; buildWeather();
}
function spawnStreak(){
  const dir = Math.random() < .5 ? 1 : -1, ang = (3 + Math.random() * 9) * Math.PI / 180 * (Math.random() < .5 ? 1 : -1);
  const sp = 1100 + Math.random() * 900, len = 140 + Math.random() * 200;
  streaks.push({ x: dir > 0 ? -len : W + len, y: H * (.12 + Math.random() * .7), vx: Math.cos(ang) * sp * dir, vy: Math.sin(ang) * sp, len, w: .8 + Math.random() * .9, a: .28 + Math.random() * .3 });
}
function frame(t){
  raf = 0;
  if (!fxOn || document.hidden || !Y.entered) return;
  const dt = Math.min(48, t - (last || t)) / 1000; last = t;
  ramp = Math.min(1, ramp + dt / 3.2);                   // particles arrive gradually
  for (let i = 0; i < Y.frame.length; i++) Y.frame[i](t, dt);

  if (g){
    const lvl = Y.level || 0, m = Y.mouse;
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < parts.length; i++){
      const p = parts[i];
      p.y += p.vy * dt; p.x += (p.vx + Math.sin(t * .001 * p.sp + p.ph) * (3 + p.z * 7)) * dt;
      if (p.y < -p.r * 2 || p.x < -p.r * 3 || p.x > W + p.r * 3) seed(p, false);
      // cursor: near dust drifts away a little, and everything shifts with depth
      let tx = -m.nx * p.z * 22, ty = -m.ny * p.z * 14;
      if (m.seen){
        const dx = p.x - m.x, dy = p.y - m.y, d2 = dx * dx + dy * dy, R = 150;
        if (d2 < R * R){ const d = Math.sqrt(d2) || 1, f = (1 - d / R) * (10 + p.z * 26); tx += dx / d * f; ty += dy / d * f; }
      }
      p.ox += (tx - p.ox) * Math.min(1, dt * 3.5); p.oy += (ty - p.oy) * Math.min(1, dt * 3.5);
      const tw = .72 + .28 * Math.sin(t * .0013 * p.sp + p.ph * 2);
      const r = p.r * (1 + lvl * .22 * p.z);
      g.globalAlpha = Math.min(1, p.a * tw * ramp * (1 + lvl * .85));
      g.drawImage(SPR[p.soft], p.x + p.ox - r, p.y + p.oy - r, r * 2, r * 2);
    }
    // light streaks: something fast passing by
    if (!nextStreak) nextStreak = t + 2600 + Math.random() * 3000;
    if (t > nextStreak && ramp > .6){ spawnStreak(); nextStreak = t + 4200 + Math.random() * 6500; }
    for (let i = streaks.length - 1; i >= 0; i--){
      const s = streaks[i]; s.x += s.vx * dt; s.y += s.vy * dt;
      const k = s.len / Math.hypot(s.vx, s.vy), x2 = s.x - s.vx * k, y2 = s.y - s.vy * k;
      if (s.x < -s.len * 2 - 50 || s.x > W + s.len * 2 + 50){ streaks.splice(i, 1); continue; }
      const gr = g.createLinearGradient(s.x, s.y, x2, y2);
      gr.addColorStop(0, 'rgba(255,255,255,' + s.a + ')'); gr.addColorStop(.25, 'rgba(210,222,255,' + s.a * .5 + ')'); gr.addColorStop(1, 'rgba(210,222,255,0)');
      g.globalAlpha = ramp; g.strokeStyle = gr; g.lineWidth = s.w; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(x2, y2); g.stroke();
    }
    // weather over the footage
    wxShow += ((wxKind ? 1 : 0) - wxShow) * Math.min(1, dt * .6);
    if (drops.length || flakes.length){
      const wind = Y.mouse.seen ? Y.mouse.nx * 60 : 0;
      if (drops.length){
        g.globalCompositeOperation = 'lighter'; g.strokeStyle = '#dfe6f5'; g.lineCap = 'round';
        for (const d of drops){
          const vx = -110 + wind - d.z * 60;
          d.y += d.v * dt; d.x += vx * dt;
          if (d.y > H + 40 || d.x < -120 || d.x > W + 120) dropSeed(d, false);
          const k = d.len / d.v;
          g.globalAlpha = d.a * wxShow * ramp; g.lineWidth = d.w;
          g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x - vx * k, d.y - d.len); g.stroke();
        }
      }
      if (flakes.length){
        g.globalCompositeOperation = 'lighter';
        for (const f of flakes){
          f.y += f.v * dt; f.x += (Math.sin(t * .001 * f.sw + f.ph) * 22 * (.4 + f.z) + wind * .5 * f.z) * dt;
          if (f.y > H + 12) flakeSeed(f, false);
          if (f.x < -12) f.x = W + 10; else if (f.x > W + 12) f.x = -10;
          g.globalAlpha = f.a * wxShow * ramp;
          g.drawImage(SPR[f.z > .55 ? 1 : 0], f.x - f.r * 2, f.y - f.r * 2, f.r * 4, f.r * 4);
        }
      }
    }
    if (wxKind === 'storm'){                                // far-off lightning: two quick flickers, rarely
      if (!nextBolt) nextBolt = t + 5000 + Math.random() * 9000;
      if (t > nextBolt){ flash = 1; nextBolt = t + 7000 + Math.random() * 12000; setTimeout(() => { flash = Math.max(flash, .7); }, 120); }
    }
    if (flash > .01){
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = flash * .22 * ramp; g.fillStyle = '#e8edff'; g.fillRect(0, 0, W, H);
      flash *= Math.pow(.0009, dt);
    }
    // faint spectrum along the bottom edge while music plays
    const sp = Y.spectrum;
    if (sp && Y.playing){
      g.globalCompositeOperation = 'source-over';
      const step = W < 600 ? 9 : 12, n = Math.ceil(W / step), bins = Math.floor(sp.length * .7), maxH = Math.min(76, H * .1);
      for (let i = 0; i < n; i++){
        const u = Math.abs(i / (n - 1) - .5) * 2;                       // mirrored from the centre
        const v = sp[Math.min(bins - 1, Math.floor(u * u * bins))] / 255;
        const h = 2 + v * v * maxH;
        g.globalAlpha = (.05 + v * .13) * ramp;
        g.fillStyle = '#fff'; g.fillRect(i * step + 1, H - h, step - 3, h);
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  raf = requestAnimationFrame(frame);
}
function start(){ if (!raf && fxOn && !document.hidden && Y.entered){ last = 0; raf = requestAnimationFrame(frame); } }
function stop(clear){ if (raf){ cancelAnimationFrame(raf); raf = 0; } if (clear && g) g.clearRect(0, 0, W, H); }
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(build, 120); });
document.addEventListener('visibilitychange', () => { syncVideo(); document.hidden ? stop() : start(); });
build();

/* ---------- pointer position (shared) ---------- */
addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  const m = Y.mouse; m.x = e.clientX; m.y = e.clientY; m.seen = true;
  m.nx = e.clientX / innerWidth * 2 - 1; m.ny = e.clientY / innerHeight * 2 - 1;
}, { passive: true });

/* ---------- custom cursor: dot + trailing ring, magnetic on small controls ---------- */
(() => {
  if (!fine) return;
  const dot = document.createElement('div'), ring = document.createElement('div');
  dot.id = 'c-dot'; ring.id = 'c-ring'; dot.setAttribute('aria-hidden', 'true'); ring.setAttribute('aria-hidden', 'true');
  body.append(ring, dot);
  const MAG = '.soc a, .pl-btn, .dc-open, .sub a, .sub button, .pop-head button, .page-nav a, .page-nav button, .go, [data-mag]';
  const HOV = 'a, button, [role="button"], [role="slider"], input, .tracks button, .dl';
  let x = -100, y = -100, rx = -100, ry = -100, w = 34, h = 34, tw = 34, th = 34, mag = null, shown = false, loopId = 0, down = false;
  function target(el){
    const m = el && el.closest ? el.closest(MAG) : null;
    if (m !== mag){ if (mag) mag.style.translate = ''; mag = m; }
    const hov = !!(m || (el && el.closest && el.closest(HOV)));
    ring.classList.toggle('hov', hov);
    const gate = body.classList.contains('pre');
    dot.classList.toggle('hide', !!m);
    if (m){ const r = m.getBoundingClientRect(); tw = Math.max(34, r.width + 10); th = Math.max(34, r.height + 10); }
    else if (el && el.closest && el.closest('input[type="range"], .seek')){ tw = th = 22; }
    else if (gate){ tw = th = 64; }
    else { tw = th = hov ? 46 : 34; }
  }
  const press = on => { down = on; ring.classList.toggle('down', on); if (!loopId) loopId = requestAnimationFrame(loop); };
  addEventListener('mousemove', e => {
    x = e.clientX; y = e.clientY;
    if (down && !e.buttons) press(false);                          // a release we never heard about (drag, new tab)
    if (!shown){ shown = true; rx = x; ry = y; root.classList.add('cc'); }
    dot.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    target(e.target);
    if (!loopId) loopId = requestAnimationFrame(loop);
  }, { passive: true });
  addEventListener('mousedown', () => press(true));
  ['mouseup', 'dragend', 'blur'].forEach(ev => addEventListener(ev, () => press(false)));
  document.addEventListener('dragstart', e => e.preventDefault());  // nothing here is meant to be dragged
  document.addEventListener('mouseleave', () => root.classList.add('c-out'));
  document.addEventListener('mouseenter', () => root.classList.remove('c-out'));
  addEventListener('blur', () => root.classList.add('c-out'));
  addEventListener('focus', () => root.classList.remove('c-out'));
  let lt = 0;
  function loop(t){
    loopId = 0;
    const dt = Math.min(.05, lt ? (t - lt) / 1000 : .016); lt = t;
    let gx = x, gy = y;
    if (mag && mag.isConnected){
      const r = mag.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      gx = cx + (x - cx) * .22; gy = cy + (y - cy) * .22;           // ring settles on the control
      if (fxOn) mag.style.translate = ((x - cx) * .16).toFixed(1) + 'px ' + ((y - cy) * .16).toFixed(1) + 'px';   // control leans to the cursor
    }
    const k = fxOn ? 1 - Math.exp(-dt * 16) : 1, ks = 1 - Math.exp(-dt * 18);   // same feel at 60 Hz and 240 Hz
    const pw = down ? tw * .84 : tw, ph = down ? th * .84 : th;     // pressing shrinks the ring's size, never its position
    rx += (gx - rx) * k; ry += (gy - ry) * k; w += (pw - w) * ks; h += (ph - h) * ks;
    ring.style.width = w.toFixed(1) + 'px'; ring.style.height = h.toFixed(1) + 'px'; ring.style.borderRadius = (Math.min(w, h) / 2).toFixed(1) + 'px';
    ring.style.transform = 'translate3d(' + (rx - w / 2).toFixed(1) + 'px,' + (ry - h / 2).toFixed(1) + 'px,0)';
    if (Math.abs(gx - rx) > .1 || Math.abs(gy - ry) > .1 || Math.abs(pw - w) > .2 || Math.abs(ph - h) > .2 || mag) loopId = requestAnimationFrame(loop); else lt = 0;
  }
  Y.cursorRefresh = () => { target(document.elementFromPoint(x, y)); if (!loopId) loopId = requestAnimationFrame(loop); };
})();

/* ---------- osd: new york clock + rec timer ---------- */
const clock = $('#clock'), tc = $('#tc');
let recStart = 0;
function tick(){
  if (clock){
    try{ clock.textContent = new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }); }catch(e){}
  }
  if (tc && recStart){
    const s = Math.floor((Date.now() - recStart) / 1000), p = n => String(n).padStart(2, '0');
    tc.textContent = p(Math.floor(s / 3600)) + ':' + p(Math.floor(s / 60) % 60) + ':' + p(s % 60);
  }
}
tick(); setInterval(tick, 1000);

/* ---------- occasional vhs tracking glitch on big type ---------- */
(() => {
  const els = document.querySelectorAll('[data-glitch]'); if (!els.length) return;
  (function again(){
    setTimeout(() => {
      if (fxOn && !document.hidden && Y.entered && !body.classList.contains('entering')) els.forEach(el => {
        el.classList.add('glitch'); setTimeout(() => el.classList.remove('glitch'), 340);
      });
      again();
    }, 5200 + Math.random() * 8200);
  })();
})();

/* ---------- pages call this once the visitor is "in" ---------- */
Y.enter = () => {
  Y.entered = true; recStart = recStart || Date.now(); tick();
  syncVideo(); start();
};
if (Y.entered) Y.enter();

})();
