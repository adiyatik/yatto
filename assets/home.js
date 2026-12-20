/* ==========================================================================
   yatto.lol — home page: entrance, wordmark, discord card, bio, player,
   lyrics, shortcuts, views, weather.   Content lives in index.html
   (window.YATTO_CONFIG); this file is the machinery.
   ========================================================================== */
(() => {
'use strict';

const Y = window.YATTO, cfg = window.YATTO_CONFIG || {};
const $ = id => document.getElementById(id);
const root = document.documentElement, body = document.body;
const store = {
  get(k, s){ try{ return (s ? sessionStorage : localStorage).getItem(k); }catch(e){ return null; } },
  set(k, v, s){ try{ (s ? sessionStorage : localStorage).setItem(k, v); }catch(e){} }
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad2 = n => String(n).padStart(2, '0');
const fmt = s => !isFinite(s) || s < 0 ? '0:00' : Math.floor(s / 60) + ':' + pad2(Math.floor(s % 60));

/* ==========================================================================
   wordmark: split into letters, fit to the viewport
   ========================================================================== */
const stage = $('stage'), wrap = $('wordWrap'), word = $('word'), halo = $('halo'), gate = $('gate'), dock = $('dock');
const TEXT = word.dataset.text || word.textContent;
word.textContent = '';
const letters = [...TEXT].map((c, i) => {
  const s = document.createElement('span'); s.className = 'ch'; s.style.setProperty('--i', i); s.setAttribute('aria-hidden', 'true'); s.textContent = c;
  word.appendChild(s); return s;
});

function fit(){
  const vw = root.clientWidth, vh = innerHeight;
  const fs0 = parseFloat(getComputedStyle(word).fontSize) || 100, ratio = word.offsetWidth / fs0;
  if (!ratio) return;
  const frac = vw < 560 ? .88 : vw < 1000 ? .78 : .68;             // share of the viewport width the wordmark takes
  const fs = Math.max(40, Math.min(vw * frac / ratio, vh * (vh < 820 ? .29 : .34)));
  root.style.setProperty('--word-fs', fs.toFixed(1) + 'px');
  layoutGate();
}
function layoutGate(){
  if (!body.classList.contains('pre')) return;
  const vh = innerHeight, s = root.clientWidth < 560 ? .8 : .66;
  const h = wrap.offsetHeight, cy = stage.offsetTop + wrap.offsetTop + h / 2, target = vh * .5 - Math.min(28, vh * .04);
  root.style.setProperty('--gate-s', s);
  root.style.setProperty('--gate-dy', (target - cy).toFixed(1) + 'px');
  const below = target + h * s / 2 + clamp(vh * .03, 14, 30);
  gate.querySelector('.gate-line').style.top = below.toFixed(0) + 'px';
  gate.querySelector('.gate-hint').style.top = (below + 22).toFixed(0) + 'px';
}
let fitRaf = 0;
addEventListener('resize', () => { if (!fitRaf) fitRaf = requestAnimationFrame(() => { fitRaf = 0; fit(); }); });

/* dock height → page padding, so nothing ever sits under the player */
function dockSize(){ root.style.setProperty('--dock-h', dock.offsetHeight + 'px'); layoutGate(); }
if ('ResizeObserver' in window) new ResizeObserver(dockSize).observe(dock);
dockSize();

/* ==========================================================================
   player
   ========================================================================== */
let TRACKS = (cfg.tracks || []).filter(t => t && t.src);
let N = TRACKS.length;
const nameOf = t => t.song || (t.title || '').split(' — ')[0] || 'untitled';
const artistOf = t => (t.artist || (t.title || '').split(' — ')[1] || '') + (t.feat ? ' ft. ' + t.feat : '');
/* songs listed in the config whose file isn't in /music/ yet are quietly left out */
async function prune(){
  if (N < 2) return;
  const ok = await Promise.all(TRACKS.map(t => Promise.race([
    fetch(t.src, { method: 'HEAD' }).then(r => r.ok || r.status === 405, () => true),
    new Promise(r => setTimeout(() => r(true), 3500))
  ])));
  TRACKS = TRACKS.filter((t, i) => ok[i]); N = TRACKS.length;
}

const audio = new Audio(); audio.preload = 'metadata';
const seek = $('seek'), volEl = $('vol'), vinyl = $('vinyl');
let ti = 0, wantPlay = false, errors = 0;
let shuffle = false, repeat = 'all', lyricsOn = true, vol = .5, muted = false;
try{
  const p = JSON.parse(store.get('yatto-player') || '{}');
  if (typeof p.shuffle === 'boolean') shuffle = p.shuffle;
  if (['off', 'all', 'one'].includes(p.repeat)) repeat = p.repeat;
  if (typeof p.lyrics === 'boolean') lyricsOn = p.lyrics;
  const v = parseFloat(store.get('yatto-vol')); if (v >= 0 && v <= 1) vol = v;
}catch(e){}
const savePrefs = () => store.set('yatto-player', JSON.stringify({ shuffle, repeat, lyrics: lyricsOn }));

/* --- web audio: analyser for the visuals, gain for volume (also works on iOS) --- */
let ctx = null, gain = null, analyser = null, freq = null;
function initGraph(){
  if (ctx || !N) return;
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  try{
    ctx = new AC();
    const src = ctx.createMediaElementSource(audio);
    analyser = ctx.createAnalyser(); analyser.fftSize = 256; analyser.smoothingTimeConstant = .62; analyser.minDecibels = -78; analyser.maxDecibels = -8;
    gain = ctx.createGain();
    src.connect(analyser); analyser.connect(gain); gain.connect(ctx.destination);
    freq = new Uint8Array(analyser.frequencyBinCount); Y.spectrum = freq;
    applyVol();
  }catch(e){ ctx = gain = analyser = null; applyVol(); }
}
function wake(){ if (ctx && ctx.state !== 'running'){ const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } }
function applyVol(){
  const v = muted ? 0 : vol;
  if (gain){ audio.volume = 1; gain.gain.value = v * v; }      // squared: feels linear to the ear
  else { try{ audio.volume = v; }catch(e){} }
}

/* --- transport --- */
function play(){
  if (!N) return;
  wantPlay = true; wake();
  if (!audio.getAttribute('src')) return;                        // still booting: load() will start it
  const p = audio.play(); if (p && p.catch) p.catch(() => paint());
}
function pause(){ wantPlay = false; audio.pause(); }
function toggle(){ audio.paused ? play() : pause(); }
function load(i, autoplay){
  if (!N) return;
  ti = ((i % N) + N) % N;
  const t = TRACKS[ti];
  audio.src = t.src;
  $('trkTitle').textContent = nameOf(t);
  $('trkArtist').textContent = artistOf(t) || '\u00a0';
  $('trkNo').textContent = 'track ' + pad2(ti + 1) + ' / ' + pad2(N);
  if (t.art) vinyl.style.setProperty('--art', 'url("' + t.art + '")'); else vinyl.style.removeProperty('--art');
  marquee(); paintList(); paintTime(); loadLyrics(ti); session();
  if (autoplay) play(); else paint();
}
function pick(dir){
  if (shuffle && N > 1){ let r; do { r = Math.floor(Math.random() * N); } while (r === ti); return r; }
  return ti + dir;
}
function next(){ load(pick(1), wantPlay || !audio.paused); }
function prev(){
  if (audio.currentTime > 3 || N < 2){ audio.currentTime = 0; paintTime(); }
  else load(pick(-1), wantPlay || !audio.paused);
}
function seekBy(s){ if (isFinite(audio.duration) && audio.seekable.length){ audio.currentTime = clamp(audio.currentTime + s, 0, audio.duration - .25); paintTime(); } }

audio.addEventListener('ended', () => {
  if (repeat === 'one'){ audio.currentTime = 0; play(); }
  else if (repeat === 'all' || shuffle || ti < N - 1) load(pick(1), true);
  else { wantPlay = false; audio.currentTime = 0; paint(); }
});
audio.addEventListener('error', () => {
  if (!audio.src || ++errors > N){ wantPlay = false; paint(); return; }
  Y.toast("couldn't load that track");
  if (N > 1) load(ti + 1, wantPlay); else { wantPlay = false; paint(); }
});
audio.addEventListener('playing', () => { errors = 0; });

/* --- painting --- */
const PLAY = '<path d="M4.5 2.2l9.5 5.8-9.5 5.8z"/>', PAUSE = '<path d="M3.6 2.4h3.1v11.2H3.6zM9.3 2.4h3.1v11.2H9.3z"/>';
function paint(){
  const on = !audio.paused && !audio.ended;
  $('ppIc').innerHTML = on ? PAUSE : PLAY;
  $('pp').setAttribute('aria-label', on ? 'Pause' : 'Play');
  body.classList.toggle('playing', on); Y.playing = on;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = on ? 'playing' : 'paused';
}
let dragging = false;
function paintTime(){
  const d = audio.duration, c = audio.currentTime || 0, p = isFinite(d) && d > 0 ? c / d : 0;
  if (!dragging){ seek.style.setProperty('--p', (p * 100).toFixed(2) + '%'); $('cur').textContent = fmt(c); }
  $('dur').textContent = fmt(d);
  seek.setAttribute('aria-valuenow', Math.round(p * 100));
  seek.setAttribute('aria-valuetext', fmt(c) + ' of ' + fmt(d));
}
['play', 'pause', 'playing', 'waiting', 'emptied'].forEach(ev => audio.addEventListener(ev, paint));
['timeupdate', 'durationchange', 'loadedmetadata', 'seeked'].forEach(ev => audio.addEventListener(ev, paintTime));

function marquee(){
  const box = $('trkTitleBox'), span = $('trkTitle');
  box.classList.remove('mq');
  requestAnimationFrame(() => {
    const over = span.offsetWidth - box.clientWidth;
    if (over > 4){ box.style.setProperty('--mq-x', -(over + 14) + 'px'); box.style.setProperty('--mq-t', Math.max(5, over / 14) + 's'); box.classList.add('mq'); }
  });
}
addEventListener('resize', marquee);

/* --- seek bar: click, drag, keys --- */
function seekAt(e){
  const r = seek.getBoundingClientRect(), p = clamp((e.clientX - r.left) / r.width, 0, 1);
  seek.style.setProperty('--p', (p * 100).toFixed(2) + '%');
  if (isFinite(audio.duration)){ $('cur').textContent = fmt(p * audio.duration); return p * audio.duration; }
  return null;
}
seek.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  dragging = true; seek.classList.add('drag');
  try{ seek.setPointerCapture(e.pointerId); }catch(_){}
  seekAt(e); e.preventDefault();
});
seek.addEventListener('pointermove', e => { if (dragging) seekAt(e); });
function seekEnd(e){
  if (!dragging) return;
  const t = seekAt(e); dragging = false; seek.classList.remove('drag');
  if (t !== null) audio.currentTime = Math.min(t, audio.duration - .25);
  paintTime();
}
seek.addEventListener('pointerup', seekEnd);
seek.addEventListener('pointercancel', () => { dragging = false; seek.classList.remove('drag'); paintTime(); });
seek.addEventListener('keydown', e => {
  if (e.key === 'Home'){ audio.currentTime = 0; e.preventDefault(); }
  if (e.key === 'End' && isFinite(audio.duration)){ audio.currentTime = audio.duration - 1; e.preventDefault(); }
});

/* --- volume --- */
const SPK = '<path class="f" d="M1.8 6h2.6L8 3v10L4.4 10H1.8z"/>';
function volIcon(){
  const v = muted ? 0 : vol;
  const ic = SPK + (v === 0 ? '<path d="M10.8 6l3.6 4M14.4 6l-3.6 4"/>'
    : '<path d="M10.5 5.8a3.2 3.2 0 0 1 0 4.4"/>' + (v > .5 ? '<path d="M12.3 3.8a6 6 0 0 1 0 8.4"/>' : ''));
  $('volIc').innerHTML = ic; $('muteIc').innerHTML = ic;
  $('mute').setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
}
function setVol(v, quiet){
  vol = clamp(Math.round(v * 100) / 100, 0, 1);
  if (vol > 0 && muted && !quiet) muted = false;
  volEl.value = vol; volEl.style.setProperty('--v', vol * 100 + '%');
  $('volNum').textContent = Math.round(vol * 100);
  applyVol(); volIcon(); store.set('yatto-vol', vol);
}
function setMute(m){ muted = m; applyVol(); volIcon(); }
volEl.addEventListener('input', () => setVol(+volEl.value));
$('mute').onclick = () => { if (vol === 0 && muted) setVol(.5); setMute(!muted); };

/* --- shuffle / repeat --- */
function paintModes(){
  $('shuf').setAttribute('aria-pressed', String(shuffle));
  const r = $('rep'); r.setAttribute('aria-pressed', String(repeat !== 'off')); r.dataset.mode = repeat;
  r.setAttribute('aria-label', 'Repeat: ' + repeat);
}
function toggleShuffle(){ shuffle = !shuffle; paintModes(); savePrefs(); Y.toast('shuffle ' + (shuffle ? 'on' : 'off')); }
function cycleRepeat(){ repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'; paintModes(); savePrefs(); Y.toast('repeat ' + repeat); }

/* --- playlist + volume popovers --- */
const pops = { list: [$('popList'), $('listBtn')], vol: [$('popVol'), $('volBtn')] };
let openPop = null;
function setPop(name, viaKeys){
  openPop = name === openPop ? null : name;
  for (const k in pops){ const on = k === openPop; pops[k][0].classList.toggle('open', on); pops[k][1].setAttribute('aria-expanded', String(on)); }
  dock.classList.toggle('pop-open', !!openPop);
  if (openPop === 'list'){ lazyDurations(); const cur = $('tracks').querySelector('.cur button'); if (cur){ cur.scrollIntoView({ block: 'nearest' }); if (viaKeys) cur.focus(); } }
  if (openPop === 'vol' && viaKeys) volEl.focus();
}
function closePops(refocus){ if (!openPop) return false; const b = pops[openPop][1]; setPop(openPop); if (refocus) b.focus(); return true; }
$('listBtn').onclick = e => setPop('list', e.detail === 0);
$('volBtn').onclick = e => setPop('vol', e.detail === 0);
document.addEventListener('pointerdown', e => { if (openPop && !dock.contains(e.target)) closePops(); });

function paintList(){
  const ol = $('tracks');
  if (ol.children.length !== N){
    ol.innerHTML = '';
    TRACKS.forEach((t, i) => {
      const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button';
      const n = document.createElement('span'); n.className = 'n'; n.textContent = pad2(i + 1);
      const tt = document.createElement('span'); tt.className = 't'; tt.textContent = nameOf(t);
      if (artistOf(t)){ const a = document.createElement('small'); a.textContent = artistOf(t); tt.appendChild(a); }
      const d = document.createElement('span'); d.className = 'd'; d.textContent = '';
      b.append(n, tt, d); b.onclick = () => { if (i === ti) toggle(); else load(i, true); };
      li.appendChild(b); ol.appendChild(li);
    });
    $('queueLabel').textContent = 'queue · ' + N + (N === 1 ? ' track' : ' tracks');
  }
  [...ol.children].forEach((li, i) => {
    li.classList.toggle('cur', i === ti);
    li.firstChild.setAttribute('aria-current', i === ti ? 'true' : 'false');
  });
}
let durDone = false;
function lazyDurations(){
  if (durDone) return; durDone = true;
  TRACKS.slice(0, 40).forEach((t, i) => {
    const a = new Audio(); a.preload = 'metadata';
    a.addEventListener('loadedmetadata', () => { const li = $('tracks').children[i]; if (li) li.querySelector('.d').textContent = fmt(a.duration); a.removeAttribute('src'); }, { once: true });
    a.src = t.src;
  });
}

/* --- lock-screen / media keys --- */
function session(){
  if (!('mediaSession' in navigator) || !N) return;
  const t = TRACKS[ti];
  try{
    navigator.mediaSession.metadata = new MediaMetadata({ title: nameOf(t), artist: artistOf(t), album: 'yatto.lol',
      artwork: t.art ? [{ src: t.art }] : [{ src: '/og.png', sizes: '1200x630', type: 'image/png' }] });
    const h = { play, pause, previoustrack: prev, nexttrack: next, seekbackward: () => seekBy(-10), seekforward: () => seekBy(10) };
    for (const k in h) navigator.mediaSession.setActionHandler(k, h[k]);
  }catch(e){}
}

/* --- buttons --- */
$('pp').onclick = toggle; $('prev').onclick = prev; $('next').onclick = next;
$('shuf').onclick = toggleShuffle; $('rep').onclick = cycleRepeat;
/* after a mouse click, hand focus back so Space keeps meaning play / pause */
dock.addEventListener('pointerup', e => { if (e.pointerType === 'mouse'){ const b = e.target.closest('button'); if (b) setTimeout(() => b.blur(), 0); } });

/* ==========================================================================
   synced lyrics (your own .lrc, or looked up live on lrclib.net)
   ========================================================================== */
const lyr = $('lyr'), lyEls = [$('lyA'), $('lyB')];
let LY = [], lyIdx = -2, lyFor = -1, lyFlip = 0;
function parseLrc(t){
  const out = [];
  for (const line of (t || '').split('\n')){
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) out.push({ t: +m[1] * 60 + +m[2], text });
  }
  return out.sort((a, b) => a.t - b.t);
}
function lyricsVisible(){ lyr.hidden = !(lyricsOn && LY.length); $('lyrBtn').setAttribute('aria-pressed', String(lyricsOn)); }
/* each line types itself out, paced to finish well before the next line */
let typeRaf = 0;
function showLine(text, gap){
  const out = lyEls[lyFlip], inn = lyEls[lyFlip ^ 1]; lyFlip ^= 1;
  cancelAnimationFrame(typeRaf);
  out.classList.remove('in'); out.classList.add('out');
  inn.style.transition = 'none'; inn.className = ''; inn.textContent = ''; void inn.offsetWidth; inn.style.transition = '';
  if (!text) return;
  const chars = [...text], span = document.createTextNode(''), caret = document.createElement('i');
  caret.className = 'lc'; inn.append(span, caret); inn.classList.add('in');
  const dur = Math.max(220, Math.min(chars.length * 42, (gap || 4) * 1000 * .55, 2400));
  const t0 = performance.now();
  (function step(now){
    const n = Math.min(chars.length, Math.ceil((now - t0) / dur * chars.length));
    if (span.data.length !== n) span.data = chars.slice(0, n).join('');
    if (n < chars.length) typeRaf = requestAnimationFrame(step);
    else setTimeout(() => caret.classList.add('gone'), 900);
  })(t0);
}
async function loadLyrics(i){
  const tr = TRACKS[i]; LY = []; lyIdx = -2; lyFor = i;
  lyEls.forEach(p => { p.className = ''; p.textContent = ''; }); lyricsVisible();
  if (!tr) return;
  let lrc = '';
  try{
    if (tr.lrc) lrc = await (await fetch(tr.lrc)).text();
    else if (tr.artist && tr.song){
      const key = 'aidaid-lrc-' + tr.artist + '-' + tr.song;
      lrc = store.get(key, true) || '';
      if (!lrc){
        const q = 'artist_name=' + encodeURIComponent(tr.artist) + '&track_name=' + encodeURIComponent(tr.song);
        const r = await fetch('https://lrclib.net/api/get?' + q);
        let j = r.ok ? await r.json() : null;
        if (!j || !j.syncedLyrics){
          const l = await (await fetch('https://lrclib.net/api/search?' + q)).json();
          j = (l || []).find(x => x.syncedLyrics);
        }
        lrc = (j && j.syncedLyrics) || '';
        if (lrc) store.set(key, lrc, true);
      }
    }
  }catch(e){}
  if (lyFor !== i) return;                 // track changed while loading
  LY = parseLrc(lrc); lyricsVisible(); syncLyrics();
}
function syncLyrics(){
  if (!LY.length || !lyricsOn) return;
  const now = audio.currentTime + (+cfg.lyricsOffset || 0) - (+(TRACKS[ti] || {}).offset || 0);
  let i = -1;
  for (let k = 0; k < LY.length && LY[k].t <= now; k++) i = k;
  if (i === lyIdx) return;
  lyIdx = i;
  const gap = i >= 0 && LY[i + 1] ? LY[i + 1].t - LY[i].t : 4;
  showLine(i >= 0 ? (LY[i].text || '· · ·') : '', gap);
}
audio.addEventListener('timeupdate', syncLyrics);
setInterval(() => { if (!audio.paused) syncLyrics(); }, 120);
function toggleLyrics(){
  lyricsOn = !lyricsOn; savePrefs(); lyIdx = -2; lyricsVisible(); syncLyrics();
  Y.toast(LY.length || !lyricsOn ? 'lyrics ' + (lyricsOn ? 'on' : 'off') : 'no synced lyrics for this track');
}
$('lyrBtn').onclick = toggleLyrics;

/* ==========================================================================
   keyboard shortcuts
   ========================================================================== */
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (body.classList.contains('pre') || body.classList.contains('leaving')){
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar'){ e.preventDefault(); enter(); }
    return;
  }
  const el = document.activeElement, tag = el ? el.tagName : '';
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && el.type !== 'range') || (el && el.isContentEditable)) return;
  const onButton = tag === 'BUTTON' || tag === 'A';              // Space / Enter belong to the focused control
  const onRange = tag === 'INPUT';                               // arrows belong to the focused slider
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let used = true;
  switch (k){
    case ' ': case 'Spacebar': if (onButton){ used = false; break; } toggle(); break;
    case 'ArrowLeft':  if (onRange){ used = false; break; } seekBy(-5); break;
    case 'ArrowRight': if (onRange){ used = false; break; } seekBy(5); break;
    case 'ArrowUp':    if (onRange){ used = false; break; } setVol(vol + .05); Y.toast('volume ' + Math.round(vol * 100)); break;
    case 'ArrowDown':  if (onRange){ used = false; break; } setVol(vol - .05); Y.toast('volume ' + Math.round(vol * 100)); break;
    case 'n': next(); break;
    case 'p': prev(); break;
    case 'm': setMute(!muted); Y.toast(muted ? 'muted' : 'sound on'); break;
    case 's': toggleShuffle(); break;
    case 'r': cycleRepeat(); break;
    case 'l': toggleLyrics(); break;
    case 'Escape': used = closePops(true); break;
    default: used = false;
  }
  if (used) e.preventDefault();
});

