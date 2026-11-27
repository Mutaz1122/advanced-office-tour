// Advanced Petrochemical office — both floors in one walk. Each floor is its own baked model in its own DWG frame;
// the player lives in the ground-floor frame, the first floor sits at +4.50 m and its frame is shifted by META.ffdx.
import * as THREE from './lib/three.module.js';
import { GLTFLoader } from './lib/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from './lib/addons/loaders/DRACOLoader.js';
// phones (iPhone Safari above all) get a lighter build: half-size lightmaps, 512 px textures; errors show on the entry screen instead of a blank page
const MOB = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const fail = msg => { const el = document.getElementById('pct'); if (el) { el.textContent = msg; el.style.color = '#e8b4a0'; } };
addEventListener('error', e => fail('تعذّر التحميل: ' + (e.message || 'خطأ')));
addEventListener('unhandledrejection', e => fail('تعذّر التحميل: ' + ((e.reason && e.reason.message) || e.reason || 'خطأ')));
const prog = document.getElementById('prog'), pct = document.getElementById('pct'); const setProg = f => { prog.style.width = Math.round(f * 100) + '%'; pct.textContent = Math.round(f * 100) + '%'; };
const SUF = new URLSearchParams(location.search).get('d'); const DS = SUF ? '_' + SUF : '';        // ?d=r1 -> trial bakes in vg_r1/, vf_r1/
const LV = { g: { D: `vg${DS}/`, info: 'gf_info.json', z: 0, name: 'الدور الأرضي' }, f: { D: `vf${DS}/`, info: 'ff_info.json', z: 4.5, name: 'الدور الأول' } };
for (const k in LV) {
  const L = LV[k]; L.V = await fetch(L.D + 'version.json', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ v: 0 }));
  L.Q = `?v=${L.V.v}`; L.META = await fetch(L.D + 'meta.json' + L.Q).then(r => r.json());
  L.INFO = await fetch(L.info, { cache: 'no-store' }).then(r => r.json()); L.dx = k === 'f' ? (L.META.ffdx || 0) : 0;
}
// ---------------------------------------------------------------- renderer
const canvas = document.createElement('canvas'); document.body.prepend(canvas);
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('ذاكرة الرسوم في الجهاز امتلأت — أعد فتح الصفحة'); document.getElementById('veil').classList.remove('off'); });
const glp = canvas.getContext('webgl2'); const dbg = glp && glp.getExtension('WEBGL_debug_renderer_info');
const GPU = dbg ? glp.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ''; const HI = /nvidia|radeon rx|geforce|apple m\d/i.test(GPU);
const renderer = new THREE.WebGLRenderer({ canvas, context: glp, antialias: HI, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, HI ? 1.75 : 1.25)); renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.37;
const LENS = .8;                                 // 0.8x: a slightly wider lens than a 1x phone camera, more of each room in view
const lensFov = base => 2 * Math.atan(Math.tan(base * Math.PI / 360) / LENS) * 180 / Math.PI;
const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, .05, 300); cam.rotation.order = 'YXZ';
// ---------------------------------------------------------------- load both floors
const tl = new THREE.TextureLoader();
const loadTex = (url, srgb = true) => new Promise((res, rej) => tl.load(url, t => { t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, rej));
const draco = new DRACOLoader(); draco.setDecoderPath('./lib/draco/'); const gl = new GLTFLoader(); gl.setDRACOLoader(draco);
let loaded = 0; const parts = { g: 0, f: 0 }; const upd = () => setProg(.9 * (parts.g + parts.f) / 2);
const [gG, gF, sky, logoTex] = await Promise.all([
  ...['g', 'f'].map(k => new Promise((res, rej) => gl.load(LV[k].D + 'office.glb' + LV[k].Q, g => { parts[k] = 1; upd(); res(g); }, e => { if (e.total) { parts[k] = .8 * e.loaded / e.total; upd(); } }, rej))),
  new Promise(res => tl.load(LV.g.D + 'sky.jpg' + LV.g.Q, t => { t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; res(t); }, undefined, () => res(null))),
  new Promise(res => tl.load('v/logo_white.png', t => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; res(t); }, undefined, () => res(null)))]);
LV.g.gltf = gG; LV.f.gltf = gF;
if (sky) scene.background = sky;
const pmrem = new THREE.PMREMGenerator(renderer); const ENV = sky ? pmrem.fromEquirectangular(sky).texture : null;
const LOGO = { logo_warm: 0xffd9a8, logo_white: 0xffffff, logo_gold: 0xc9a66b };
const glassMat = frost => new THREE.MeshPhysicalMaterial({ color: frost ? 0xf2f4f4 : 0xe8f0f0, transparent: true, opacity: frost ? .78 : .1, roughness: frost ? .6 : .02, metalness: 0,
  envMap: ENV, envMapIntensity: frost ? .2 : .9, depthWrite: false, side: THREE.DoubleSide });