/* ==========================================================================
   entrance
   ========================================================================== */
let saved = null; try{ saved = JSON.parse(store.get('yatto-pos', true) || 'null'); }catch(e){}

function enter(){
  if (!body.classList.contains('pre') || body.classList.contains('leaving')) return;
  initGraph(); if (N) play();                                    // inside the click / key press, so sound is allowed
  if (document.activeElement === gate) gate.blur();
  body.classList.add('ready', 'leaving');                        // 1. the small word, line and hint cut to black
  setTimeout(() => {
    letters.forEach(l => { l.style.translate = ''; });
    body.classList.remove('pre', 'leaving'); body.classList.add('entering');   // 2. glow + dust fade up, the big word types in, the rest follows
    Y.enter();
    if (Y.cursorRefresh) Y.cursorRefresh();
  }, 230);
  setTimeout(() => { body.classList.add('on'); body.classList.remove('entering'); }, 230 + 900 + letters.length * 95 + 2600);
}
gate.addEventListener('click', enter);

/* cursor play on the entrance: a soft spotlight, and letters that lean toward it */
if (Y.fine){
  const spot = $('spot');
  gate.addEventListener('mousemove', e => {
    spot.style.opacity = 1; spot.style.transform = 'translate3d(' + e.clientX + 'px,' + e.clientY + 'px,0)';
    if (!Y.fx()) return;
    for (const l of letters){
      const r = l.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const f = Math.max(0, 1 - Math.hypot(dx, dy * .6) / 260);
      l.style.translate = (dx * f * .035).toFixed(2) + 'px ' + (-f * f * 9).toFixed(2) + 'px';
    }
  }, { passive: true });
  gate.addEventListener('mouseleave', () => { spot.style.opacity = 0; letters.forEach(l => { l.style.translate = ''; }); });
}
if (!matchMedia('(hover:hover)').matches) $('gateHint').textContent = 'tap anywhere to enter';

/* first paint: wait for the display font so the wordmark never jumps */
function ready(){
  if (body.classList.contains('ready')) return;
  fit(); body.classList.add('ready');
  if (body.classList.contains('pre')) try{ gate.focus({ preventScroll: true }); }catch(e){}
}
if (document.fonts && document.fonts.load){
  Promise.race([document.fonts.load('400 100px Anton', TEXT), new Promise(r => setTimeout(r, 1600))]).then(ready, ready);
  document.fonts.ready.then(() => { fit(); marquee(); });
} else ready();
fit();

/* ==========================================================================
   boot the player
   ========================================================================== */
setVol(vol, true); paintModes();
if (!N) dock.hidden = true;
prune().then(() => {
  if (!N){ dock.hidden = true; return; }
  const at = saved ? TRACKS.findIndex(t => t.src === saved.src) : -1;   // back from another page: pick the song up where it was
  if (at >= 0) audio.addEventListener('loadedmetadata', () => { try{ audio.currentTime = saved.t || 0; }catch(e){} }, { once: true });
  load(at >= 0 ? at : 0, wantPlay);
  addEventListener('pagehide', () => store.set('yatto-pos', JSON.stringify({ src: TRACKS[ti].src, t: audio.currentTime, on: !audio.paused }), true));
});