const GLASS = glassMat(false), FROST = glassMat(true);
const DOORS = [];
for (const k of ['g', 'f']) {
  const L = LV[k], META = L.META, K = META.K; L.LM = {};
  await Promise.all(Object.keys(META.groups).filter(g => META.groups[g]).map(g => loadTex(`${L.D}lm_${g}${MOB ? '_m' : ''}.jpg${L.Q}`).then(t => { t.channel = 1; L.LM[g] = t; }).catch(() => 0)));
  if (MOB) {                                     // textures down to 512 px before they reach the GPU
    const seen = new Set();
    L.gltf.scene.traverse(o => { if (!o.isMesh) return; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) for (const k of ['map', 'emissiveMap']) {
      const t = m[k]; if (!t || seen.has(t) || !t.image) continue; seen.add(t); const im = t.image, w = im.width, h = im.height, sc = 512 / Math.max(w, h);
      if (sc >= 1) continue; const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * sc)); c.height = Math.max(1, Math.round(h * sc));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); if (im.close) im.close(); t.image = c; t.needsUpdate = true; } });
  }
  const root = L.gltf.scene; L.root = root; scene.add(root); root.position.set(-L.dx, L.z, 0); root.updateMatrixWorld(true);
  const PER = new Map(); const own = (m, grp) => { const key = m.uuid + '|' + grp; if (!PER.has(key)) PER.set(key, m.clone()); return PER.get(key); };
  const vcol = m => { const b = new THREE.MeshBasicMaterial({ map: m.map || null, color: (m.color ? m.color.clone() : new THREE.Color(1, 1, 1)).multiplyScalar(K), vertexColors: true,
    transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest || 0, side: m.side, envMap: (m.roughness < .3 || m.metalness > .5) ? ENV : null, reflectivity: m.metalness > .5 ? .6 : .08 }); b.name = m.name; return b; };
  const DN = new Map(META.doors.map(d => [d.name, d])); L.groups = {};
  root.traverse(o => {
    if (META.groups.hasOwnProperty(o.name)) L.groups[o.name] = o;
    if (!o.isMesh) return;
    let g = o; while (g && !META.groups.hasOwnProperty(g.name) && !DN.has(g.name)) g = g.parent;
    const grp = g ? g.name : ''; const isDoor = !!(g && DN.has(g.name)); const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map(m0 => { let m = m0; const name = (m.name || '').replace(/\.\d+$/, '');
      if (LOGO[name] !== undefined) return new THREE.MeshBasicMaterial({ color: LOGO[name], map: logoTex, transparent: true, alphaTest: .05, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      if (/glass/i.test(name) || grp.endsWith('glass')) return /frost/i.test(name) ? FROST : GLASS;
      if (grp.endsWith('emit')) { const c = (m.emissive && m.emissive.getHex()) ? m.emissive : (m.color || new THREE.Color(1, 1, 1)); return new THREE.MeshBasicMaterial({ color: c, map: m.emissiveMap || m.map || null, toneMapped: false }); }
      if (isDoor || (META.vbake || []).includes(grp)) return vcol(m);
      m = own(m, grp); if (L.LM[grp]) { m.lightMap = L.LM[grp]; m.lightMapIntensity = K * Math.PI; }
      m.envMap = ENV; m.envMapIntensity = (m.roughness < .45 || m.metalness > .5) ? .45 : 0.0; if (m.map) m.map.anisotropy = HI ? 8 : 4;
      m.side = THREE.FrontSide; return m; });
    if (isDoor && o.geometry.attributes.color) {          // one even light level per leaf: the per-vertex bake streaks on flat veneer
      const ca = o.geometry.attributes.color; const mean = new THREE.Color(0, 0, 0);
      for (let i = 0; i < ca.count; i++) { mean.r += ca.getX(i); mean.g += ca.getY(i); mean.b += ca.getZ(i); }
      mean.multiplyScalar(1 / Math.max(1, ca.count));
      const dd = DN.get(g.name);
      if (dd && dd.kind === 'lift') mean.setRGB(.24, .24, .24);         // lift leaves sit half inside the wall pocket: their bake is meaningless
      else { const lo = .1; mean.r = Math.max(mean.r, lo); mean.g = Math.max(mean.g, lo); mean.b = Math.max(mean.b, lo); }
      for (const m of out) if (m.isMeshBasicMaterial && m.vertexColors) { m.vertexColors = false; m.color.multiply(mean); m.envMap = null; m.needsUpdate = true; }   // no outdoor sky in door / lift steel
    }
    if (!isDoor && (META.vbake || []).includes(grp) && o.geometry.attributes.color) {      // foliage with alpha / translucent shaders bakes to black
      const ca = o.geometry.attributes.color; let s_ = 0, n_ = 0;
      for (let i = 0; i < ca.count; i += 3) { s_ += ca.getX(i) + ca.getY(i) + ca.getZ(i); n_ += 3; }
      if (n_ && s_ / n_ < .012) for (const m of out) if (m.vertexColors) { m.vertexColors = false; if (/lea(f|ves)/i.test(m.name)) m.color.setRGB(.11, .19, .06); else m.color.multiplyScalar(.24); m.needsUpdate = true; }
    }
    o.material = Array.isArray(o.material) ? out : out[0];
    if (!isDoor) { o.matrixAutoUpdate = false; o.updateMatrix(); }
  });
  for (const d of META.doors) { const n = root.getObjectByName(d.name); if (!n) continue;
    DOORS.push({ n, d, lv: k, cx: (d.span[0] + d.span[2]) / 2 - L.dx, cy: (d.span[1] + d.span[3]) / 2, t: 0, hold: 0, base: n.rotation.y, pos: n.position.clone() }); }
  // collision grid
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = `${L.D}grid_g.png${L.Q}`; });
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const dd = x.getImageData(0, 0, img.width, img.height).data; const a = new Uint8Array(img.width * img.height);
  for (let i = 0; i < a.length; i++) a[i] = dd[i * 4] > 127 ? 1 : 0;
  L.G = { a, w: img.width, h: img.height, res: META.grid.res };
  // distance (in cells) from every cell to the nearest blocked one: an exact clearance test instead of sampling a few points round the walker
  { const w = img.width, h = img.height, D = new Float32Array(w * h), R2 = Math.SQRT2;
    for (let q = 0; q < D.length; q++) D[q] = a[q] ? 0 : 1e6;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const q = j * w + i; if (!D[q]) continue; let d = D[q];
      if (i > 0) d = Math.min(d, D[q - 1] + 1); else d = Math.min(d, 1);
      if (j > 0) { d = Math.min(d, D[q - w] + 1); if (i > 0) d = Math.min(d, D[q - w - 1] + R2); if (i < w - 1) d = Math.min(d, D[q - w + 1] + R2); } else d = Math.min(d, 1);
      D[q] = d; }
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) { const q = j * w + i; if (!D[q]) continue; let d = D[q];
      if (i < w - 1) d = Math.min(d, D[q + 1] + 1); else d = Math.min(d, 1);
      if (j < h - 1) { d = Math.min(d, D[q + w] + 1); if (i < w - 1) d = Math.min(d, D[q + w + 1] + R2); if (i > 0) d = Math.min(d, D[q + w - 1] + R2); } else d = Math.min(d, 1);
      D[q] = d; }
    L.G.D = D; }
  L.STAIRS = (META.stairs || []).map((S, i) => ({ ...S, lv: k, main: k === 'g' && i === 0 }));
}
// ---------------------------------------------------------------- lifts: centre-opening landing doors; the cab carries you between floors
const LIFTS = [];
for (const D_ of DOORS) {
  if (D_.d.kind !== 'lift') continue;
  const dx = LV[D_.lv].dx, c = D_.d.cab, cab = [c[0] - dx, c[1], c[2] - dx, c[3]], key = Math.round((cab[0] + cab[2]) * 2) + ':' + Math.round((cab[1] + cab[3]) * 2);
  let F = LIFTS.find(f => f.key === key);
  if (!F) { F = { key, cab, at: 'g', t: { g: 0, f: 0 }, want: { g: 0, f: 0 }, leaves: { g: [], f: [] }, open: {}, busy: false, idle: 0 }; LIFTS.push(F); }
  const o = D_.d.open; F.open[D_.lv] = [o[0] - dx, o[1], o[2] - dx, o[3]]; F.leaves[D_.lv].push(D_); D_.lift = F;
}
const inRect = (r, x, y, m = 0) => x >= r[0] - m && x <= r[2] + m && y >= r[1] - m && y <= r[3] + m;
const liftBlocked = (k, x, y, m = .02) => LIFTS.some(F => F.open[k] && F.t[k] < .85 && inRect(F.open[k], x, y, m));
const liftEl = document.getElementById('lift'), fadeEl = document.getElementById('fade'), fadeT = document.getElementById('fadeT');
const wait = ms => new Promise(r => setTimeout(r, ms));
let liftCur = null;
async function ride(F, to) {
  if (F.busy || to === P.lv) return; F.busy = true; liftEl.classList.remove('on');
  F.want[P.lv] = 0; await wait(1300);
  fadeT.textContent = LV[to].name; fadeEl.classList.add('on'); await wait(900);
  P.lv = to; P.z = LV[to].z; zs = P.z; F.at = to; F.t[to] = 0; await wait(1400);
  fadeEl.classList.remove('on'); await wait(500); F.want[to] = 1; F.idle = 0; F.busy = false;
}
liftEl.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => liftCur && ride(liftCur, b.dataset.lf));
function lifts(dt) {
  let cabOf = null;
  for (const F of LIFTS) {
    const k = P.st ? null : P.lv, inside = k && inRect(F.cab, P.x, P.y, -.05);
    if (inside) cabOf = F;
    if (!F.busy && k) {
      const o = F.open[k], near = o && Math.hypot(P.x - (o[0] + o[2]) / 2, P.y - (o[1] + o[3]) / 2) < 1.7;
      if (near || inside) {
        F.idle = 0;
        if (F.at === k) F.want[k] = 1;
        else if (!F.calling) { F.calling = true; setTimeout(() => { F.at = k; F.calling = false; }, 2200); }   // the car comes down / up first
      } else if ((F.idle += dt) > 1.2) F.want.g = F.want.f = 0;
    }
    for (const lv of ['g', 'f']) {
      F.t[lv] += (F.want[lv] - F.t[lv]) * Math.min(1, dt * 2.6); if (Math.abs(F.want[lv] - F.t[lv]) < .002) F.t[lv] = F.want[lv];
      const e = F.t[lv] * F.t[lv] * (3 - 2 * F.t[lv]);
      for (const D_ of F.leaves[lv]) D_.n.position.set(D_.pos.x + D_.d.slide[0] * e, D_.pos.y, D_.pos.z - D_.d.slide[1] * e);
    }
  }
  if (cabOf !== liftCur) { liftCur = cabOf; liftEl.classList.toggle('on', !!cabOf); }
  if (liftCur) liftEl.querySelectorAll('[data-lf]').forEach(b => b.classList.toggle('on', b.dataset.lf === P.lv));
}
// the ground floor's stairwell tops (shaft walls, lids) would sit inside the first floor: hide them
for (const k of Object.keys(LV.g.groups)) if (k.startsWith('x_')) LV.g.groups[k].visible = false;
if (LV.f.groups.site) LV.f.groups.site.visible = false;        // the paving belongs to the ground floor only
// ---------------------------------------------------------------- geometry queries (x, y in the ground-floor frame)
const RAD = .24;
const blockedL = (L, x, y) => { const G = L.G, xx = x + L.dx; const i = Math.floor(xx * G.res), j = G.h - 1 - Math.floor(y * G.res); if (i < 0 || j < 0 || i >= G.w || j >= G.h) return true; return G.a[j * G.w + i] === 1; };
const inReg = (S, x, y, m = 0) => { const r = S.region, xx = x + LV[S.lv].dx; return xx >= r[0] - m && xx <= r[2] + m && y >= r[1] - m && y <= r[3] + m; };
const hmS = (S, x, y) => { const xx = x + LV[S.lv].dx; const i = Math.floor((xx - S.box[0]) * S.res), j = Math.floor((y - S.box[1]) * S.res);
  if (i < 0 || j < 0 || i >= S.w || j >= S.h) return -1; return S.hm[j * S.w + i]; };