/* any first click / key: make sure sound is unlocked */
function gesture(){
  if (body.classList.contains('pre')) return;
  initGraph(); wake();
  if (wantPlay && audio.paused && N) play();
}
addEventListener('pointerdown', gesture, { capture: true, passive: true });
addEventListener('keydown', gesture, { capture: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

/* ==========================================================================
   audio-reactive light + parallax (runs inside the shared frame loop)
   ========================================================================== */
let px = 0, py = 0, eAvg = 0, ePeak = .05;
Y.frame.push(() => {
  let target = 0;
  if (analyser && !audio.paused){
    analyser.getByteFrequencyData(freq);
    let s = 0; for (let i = 1; i < 9; i++) s += freq[i];
    const e = s / 8 / 255;
    eAvg = eAvg ? eAvg + (e - eAvg) * .025 : e;                  // follows the song's loudness…
    const dev = e - eAvg; ePeak = Math.max(ePeak * .996, Math.abs(dev), .03);
    target = clamp(.3 * Math.min(1, e * 2) + dev / ePeak * .7, 0, 1);   // …so only the hits stand out
  }
  Y.level += (target - Y.level) * (target > Y.level ? .5 : .09);
  halo.style.opacity = (.5 + Y.level * .5).toFixed(3);
  if (Y.fine){
    const m = Y.mouse;
    px += (-m.nx * 12 - px) * .06; py += (-m.ny * 7 - py) * .06;
    word.style.translate = px.toFixed(2) + 'px ' + py.toFixed(2) + 'px';
    halo.style.transform = 'translate(' + (-px * 1.5).toFixed(1) + 'px,' + (-py * 1.5).toFixed(1) + 'px) scale(' + (1 + Y.level * .08).toFixed(3) + ')';
  }
});
(Y.onFx = Y.onFx || []).push(on => { if (!on){ Y.level = 0; word.style.translate = ''; halo.style.opacity = ''; halo.style.transform = ''; } });

/* ==========================================================================
   discord presence (lanyard) — nothing is shown that discord didn't report
   ========================================================================== */
const DISCORD_ID = cfg.discordId, DISCORD_USER = cfg.discordUser || 'palmiess';
let gotPresence = false;
function render(d){
  if (!d) return;
  gotPresence = true;
  const st = d.discord_status || 'offline', acts = d.activities || [];
  const game = acts.find(a => a.type === 0), custom = acts.find(a => a.type === 4 && a.state);
  const status = { online: 'online', idle: 'idle', dnd: 'do not disturb', offline: 'offline' }[st] || st;
  let act = '';
  if (d.listening_to_spotify && d.spotify) act = 'listening to ' + d.spotify.song + ' — ' + (d.spotify.artist || '').replace(/;/g, ',');
  else if (game) act = 'playing ' + game.name;
  else if (custom && st !== 'offline') act = custom.state;
  $('dot').className = 'dc-dot ' + st;
  setMood(st);
  $('dcStatus').textContent = status;
  $('dcAct').textContent = act; $('dcAct').hidden = !act; $('dcAct').title = act;
}
window.render = render;   // handy for testing from the console
const moodOverride = new URLSearchParams(location.search).get('mood');   // preview: ?mood=online|idle|dnd|offline
function setMood(st){
  st = moodOverride || st;
  ['online', 'idle', 'dnd', 'offline'].forEach(m => root.classList.toggle('mood-' + m, m === st));
}
if (moodOverride) setMood(moodOverride);
function connect(){
  let ws, hb;
  try{ ws = new WebSocket('wss://api.lanyard.rest/socket'); }catch(e){ return poll(); }
  ws.onmessage = ev => {
    let m; try{ m = JSON.parse(ev.data); }catch(e){ return; }
    if (m.op === 1){
      ws.send(JSON.stringify({ op: 2, d: { subscribe_to_id: DISCORD_ID } }));
      hb = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ op: 3 })), m.d.heartbeat_interval);
    } else if (m.op === 0 && (m.t === 'INIT_STATE' || m.t === 'PRESENCE_UPDATE')) render(m.d);
  };
  ws.onclose = () => { clearInterval(hb); setTimeout(connect, 5000); };
  ws.onerror = () => { try{ ws.close(); }catch(e){} };
}
async function poll(){
  try{ const j = await (await fetch('https://api.lanyard.rest/v1/users/' + DISCORD_ID)).json(); if (j.success) render(j.data); }catch(e){}
  setTimeout(poll, 15000);
}
if (DISCORD_ID) connect();
setTimeout(() => { if (!gotPresence) $('dcStatus').textContent = 'presence unavailable'; }, 9000);

async function copy(t){ try{ await navigator.clipboard.writeText(t); return true; }catch(e){ return false; } }
$('dcCopy').onclick = async () => { Y.toast(await copy(DISCORD_USER) ? 'copied @' + DISCORD_USER : '@' + DISCORD_USER); };
$('email').onclick = async e => { e.preventDefault(); if (await copy(cfg.email)) Y.toast('copied ' + cfg.email); else location.href = 'mailto:' + cfg.email; };

/* card: a small light that follows the cursor */
const dc = $('dc');
dc.addEventListener('pointermove', e => { const r = dc.getBoundingClientRect(); dc.style.setProperty('--mx', (e.clientX - r.left) + 'px'); dc.style.setProperty('--my', (e.clientY - r.top) + 'px'); }, { passive: true });

/* profile picture: no right-click save, no drag-out */
['contextmenu', 'dragstart'].forEach(ev => $('pfp').addEventListener(ev, e => e.preventDefault()));

/* minecraft head: second source, then a plain cube if both are down */
const mc = $('mc'); let mcTry = 0;
mc.onerror = () => {
  if (++mcTry === 1) mc.src = 'https://minotar.net/helm/Palmies/52.png';
  else { mc.onerror = null; mc.outerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l9 5v10l-9 5-9-5V7zm0 2.3L5.8 7.7 12 11.1l6.2-3.4zM5 9.4v6.4l6 3.3v-6.4zm14 0l-6 3.3v6.4l6-3.3z"/></svg>'; }
};

/* ==========================================================================
   typing bio
   ========================================================================== */
(async () => {
  const LINES = (cfg.bios || []).filter(Boolean); if (!LINES.length) return;
  const el = $('type'), wait = ms => new Promise(r => setTimeout(r, ms));
  while (body.classList.contains('pre')) await wait(200);
  await wait(2400);
  for (let i = 0; ; i = (i + 1) % LINES.length){
    for (const ch of LINES[i]){ el.textContent += ch; await wait(48 + Math.random() * 52); }
    await wait(2800);
    while (el.textContent){ el.textContent = el.textContent.slice(0, -1); await wait(26); }
    await wait(380);
  }
})();

/* ==========================================================================
   view counter (same counter as always, so the number carries over)
   ========================================================================== */
(async () => {
  const counted = store.get('aidaid-counted', true) === '1';
  try{
    const j = await (await fetch('https://abacus.jasoncameron.dev/' + (counted ? 'get' : 'hit') + '/aidaid.lol/visits')).json();
    if (typeof j.value === 'number'){ $('views').textContent = j.value.toLocaleString('en-US'); store.set('aidaid-counted', '1', true); }
  }catch(e){}
})();

/* ==========================================================================
   new york weather (open-meteo, no key)
   ========================================================================== */
const WX = { 0: 'clear', 1: 'clear', 2: 'cloudy', 3: 'overcast', 45: 'fog', 48: 'fog', 51: 'drizzle', 53: 'drizzle', 55: 'drizzle', 56: 'drizzle', 57: 'drizzle',
  61: 'rain', 63: 'rain', 65: 'rain', 66: 'sleet', 67: 'sleet', 71: 'snow', 73: 'snow', 75: 'snow', 77: 'snow', 80: 'showers', 81: 'showers', 82: 'showers',
  85: 'snow', 86: 'snow', 95: 'storm', 96: 'storm', 99: 'storm' };
/* code → what to draw over the footage, and how much */
const FX = { 45: ['fog', 1], 48: ['fog', 1], 51: ['rain', .25], 53: ['rain', .35], 55: ['rain', .5], 56: ['rain', .3], 57: ['rain', .5],
  61: ['rain', .45], 63: ['rain', .7], 65: ['rain', 1], 66: ['rain', .5], 67: ['rain', .8], 80: ['rain', .5], 81: ['rain', .75], 82: ['rain', 1],
  71: ['snow', .35], 73: ['snow', .65], 75: ['snow', 1], 77: ['snow', .3], 85: ['snow', .6], 86: ['snow', .95], 95: ['storm', .9], 96: ['storm', 1], 99: ['storm', 1] };
const wxOverride = new URLSearchParams(location.search).get('weather');   // preview: ?weather=rain|snow|storm|fog|clear
if (wxOverride) Y.setWeather(wxOverride === 'clear' ? null : wxOverride, .8);
async function weather(){
  try{
    const f = cfg.weatherUnit === 'fahrenheit';
    const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=40.71&longitude=-74.01&current=temperature_2m,weather_code&temperature_unit=' + (f ? 'fahrenheit' : 'celsius'));
    const c = (await r.json()).current;
    $('wx').textContent = Math.round(c.temperature_2m) + '°' + (f ? 'f' : 'c') + (WX[c.weather_code] ? ' ' + WX[c.weather_code] : '');
    $('wx').hidden = false; $('wxsep').hidden = false;
    if (!wxOverride) Y.setWeather(...(FX[c.weather_code] || [null, 0]));
  }catch(e){}
}
weather(); setInterval(weather, 10 * 60 * 1000);

})();