function freeLevel(k, x, y, rad = RAD) {
  const L = LV[k], G = L.G, i = Math.floor((x + L.dx) * G.res), j = G.h - 1 - Math.floor(y * G.res);
  if (i < 0 || j < 0 || i >= G.w || j >= G.h) return false;
  if ((G.D[j * G.w + i] - .5) / G.res < rad) return false;               // nearest blocked cell's edge closer than the walker's radius
  if (L.STAIRS.some(S => inReg(S, x, y, rad))) return false;
  return !liftBlocked(k, x, y, rad);
}
function freeStair(S, x, y, zabs) {
  const L = LV[S.lv];
  for (let i = 0; i < 9; i++) { const a = i * Math.PI / 4, r = i === 8 ? 0 : RAD * .8, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    // at the top of the main stair, off the flights, you stand on the first floor: its walls apply, not the ground floor's
    if (S.main && zabs > 4.0 && !inReg(S, px, py)) { if (blockedL(LV.f, px, py)) return false; continue; }
    // high on the flights the ground-floor walls below (under the landing) do not apply: the height map rules there
    if (blockedL(L, px, py) && !(zabs - L.z > 3.0 && inReg(S, px, py))) return false; const h = hmS(S, px, py);
    if (inReg(S, px, py) || zabs - L.z > 1) { if (h < 0 || Math.abs(L.z + h - zabs) > .45) return false; } }
  return true;
}
// ---------------------------------------------------------------- labels
function roomAt(k, x, y) {
  const I = LV[k].INFO, xx = x + LV[k].dx;
  for (const r of I.rooms) if (xx >= r[0] && xx <= r[2] && y >= r[1] && y <= r[3]) return [r[4], r[5]];
  for (const r of I.zones) if (xx >= r[0] && xx <= r[2] && y >= r[1] && y <= r[3]) return [r[4], r[5]];
  return ['الممر', 'Corridor'];
}
// ---------------------------------------------------------------- player
const NODES = [...LV.g.INFO.nodes.map(n => ({ ...n, lv: 'g' })), ...LV.f.INFO.nodes.map(n => ({ ...n, lv: 'f', x: n.x - LV.f.dx }))];
const EYE = 1.6; const startN = NODES.find(n => n.id === (location.hash.slice(1) || 'ent')) || NODES[0];
const P = { x: startN.x, y: startN.y, lv: startN.lv, z: LV[startN.lv].z, st: null, yaw: 0, pitch: -.04, tyaw: 0, tpitch: -.04, bob: 0, vx: 0, vy: 0 };
const setYawFromAz = az => { P.yaw = P.tyaw = -az * Math.PI / 180; }; setYawFromAz(startN.yaw);
const keys = {}; addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyM') togglePlan(); if (e.code === 'Escape') planEl.classList.remove('on');
  if (liftCur && (e.code === 'Digit1' || e.code === 'Numpad1')) ride(liftCur, 'f'); if (liftCur && (e.code === 'Digit0' || e.code === 'KeyG')) ride(liftCur, 'g'); hideHint(); });
addEventListener('keyup', e => keys[e.code] = false);
let drag = null;
const joy = document.getElementById('joy'), knob = joy.querySelector('i'); const J = { x: 0, y: 0, id: null, cx: 0, cy: 0, t: 0, mx: 0 };
addEventListener('touchstart', () => { document.body.classList.add('touch'); document.getElementById('hint').textContent = 'إبهامك يسار الشاشة للمشي · اسحب يمينها للتلفّت · المس الأرض لتمشي لها'; }, { once: true });
const JR = 58;                                   // joystick radius (px)
canvas.addEventListener('pointerdown', e => {
  hideHint();
  if (e.pointerType === 'touch' && e.clientX < innerWidth * .45 && J.id === null) {          // floating joystick under the thumb
    J.id = e.pointerId; J.cx = e.clientX; J.cy = e.clientY; J.t = performance.now(); J.mx = 0; J.x = J.y = 0;
    joy.style.left = J.cx + 'px'; joy.style.top = J.cy + 'px'; knob.style.transform = ''; joy.classList.add('on'); try { canvas.setPointerCapture(e.pointerId); } catch (_) {} stopAuto(); return;
  }
  if (drag) return;
  drag = { x: e.clientX, y: e.clientY, id: e.pointerId, t: performance.now(), mx: 0 }; canvas.classList.add('drag'); try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId === J.id) {
    const dx = (e.clientX - J.cx) / JR, dy = (e.clientY - J.cy) / JR, l = Math.hypot(dx, dy) || 1e-6; J.mx = Math.max(J.mx, l * JR);
    const m = Math.max(0, Math.min(1, (Math.min(l, 1) - .12) / .88));          // small dead zone, full speed at the rim
    J.x = dx / l * m; J.y = dy / l * m; const kl = Math.min(l, 1); knob.style.transform = `translate(${dx / l * kl * JR * .62}px,${dy / l * kl * JR * .62}px)`; return;
  }
  if (!drag || e.pointerId !== drag.id) return; const k = (e.pointerType === 'touch' ? .0048 : .0038);
  drag.mx += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
  P.tyaw += (e.clientX - drag.x) * k; P.tpitch = Math.max(-1.2, Math.min(1.2, P.tpitch + (e.clientY - drag.y) * k)); drag.x = e.clientX; drag.y = e.clientY; });
const endPtr = e => {
  if (e.pointerId === J.id) {
    const tap = J.mx < 8 && performance.now() - J.t < 300; J.id = null; J.x = J.y = 0; joy.classList.remove('on'); if (tap) tapAt(e); return;
  }
  if (drag && e.pointerId === drag.id) { if (drag.mx < 7 && performance.now() - drag.t < 350) tapAt(e); drag = null; canvas.classList.remove('drag'); }
};
canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
// ---------------------------------------------------------------- doors
const ray = new THREE.Raycaster();
function tapAt(e) {
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), cam);
  const roots = ['g', 'f'].filter(k => LV[k].root.visible).map(k => LV[k].root);
  const hits = ray.intersectObjects(roots, true).filter(h => h.object.visible && !(h.object.material && h.object.material.transparent && h.object.material.opacity < .5));
  if (!hits.length) return;
  const h0 = hits[0]; let o = h0.object, D_ = null; while (o && !(D_ = DOORS.find(d => d.n === o))) o = o.parent;
  if (D_ && !D_.lift && h0.distance < 6) { D_.hold = D_.t > .5 ? -1 : 1; return; }
  if (P.st) return;                                                       // on a stair: keep manual control
  walkTo(h0.point.x, -h0.point.z);
}
// ---------------------------------------------------------------- walk-to (tap the floor or a piece of furniture)
const AUTO = { path: null, i: 0, stuck: 0, lastD: 0 };
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
const ring = new THREE.Mesh(new THREE.RingGeometry(.16, .21, 40), ringMat); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 5; scene.add(ring);
function stopAuto() { AUTO.path = null; }
function walkTo(tx, ty) {
  const lv = P.lv, C = .15, M_ = 5;
  const x0 = Math.min(P.x, tx) - M_, y0 = Math.min(P.y, ty) - M_, nx = Math.ceil((Math.max(P.x, tx) + M_ - x0) / C), ny = Math.ceil((Math.max(P.y, ty) + M_ - y0) / C);
  const cache = new Int8Array(nx * ny).fill(-1);
  const PR = RAD + .08;                         // plan with a margin: the walk itself uses RAD, so a planned path never grazes a jamb
  const fp = (x, y) => freeLevel(lv, x, y, PR) && freeLevel(lv, x, y, RAD * .6);
  const si = Math.floor((P.x - x0) / C), sj = Math.floor((P.y - y0) / C);
  const ok = (i, j) => { if (i < 0 || j < 0 || i >= nx || j >= ny) return false; const k = j * nx + i;
    if (cache[k] < 0) { const x = x0 + (i + .5) * C, y = y0 + (j + .5) * C; cache[k] = (Math.abs(i - si) <= 2 && Math.abs(j - sj) <= 2 ? freeLevel(lv, x, y) : fp(x, y)) ? 1 : 0; }   // near the start: the walker's own radius
    return cache[k] === 1; };
  // goal: the free cell nearest the tapped point (furniture / walls: stop next to it)
  let gi = Math.floor((tx - x0) / C), gj = Math.floor((ty - y0) / C), best = null;
  for (let r = 0; r <= 8 && !best; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r || !ok(gi + di, gj + dj)) continue; const d = Math.hypot(di, dj); if (!best || d < best[2]) best = [gi + di, gj + dj, d]; }
  if (!best) return; gi = best[0]; gj = best[1];
  // A* (octile)
  const N = nx * ny, g = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N); const start = sj * nx + si; g[start] = 0;
  const hf = (i, j) => { const dx = Math.abs(i - gi), dy = Math.abs(j - gj); return Math.max(dx, dy) + .414 * Math.min(dx, dy); };
  // binary heap of [f, i, j]
  const H = [[hf(si, sj), si, sj]];
  const push = v => { H.push(v); let c = H.length - 1; while (c) { const p_ = (c - 1) >> 1; if (H[p_][0] <= H[c][0]) break; [H[p_], H[c]] = [H[c], H[p_]]; c = p_; } };
  const pop = () => { const top = H[0], last = H.pop(); if (H.length) { H[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < H.length && H[l][0] < H[m][0]) m = l; if (r < H.length && H[r][0] < H[m][0]) m = r; if (m === c) break; [H[m], H[c]] = [H[c], H[m]]; c = m; } } return top; };
  let found = false, it = 0;
  while (H.length && it++ < 250000) {
    const [, ci, cj] = pop(); const ck0 = cj * nx + ci; if (closed[ck0]) continue; closed[ck0] = 1;
    if (ci === gi && cj === gj) { found = true; break; }
    const ck = cj * nx + ci;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const ni = ci + di, nj = cj + dj; if (!ok(ni, nj)) continue;
      if (di && dj && (!ok(ci + di, cj) || !ok(ci, cj + dj))) continue;
      const nk = nj * nx + ni, ng = g[ck] + (di && dj ? 1.414 : 1);
      if (ng < g[nk]) { g[nk] = ng; from[nk] = ck; push([ng + hf(ni, nj), ni, nj]); }
    }
  }
  if (!found) return;
  let pts = []; for (let k = gj * nx + gi; k !== -1 && k !== start; k = from[k]) pts.push([x0 + (k % nx + .5) * C, y0 + (Math.floor(k / nx) + .5) * C]);
  pts.reverse();
  // smooth: keep a point only when the straight line to the next one would hit something
  const los = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / .05); for (let q = 1; q <= n; q++) if (!fp(a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n)) return false; return true; };
  const sm = []; let cur = [P.x, P.y], q = 0;
  while (q < pts.length) { let far = q; for (let r = pts.length - 1; r > q; r--) if (los(cur, pts[r])) { far = r; break; } sm.push(pts[far]); cur = pts[far]; q = far + 1; }
  AUTO.path = sm; AUTO.i = 0; AUTO.stuck = 0; AUTO.lastD = 1e9;
  const end = sm[sm.length - 1]; ring.position.set(end[0], LV[lv].z + .02, -end[1]); ringMat.opacity = .85; ring.scale.setScalar(1);
}
function doors(dt) {
  for (const D_ of DOORS) {
    if (D_.lift) continue;
    const near = Math.abs(P.z - LV[D_.lv].z) < 2; const dist = near ? Math.hypot(P.x - D_.cx, P.y - D_.cy) : 99;
    let want = dist < 1.7 ? 1 : 0;
    if (D_.hold === 1) { want = 1; if (dist > 6) D_.hold = 0; } else if (D_.hold === -1) { want = 0; if (dist > 3) D_.hold = 0; }
    if (dist < .9) want = 1;
    if (want === 0 && D_.t < .001) continue;
    D_.t += (want - D_.t) * Math.min(1, dt * (want ? 3.2 : 2.2));
    const e = D_.t * D_.t * (3 - 2 * D_.t); D_.n.rotation.y = D_.base + D_.d.sign * e * Math.PI / 2 * .97;
  }
}
// ---------------------------------------------------------------- movement: on a floor, or on a stair (height map)
function tryMove(nx, ny) {
  if (!P.st) {
    if (freeLevel(P.lv, nx, ny) || (!freeLevel(P.lv, P.x, P.y) && freeLevel(P.lv, nx, ny, RAD * .6))) { P.x = nx; P.y = ny; return true; }
    for (const S of LV[P.lv].STAIRS) if (inReg(S, nx, ny, RAD)) {
      const h = inReg(S, nx, ny) ? hmS(S, nx, ny) : 0;
      if (h >= 0 && Math.abs(LV[P.lv].z + h - P.z) < .35 && freeStair(S, nx, ny, LV[P.lv].z + h)) { P.st = S; P.x = nx; P.y = ny; P.z = LV[P.lv].z + h; return true; }
    }
    // from the first floor onto the top of the main stair
    if (P.lv === 'f') { const S = LV.g.STAIRS[0]; if (S && Math.abs(hmS(S, nx, ny) - 4.5) < .2 && freeStair(S, nx, ny, 4.5)) { P.st = S; P.lv = 'g'; P.x = nx; P.y = ny; P.z = 4.5; return true; } }
    if (nx !== P.x && freeLevel(P.lv, nx, P.y)) { P.x = nx; return true; }
    if (ny !== P.y && freeLevel(P.lv, P.x, ny)) { P.y = ny; return true; }
    return false;
  }
  const S = P.st, L = LV[S.lv];
  const go = (x, y) => {
    if (!inReg(S, x, y)) {
      if (P.z - L.z < .35 && !inReg(S, x, y, RAD) && freeLevel(S.lv, x, y, RAD * .6)) { P.st = null; P.lv = S.lv; P.x = x; P.y = y; P.z = L.z; return true; }
      if (S.main && P.z > 4.3 && freeLevel('f', x, y, RAD * .6)) { P.st = null; P.lv = 'f'; P.x = x; P.y = y; P.z = LV.f.z; return true; }
    }
    const h = (inReg(S, x, y) || P.z - L.z > 1) ? hmS(S, x, y) : 0; if (h < 0) return false; const z = L.z + h;
    if (Math.abs(z - P.z) > .45 || !freeStair(S, x, y, z)) return false;
    P.x = x; P.y = y; P.z = z; return true;
  };
  return go(nx, ny) || (nx !== P.x && go(nx, P.y)) || (ny !== P.y && go(P.x, ny));
}
let roomCur = null; const roomEl = document.getElementById('room'), flrEl = document.getElementById('flr');
function hud() {
  const lvNow = P.z > 2.6 ? 'f' : 'g';
  const r = P.st ? ['الدرج', 'Stair'] : roomAt(P.lv, P.x, P.y); const key = r[0] + r[1];
  if (key !== roomCur) { roomCur = key; roomEl.classList.add('fade'); setTimeout(() => { roomEl.querySelector('.ar').textContent = r[0]; roomEl.querySelector('.en').textContent = r[1]; roomEl.classList.remove('fade'); }, 250); }
  flrEl.textContent = LV[lvNow].name;
}
// show only the floor(s) you can see: the one you are on, both around the stair
const MS = LV.g.STAIRS[0];
function cull() {
  const nearStair = MS && Math.hypot(P.x - (MS.region[0] + MS.region[2]) / 2, P.y - (MS.region[1] + MS.region[3]) / 2) < 9;
  LV.g.root.visible = P.lv === 'g' && !P.st || !!P.st || nearStair || P.z < 2.6;
  LV.f.root.visible = P.lv === 'f' || !!P.st || nearStair || P.z > 2.6;
}
let zs = P.z;
const step = dt => {
  const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - J.y;
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + J.x;
  if (keys.ArrowLeft) P.tyaw += 1.6 * dt; if (keys.ArrowRight) P.tyaw -= 1.6 * dt;
  const sp = (keys.ShiftLeft || keys.ShiftRight ? 3.3 : 1.9);
  let f_ = f, s_ = s;
  if (f || s || J.id !== null) stopAuto();
  if (AUTO.path) {                                     // walk-to: head for the next waypoint, turn the view gently the same way
    const w = AUTO.path[AUTO.i], dx = w[0] - P.x, dy = w[1] - P.y, d = Math.hypot(dx, dy);
    if (d < .12) { AUTO.i++; if (AUTO.i >= AUTO.path.length) stopAuto(); }
    else {
      const az = Math.atan2(-dx, dy); let da = az - P.tyaw; da = Math.atan2(Math.sin(da), Math.cos(da)); P.tyaw += da * Math.min(1, dt * 3.2);
      const fx_ = -Math.sin(P.yaw), fy_ = Math.cos(P.yaw), rx_ = Math.cos(P.yaw), ry_ = Math.sin(P.yaw), sl = Math.min(1, d / .5);
      f_ = (dx * fx_ + dy * fy_) / d * sl; s_ = (dx * rx_ + dy * ry_) / d * sl;
      AUTO.stuck = d < AUTO.lastD - .002 ? 0 : AUTO.stuck + dt; AUTO.lastD = d; if (AUTO.stuck > 1.2) stopAuto();
    }
  }
  ringMat.opacity = AUTO.path ? Math.min(.85, ringMat.opacity + dt * 3) : Math.max(0, ringMat.opacity - dt * 2.5);
  const fx = -Math.sin(P.yaw), fy = Math.cos(P.yaw), rx = Math.cos(P.yaw), ry = Math.sin(P.yaw);
  let tvx = (fx * f_ + rx * s_) * sp, tvy = (fy * f_ + ry * s_) * sp; const l = Math.hypot(tvx, tvy); if (l > sp) { tvx *= sp / l; tvy *= sp / l; }
  const a = 1 - Math.exp(-dt * 9); P.vx += (tvx - P.vx) * a; P.vy += (tvy - P.vy) * a;
  const moving = Math.hypot(P.vx, P.vy) > .05;
  if (moving) { const n = Math.ceil(Math.hypot(P.vx, P.vy) * dt / .04); for (let i = 0; i < n; i++) if (!tryMove(P.x + P.vx * dt / n, P.y + P.vy * dt / n)) { P.vx *= .5; P.vy *= .5; break; } }
  P.bob += moving ? dt * 7.5 * Math.hypot(P.vx, P.vy) / 1.9 : 0;
  const k = 1 - Math.exp(-dt * 14); P.yaw += (P.tyaw - P.yaw) * k; P.pitch += (P.tpitch - P.pitch) * k;
  zs += (P.z - zs) * Math.min(1, dt * 10);
  doors(dt); lifts(dt);
};
function place() { cam.position.set(P.x, zs + EYE + Math.sin(P.bob) * .018, -P.y); cam.rotation.set(P.pitch, P.yaw, 0); }
// ---------------------------------------------------------------- plan
const planEl = document.getElementById('plan'), planImg = document.getElementById('planImg'); const PX = { ox: 20, oy: 1142.5, ppm: 25, w: 1712, h: 1162 };
let planLv = 'g';
function drawPlan(k) {
  planLv = k; planImg.src = `plan_${k}.jpg`; const wrap = planEl.querySelector('.wrap'); wrap.querySelectorAll('.dot,.lbl,.me').forEach(e => e.remove());
  document.querySelectorAll('[data-pf]').forEach(b => b.classList.toggle('on', b.dataset.pf === k));
  const dx = LV[k].dx;
  for (const n of NODES.filter(n => n.lv === k)) {
    const px = (PX.ox + (n.x + dx) * PX.ppm) / PX.w * 100, py = (PX.oy - n.y * PX.ppm) / PX.h * 100;
    const d = document.createElement('div'); d.className = 'dot'; d.style.left = px + '%'; d.style.top = py + '%'; d.title = n.ar; d.onclick = () => jump(n); wrap.appendChild(d);
    const lb = document.createElement('div'); lb.className = 'lbl'; lb.style.right = (100 - px) + '%'; lb.style.top = py + '%'; lb.textContent = n.ar; wrap.appendChild(lb);
  }
  if ((P.z > 2.6 ? 'f' : 'g') === k) { const me = document.createElement('div'); me.className = 'me'; me.innerHTML = '<i></i>'; me.style.left = (PX.ox + (P.x + dx) * PX.ppm) / PX.w * 100 + '%'; me.style.top = (PX.oy - P.y * PX.ppm) / PX.h * 100 + '%';
    me.querySelector('i').style.transform = `rotate(${180 - P.yaw * 180 / Math.PI}deg)`; wrap.appendChild(me); }
}
function togglePlan() { if (planEl.classList.toggle('on')) drawPlan(P.z > 2.6 ? 'f' : 'g'); }
function jump(n) { stopAuto(); planEl.classList.remove('on'); P.x = n.x; P.y = n.y; P.lv = n.lv; P.st = null; P.z = LV[n.lv].z; zs = P.z; P.vx = P.vy = 0; setYawFromAz(n.yaw); P.pitch = P.tpitch = -.04; }
document.getElementById('planBtn').onclick = togglePlan; document.getElementById('planX').onclick = () => planEl.classList.remove('on');
document.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => drawPlan(b.dataset.pf));
// ---------------------------------------------------------------- warm-up and loop
const hintEl = document.getElementById('hint'); function hideHint() { hintEl.style.opacity = 0; }
scene.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { for (const k of ['map', 'lightMap']) if (m[k]) renderer.initTexture(m[k]); }); });
place(); LV.g.root.visible = LV.f.root.visible = true; renderer.compile(scene, cam); cull(); renderer.render(scene, cam);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = lensFov(innerWidth < innerHeight ? 80 : 70); cam.updateProjectionMatrix(); });
dispatchEvent(new Event('resize'));
let last = performance.now(), running = true;
function frame(now) { requestAnimationFrame(frame); const dt = Math.min(.05, (now - last) / 1000); last = now; if (!running) return; step(dt); place(); cull(); hud(); renderer.render(scene, cam); }
requestAnimationFrame(frame);
setProg(1); const enter = document.getElementById('enter'); document.getElementById('veil').classList.add('ready'); enter.classList.add('on');
enter.onclick = () => { document.getElementById('veil').classList.add('off'); setTimeout(hideHint, 6000); };
window.__walk = { P, keys, step, place, draw: () => { place(); cull(); hud(); renderer.render(scene, cam); }, jump: id => jump(NODES.find(n => n.id === id)),
  tp: (lv, x, y, yaw = 0, pitch = -.04) => { P.lv = lv; P.st = null; P.x = x - LV[lv].dx; P.y = y; P.z = LV[lv].z; zs = P.z; P.vx = P.vy = 0; setYawFromAz(yaw); P.pitch = P.tpitch = pitch; }, GPU, renderer, scene, cam, LV, DOORS, LIFTS, ride, walkTo, AUTO, tryMove, freeLevel, hmS };
