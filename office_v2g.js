// Advanced Petrochemical office — both floors in one walk. Each floor is its own baked model in its own DWG frame;
// the player lives in the ground-floor frame, the first floor sits at +4.50 m and its frame is shifted by META.ffdx.
import * as THREE from './lib187/three.module.js';
import { GLTFLoader } from './lib187/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from './lib187/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from './lib187/addons/loaders/KTX2Loader.js';
import { createFX } from './gpu_v2.js?v=1796774496';
import * as G from './lib187/three.webgpu.js';
// phones (iPhone Safari above all) get a lighter build: half-size lightmaps, 512 px textures; errors show on the entry screen instead of a blank page
const MOB = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
let failLock = false;
const fail = (msg, lock) => { if (failLock) return; failLock = !!lock; const el = document.getElementById('pct'); if (el) { el.textContent = msg; el.style.color = '#e8b4a0'; } };
addEventListener('error', e => fail('تعذّر التحميل: ' + (e.message || 'خطأ')));
addEventListener('unhandledrejection', e => fail('تعذّر التحميل: ' + ((e.reason && e.reason.message) || e.reason || 'خطأ')));
const prog = document.getElementById('prog'), pct = document.getElementById('pct'); let progV = 0; const setProg = f => { f = Math.max(progV, Math.min(1, f)); progV = f; prog.style.width = Math.round(f * 100) + '%'; pct.textContent = Math.round(f * 100) + '%'; };
// after the downloads the page still builds both floors, the sun shadow and every shader (~12 s on a laptop): each step has its own band
// of the bar, and inside a band the bar creeps toward the band's end (never past it) so it does not look stuck
let phaseT = 0; const phase = (a, b) => { clearInterval(phaseT); setProg(a); phaseT = setInterval(() => setProg(progV + (b - progV) * .06), 250); };
const SUF = new URLSearchParams(location.search).get('d'); const DS = SUF ? '_' + SUF : '';        // ?d=r1 -> trial bakes in vg_r1/, vf_r1/
const LV = { g: { D: `vg${DS}/`, info: 'gf_info.json', z: 0, name: 'الدور الأرضي' }, f: { D: `vf${DS}/`, info: 'ff_info.json', z: 4.5, name: 'الدور الأول' } };
for (const k in LV) {
  const L = LV[k]; L.V = await fetch(L.D + 'version.json', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ v: 0 }));
  L.Q = `?v=${L.V.v}`; L.META = await fetch(L.D + 'meta.json' + L.Q).then(r => r.json());
  L.INFO = await fetch(L.info, { cache: 'no-store' }).then(r => r.json()); L.dx = k === 'f' ? (L.META.ffdx || 0) : 0;
  L.PJ = await fetch(L.D + 'probes.json' + L.Q).then(r => r.ok ? r.json() : null).catch(() => null);
}
// ---------------------------------------------------------------- renderer
const canvas = document.createElement('canvas'); document.body.prepend(canvas);
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('ذاكرة الرسوم في الجهاز امتلأت — أعد فتح الصفحة'); document.getElementById('veil').classList.remove('off'); });
// no WebGL 2 (2026-12-06, a client screen: "Error creating WebGL context"): the browser refused the graphics context. Usual causes: the
// GPU was blocked after an earlier crash or out-of-memory in this tab (phones), hardware acceleration off, or a very old browser.
// Try once more with low-power, then WebGPU where the browser has it, else say plainly what to do instead of a raw error.
function noGL() {
  const q = new URLSearchParams(location.search);
  if (navigator.gpu && !q.has('gpu')) { q.set('gpu', '1'); location.replace(location.pathname + '?' + q + location.hash); throw new Error('webgpu'); }
  fail(/iPhone|iPad|Android/i.test(navigator.userAgent) ? 'المتصفح أوقف الرسوم ثلاثية الأبعاد لهذه الصفحة. أغلق التبويب وافتح الرابط من جديد، وإذا استمرت أعد تشغيل المتصفح'
    : 'المتصفح لا يسمح بالرسوم ثلاثية الأبعاد الآن. فعّل «تسريع الأجهزة» في إعدادات المتصفح ثم أعد تشغيله، أو افتح الرابط في Chrome أو Edge', true);
  throw new Error('no webgl2');
}
const glp = document.createElement('canvas').getContext('webgl2'); const dbg = glp && glp.getExtension('WEBGL_debug_renderer_info');
const GPU = dbg ? glp.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ''; const HI = /nvidia|radeon rx|geforce|apple m\d/i.test(GPU);
const renderer = new G.WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', outputType: matchMedia('(dynamic-range: high)').matches ? THREE.HalfFloatType : undefined }); await renderer.init();
const TIER = new URLSearchParams(location.search).get('tier') || (MOB ? 'phone' : HI ? 'desktop' : 'laptop'); let PR = Math.min(devicePixelRatio, { phone: 2, desktop: 1.75, laptop: 1.25 }[TIER]); renderer.setPixelRatio(PR); renderer.setSize(innerWidth, innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.37;
const LENS = .8;                                 // 0.8x: a slightly wider lens than a 1x phone camera, more of each room in view
const lensFov = base => 2 * Math.atan(Math.tan(base * Math.PI / 360) / LENS) * 180 / Math.PI;
const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, .05, 300); cam.rotation.order = 'YXZ';
const FX = createFX({ renderer, scene, cam, TIER, MOB });
// ---------------------------------------------------------------- load both floors
const tl = new THREE.TextureLoader();
const loadTex = (url, srgb = true) => new Promise((res, rej) => tl.load(url, t => { t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, rej));
const draco = new DRACOLoader(); draco.setDecoderPath('./lib187/draco/'); const gl = new GLTFLoader(); gl.setDRACOLoader(draco);
const NOKTX = new URLSearchParams(location.search).get('ktx') === '0';
const ktx2 = new KTX2Loader().setTranscoderPath('./lib187/basis/').detectSupport(renderer); gl.setKTX2Loader(ktx2);
// (2026-12-07, the client: "it took 5 minutes to load") the first floor no longer holds up the entry: the ground floor (model, light
// maps, grid) loads alone and the tour opens on it; the first floor downloads behind it (loadFF at the end) and the stair and lift wait
// for it. Before: both floors, about 105 MB on a computer and 75 MB on a phone, before the first step.
const glbName = k => LV[k].V.ktx_model && !NOKTX ? 'office_ktx.glb' : 'office.glb';                 // one place for the file name: the published page swaps in the KTX2 model here
// (2026-12-08, the user: "loading everything at the start is better") both floors load before the entry again; the lazy path (loadFF,
// the stair and lift wait) stays below for a later choice but does not run while FIRST_F is true.
const FIRST_F = true;
let loaded = 0; const parts = { g: 0, f: 0 };
// ---- the loading bar counts real bytes (2026-12-08, the user: "make sure the bar shows the true share loaded"). The two models and the
// light maps are about 97 % of the entry download; their sizes come from version.json ("sizes", written by add_sizes.py at build/deploy)
// and fetch is wrapped while loading so each file's bytes are counted as they stream in. Without sizes: model downloads only, as before.
const lmExt = k => LV[k].V.ktx && !NOKTX ? 'ktx2' : 'jpg';                                                        // the published page swaps in KTX2 here
const BYTES = { want: {}, got: {} };
for (const k of ['g', 'f']) { const L = LV[k], S = L.V.sizes || {};
  const names = [glbName(k), ...Object.keys(L.META.groups).filter(g => L.META.groups[g]).map(g => `lm_${g}${MOB ? '_m' : ''}.${lmExt(k)}`)];
  for (const f of names) if (S[f]) BYTES.want[L.D + f] = S[f]; }
const BYTES_T = Object.values(BYTES.want).reduce((a, b) => a + b, 0);
const byteFrac = () => { let s_ = 0; for (const p_ in BYTES.want) s_ += Math.min(BYTES.got[p_] || 0, BYTES.want[p_]); return s_ / BYTES_T; };
const upd = () => setProg(BYTES_T ? .82 * byteFrac() : .8 * (FIRST_F ? (parts.g + parts.f) / 2 : parts.g));
const fetch0 = window.fetch;
if (BYTES_T) window.fetch = async function (u) {
  const r = await fetch0.apply(this, arguments); const path = new URL(u && u.url ? u.url : String(u), location.href).pathname;
  const p_ = Object.keys(BYTES.want).find(q => path.endsWith('/' + q)); if (!p_ || !r.ok || !r.body) return r;
  const rd = r.body.getReader(); BYTES.got[p_] = 0;
  return new Response(new ReadableStream({ async pull(c) { const { done, value } = await rd.read(); if (done) { c.close(); return; } BYTES.got[p_] += value.byteLength; upd(); c.enqueue(value); },
    cancel(e) { rd.cancel(e); } }), { status: r.status, statusText: r.statusText, headers: r.headers }); };
const loadGlb = k => new Promise((res, rej) => gl.load(LV[k].D + glbName(k) + LV[k].Q, g => { parts[k] = 1; upd(); res(g); }, e => { if (e.total) { parts[k] = .8 * e.loaded / e.total; upd(); } }, rej));
const [gG, gF, sky, logoTex] = await Promise.all([
  loadGlb('g'), FIRST_F ? loadGlb('f') : null,
  new Promise(res => tl.load(LV.g.D + 'sky.jpg' + LV.g.Q, t => { t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; res(t); }, undefined, () => res(null))),
  new Promise(res => tl.load('v/logo_white.png', t => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; res(t); }, undefined, () => res(null)))]);
LV.g.gltf = gG; LV.f.gltf = gF;
if (sky) scene.background = sky;
const pmrem = new G.PMREMGenerator(renderer); const ENV = sky ? pmrem.fromEquirectangular(sky).texture : null;
// ---------------------------------------------------------------- reflection probes (one Cycles panorama per room, projected on the room box)
const HAS_PROBES = !!(LV.g.PJ && LV.f.PJ) && new URLSearchParams(location.search).get('probes') !== '0';
const PU = { uProbeGain: { value: 1 }, uBoxMin: { value: new THREE.Vector3(-1e3, -1e3, -1e3) }, uBoxMax: { value: new THREE.Vector3(1e3, 1e3, 1e3) }, uProbePos: { value: new THREE.Vector3() }, uProbeMean: { value: .3 } };
const PROBE_MATS = [];                       // { m, k }: k scales the probe radiance for that material
const CH = THREE.ShaderChunk;
const RV_ = CH.envmap_physical_pars_fragment.includes('transformDirectionByInverseViewMatrix( reflectVec') ? 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );' : 'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );';
const ENV_PARS = CH.envmap_physical_pars_fragment.replace(RV_,
  RV_ + `
			{ // parallax correction: where does this reflection ray leave the room box, seen from the probe?
				vec3 a_ = ( uBoxMax - vWPos ) / reflectVec, b_ = ( uBoxMin - vWPos ) / reflectVec; vec3 f_ = max( a_, b_ );
				float d_ = min( min( f_.x, f_.y ), f_.z );
				bool in_ = all( greaterThan( vWPos, uBoxMin - 0.25 ) ) && all( lessThan( vWPos, uBoxMax + 0.25 ) );
				if ( in_ && d_ > 0.0 ) reflectVec = normalize( vWPos + reflectVec * d_ - uProbePos );
			}`);
// the bake already holds all diffuse light: the environment adds none where a lightmap exists; its reflection dims in dark corners
const LIGHT_MAPS = CH.lights_fragment_maps
  .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '#ifndef USE_LIGHTMAP\n\t\tiblIrradiance += getIBLIrradiance( geometryNormal );\n\t#endif')
  .replace(CH.lights_fragment_maps.includes('radiance += iblRadiance;') ? 'radiance += iblRadiance;' : 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );',
    `float pOcc_ = 1.0;
		#ifdef USE_LIGHTMAP
			pOcc_ = clamp( dot( texture2D( lightMap, vLightMapUv ).rgb, vec3( 0.3333 ) ) * lightMapIntensity / ( PI * uProbeMean ), 0.3, 1.25 );
		#endif
		` + (CH.lights_fragment_maps.includes('radiance += iblRadiance;') ? 'radiance += iblRadiance * pOcc_ * uProbeGain;' : 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * pOcc_ * uProbeGain;'));
if (!ENV_PARS.includes('uBoxMax') || !LIGHT_MAPS.includes('pOcc_')) console.error('probe shader patch did not apply to this three.js version');
function probePatch(shader) {
  Object.assign(shader.uniforms, PU);
  shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tvWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
  shader.fragmentShader = 'varying vec3 vWPos;\nuniform vec3 uBoxMin, uBoxMax, uProbePos;\nuniform float uProbeMean, uProbeGain;\n' + shader.fragmentShader
    .replace('#include <envmap_physical_pars_fragment>', ENV_PARS).replace('#include <lights_fragment_maps>', LIGHT_MAPS);
}
function useProbe(m, k = 1) { m.onBeforeCompile = sh => { probePatch(sh); FX.patch(sh, m); }; m.customProgramCacheKey = () => 'probe' + FX.key(m); PROBE_MATS.push({ m, k }); return m; }
const LOGO = { logo_warm: 0xffd9a8, logo_white: 0xffffff, logo_gold: 0xc9a66b, logo_teal: 0x2a8a90 };
// the executive lounge sign (review rv2, M12): the Arabic line above the English one, printed on a quad the bake leaves (sign_lounge)
let SIGN_M = null;
function signMat() {
  if (SIGN_M) return SIGN_M;
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 578; const tx = new THREE.CanvasTexture(cv);
  tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8;
  const draw = () => { const c = cv.getContext('2d'); c.clearRect(0, 0, cv.width, cv.height); c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.direction = 'rtl'; c.fillStyle = '#2a8a90'; c.font = '600 250px "IBM Plex Sans Arabic", Tahoma, sans-serif'; c.fillText('ثقافة التميز', 1024, 300);
    c.direction = 'ltr'; c.fillStyle = '#4a4440'; c.font = '400 120px "IBM Plex Sans Arabic", "Segoe UI", sans-serif'; c.fillText('Culture Of Excellence', 1024, 500);
    tx.needsUpdate = true; };
  draw(); if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('600 250px "IBM Plex Sans Arabic"', 'ثقافة'), document.fonts.load('400 120px "IBM Plex Sans Arabic"', 'Culture')]).then(draw, () => {});
  SIGN_M = new THREE.MeshBasicMaterial({ map: tx, transparent: true, alphaTest: .02, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
  return SIGN_M;
}
const glassMat = frost => new THREE.MeshPhysicalMaterial({ color: frost ? 0xf2f4f4 : 0xe8f0f0, transparent: true, opacity: frost ? .78 : .1, roughness: frost ? .6 : .02, metalness: 0,
  envMap: ENV, envMapIntensity: frost ? .2 : .9, depthWrite: false, side: THREE.DoubleSide });
const GLASS = glassMat(false), FROST = glassMat(true);
if (HAS_PROBES) { useProbe(GLASS, .9); useProbe(FROST, .2); }
const HAZEL = new THREE.MeshBasicMaterial({ color: 0x6e4420, transparent: true, opacity: .9, envMap: ENV, reflectivity: .12 });
const DOORS = [];
// gloss by material where the exported constant roughness is off (the design renders show satin floors and polished stone)
const GLOSS = { spc: .18, spc_ff: .18, marble_white: .14, marble_black: .12, lift_floor: .16, tile_conf: .22, white_lam: .3, acrylic_blue: .22, vinyl: .4,
  desk_wood: .38, table_wood: .32, cred_wood: .4, walnut: .42, reception_wood: .45, lift_steel: .22, steel_brushed: .28, brass: .25, metal_black: .1, black_matt: .5 };
async function setupLevel(k) {
  const L = LV[k], META = L.META, K = META.K; L.LM = {};
  await Promise.all(Object.keys(META.groups).filter(g => META.groups[g]).map(g => (L.V.ktx && !NOKTX ? ktx2.loadAsync(`${L.D}lm_${g}${MOB ? '_m' : ''}.ktx2${L.Q}`) : loadTex(`${L.D}lm_${g}${MOB ? '_m' : ''}.jpg${L.Q}`)).then(t => { t.channel = 1; L.LM[g] = t; }).catch(() => 0)));
  if (MOB) {                                     // textures down to 512 px before they reach the GPU
    const seen = new Set();
    L.gltf.scene.traverse(o => { if (!o.isMesh) return; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) for (const k of ['map', 'emissiveMap']) {
      const t = m[k]; if (!t || seen.has(t) || !t.image || t.isCompressedTexture) continue; seen.add(t); const im = t.image, w = im.width, h = im.height, sc = 512 / Math.max(w, h);
      if (sc >= 1) continue; const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * sc)); c.height = Math.max(1, Math.round(h * sc));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); if (im.close) im.close(); t.image = c; t.needsUpdate = true; } });
  }
  const root = L.gltf.scene; L.root = root; scene.add(root); root.position.set(-L.dx, L.z, 0); root.updateMatrixWorld(true);
  const PER = new Map(); const own = (m, grp) => { const key = m.uuid + '|' + grp; if (!PER.has(key)) PER.set(key, m.clone()); return PER.get(key); };
  const vcol = m => { const b = new THREE.MeshBasicMaterial({ map: m.map || null, color: (m.color ? m.color.clone() : new THREE.Color(1, 1, 1)).multiplyScalar(K), vertexColors: true,
    transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest || 0, side: m.side, envMap: (m.roughness < .3 || m.metalness > .5) ? ENV : null, reflectivity: m.metalness > .5 ? .6 : .08 }); b.name = m.name; return b; };
  const DN = new Map(META.doors.map(d => [d.name, d])); L.groups = {};
  // brushed stainless for the lift doors (one shared material): fine vertical grain in the roughness, the room's reflection probe as its light
  if (!scene.userData.liftSteel) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#b8b8b8'; x.fillRect(0, 0, 512, 64);
    for (let i = 0; i < 2600; i++) { const v = 150 + Math.random() * 90 | 0; x.fillStyle = `rgb(${v},${v},${v})`; x.globalAlpha = .08 + Math.random() * .25; x.fillRect(Math.random() * 512, 0, .6 + Math.random() * 1.6, 64); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2.2, 1); t.anisotropy = 8; scene.userData.steelGrain = t;     // 512 px over 0.45 m: grain about 1 mm
    const M_ = new THREE.MeshStandardMaterial({ color: new THREE.Color(.6, .6, .59), emissive: new THREE.Color(.05, .05, .05), metalness: 1, roughness: .3, roughnessMap: t, envMap: ENV, envMapIntensity: 1 }); M_.name = 'lift_steel_brushed';
    scene.userData.liftSteel = (typeof HAS_PROBES !== 'undefined' && HAS_PROBES && typeof useProbe === 'function') ? useProbe(M_, 1) : M_;      // a faint emissive floor: never black where the probe sees a dark corner
  }
  const liftSteel = () => scene.userData.liftSteel;
  // satin brass for the door pulls (the premium doors of 2026-12-05): a real metal lit by the room's reflection probe, never a flat yellow
  if (!scene.userData.doorBrass) {
    const M_ = new THREE.MeshStandardMaterial({ color: new THREE.Color(.72, .5, .22), emissive: new THREE.Color(.045, .03, .01), metalness: 1, roughness: .3, roughnessMap: scene.userData.steelGrain, envMap: ENV, envMapIntensity: 1 }); M_.name = 'door_brass';      // same shader program as the lift steel: no extra compile on load
    scene.userData.doorBrass = (typeof HAS_PROBES !== 'undefined' && HAS_PROBES && typeof useProbe === 'function') ? useProbe(M_, 1) : M_;
  }
  const doorBrass = () => scene.userData.doorBrass;
  // washroom mirrors (client Option 2, 2026-12-08): a true mirror lit by the room's reflection probe; its baked lightmap read as a black hole
  if (!scene.userData.mirror) {
    const M_ = new THREE.MeshStandardMaterial({ color: new THREE.Color(.82, .84, .85), emissive: new THREE.Color(.07, .075, .08), metalness: 1, roughness: .04, envMap: ENV, envMapIntensity: 1, side: THREE.DoubleSide }); M_.name = 'mirror_probe';      // the pill faces point into the wall
    scene.userData.mirror = (typeof HAS_PROBES !== 'undefined' && HAS_PROBES && typeof useProbe === 'function') ? useProbe(M_, 1) : M_;
  }
  // luxury leather for the sofas (2026-12-05, the user: "change the sofas to luxurious leather sofas"): cognac aniline leather, its creases
  // in a normal map, a soft sheen from the room probe. The lounge sofas (library model: light baked in vertex colours, so the leather
  // colour rides the emissive channel times the vertex light) and the lobby banquette (lightmapped: a plain map swap).
  if (!scene.userData.leather) {
    const tl = new THREE.TextureLoader(), tex = (f, rep, srgb) => { const t = tl.load('tex2/' + f); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = HI ? 8 : 4; return t; };
    const vm = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: new THREE.Color(K, K, K), emissiveMap: tex('leather_lux_d.jpg', 3, true), normalMap: tex('leather_lux_n.jpg', 3), normalScale: new THREE.Vector2(.7, .7),
      roughness: .5, metalness: 0, vertexColors: true, envMap: ENV, envMapIntensity: .4 }); vm.name = 'leather_lux_v';
    const vp = (typeof HAS_PROBES !== 'undefined' && HAS_PROBES && typeof useProbe === 'function') ? useProbe(vm, 1) : vm;
    const pb = vp.onBeforeCompile, pk = vp.customProgramCacheKey;
    vp.onBeforeCompile = (sh, r) => { pb.call(vp, sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n\ttotalEmissiveRadiance *= vColor.rgb;\n#endif'); };
    vp.customProgramCacheKey = () => pk.call(vp) + '|vcem';
    scene.userData.leather = { v: vp, map: tex('leather_lux_d.jpg', 2.5, true), nrm: tex('leather_lux_n.jpg', 2.5) };
  }
  const LEA = scene.userData.leather;
  // room pictures the build hung at the room box edge, which on thick walls is inside the wall (buried, or showing through a window
  // reveal): meta.artfix [x0,y0,z0,x1,y1,z1, dx, dy] in plan metres moves their frame and canvas onto the real wall face, clear of
  // windows (dx null: removed). Fixed in gf_furn.py (art_spot) for later builds, which ship no artfix.
  if (META.artfix && META.artfix.length) {
    root.updateMatrixWorld(true); const Ri = root.matrixWorld.clone().invert(), v = new THREE.Vector3(), M4 = new THREE.Matrix4(), Mi = new THREE.Matrix4();
    root.traverse(o => {
      if (!o.isMesh || Array.isArray(o.material) || !/^(art_|metal_black)/.test(o.material.name || '')) return;
      const pa = o.geometry.attributes.position, uv = o.geometry.attributes.uv1; M4.copy(Ri).multiply(o.matrixWorld); Mi.copy(M4).invert(); let hit = false;
      const corner = new Map();            // box index -> [[vertex, corner key]]: a canvas moved far takes its baked light from a picture hung right
      for (let i = 0; i < pa.count; i++) {
        v.fromBufferAttribute(pa, i).applyMatrix4(M4); const px = v.x, py = -v.z, pz = v.y;
        META.artfix.some((b, bi) => { if (!(px >= b[0] && px <= b[3] && py >= b[1] && py <= b[4] && pz >= b[2] && pz <= b[5])) return false;
          if (!corner.has(bi)) corner.set(bi, []); corner.get(bi).push([i, (px > (b[0] + b[3]) / 2 ? 1 : 0) + (pz > (b[2] + b[5]) / 2 ? 2 : 0)]);
          if (b[6] === null) v.set((b[0] + b[3]) / 2, (b[2] + b[5]) / 2, -(b[1] + b[4]) / 2); else { v.x += b[6]; v.z -= b[7] || 0; }
          v.applyMatrix4(Mi); pa.setXYZ(i, v.x, v.y, v.z); hit = true; return true; });
      }
      if (hit) { pa.needsUpdate = true; o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere(); }
      if (hit && uv && /^art_/.test(o.material.name)) {
        const far = b => b[6] !== null && (Math.abs(b[6]) > .03 || Math.abs(b[7] || 0) > .03);
        const donor = [...corner.keys()].find(bi => !far(META.artfix[bi]) && META.artfix[bi][6] !== null);
        if (donor !== undefined) { const du = {}; for (const [i, k] of corner.get(donor)) du[k] = [uv.getX(i), uv.getY(i)];
          for (const [bi, vs] of corner) if (far(META.artfix[bi])) for (const [i, k] of vs) if (du[k]) uv.setXY(i, du[k][0], du[k][1]);
          uv.needsUpdate = true; }
      }
    });
  }
  // a closed doorway keeps its old frame, which stood 6 mm proud of the panel and still read as a door (2026-12-07, the lobby -> hall
  // door the client found extra): meta.cut [x0,y0,z0,x1,y1,z1, material name] in plan metres; that material's faces in the box are hidden
  if (META.cut && META.cut.length) {
    root.updateMatrixWorld(true); const Ri = root.matrixWorld.clone().invert(), v = new THREE.Vector3(), M4 = new THREE.Matrix4(), Mi = new THREE.Matrix4();
    root.traverse(o => {
      if (!o.isMesh || Array.isArray(o.material)) return; const nm = (o.material.name || '').replace(/\.\d+$/, ''); const bs = META.cut.filter(b => b[6] === nm); if (!bs.length) return;
      const pa = o.geometry.attributes.position; M4.copy(Ri).multiply(o.matrixWorld); Mi.copy(M4).invert(); let hit = false;
      for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(M4); const px = v.x, py = -v.z, pz = v.y;
        const b = bs.find(b => px >= b[0] && px <= b[3] && py >= b[1] && py <= b[4] && pz >= b[2] && pz <= b[5]); if (!b) continue;
        v.set((b[0] + b[3]) / 2, (b[2] + b[5]) / 2, -(b[1] + b[4]) / 2).applyMatrix4(Mi); pa.setXYZ(i, v.x, v.y, v.z); hit = true; }
      if (hit) { pa.needsUpdate = true; o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere(); }
    });
  }
  root.traverse(o => {
    if (META.groups.hasOwnProperty(o.name)) L.groups[o.name] = o;
    if (!o.isMesh) return;
    let g = o; while (g && !META.groups.hasOwnProperty(g.name) && !DN.has(g.name)) g = g.parent;
    const grp = g ? g.name : ''; const isDoor = !!(g && DN.has(g.name)); const mats = Array.isArray(o.material) ? o.material : [o.material];
    const out = mats.map(m0 => { let m = m0; const name = (m.name || '').replace(/\.\d+$/, '');
      if (name === 'sign_lounge') return signMat();
      if (LOGO[name] !== undefined) return new THREE.MeshBasicMaterial({ color: LOGO[name], map: logoTex, transparent: true, alphaTest: .05, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      if (name === 'glass_hazel') return HAZEL;      // CEO TV unit (client p35): two honey-brown glass panels, not clear glass
      if (/glass/i.test(name) || grp.endsWith('glass')) return /frost/i.test(name) ? FROST : GLASS;
      if (grp.endsWith('emit')) { const c = (m.emissive && m.emissive.getHex()) ? m.emissive : (m.color || new THREE.Color(1, 1, 1)); return new THREE.MeshBasicMaterial({ color: c, map: m.emissiveMap || m.map || null, toneMapped: false }); }
      if (isDoor && DN.get(g.name).kind === 'lift' && /steel/i.test(name)) return liftSteel();      // lift leaves: brushed stainless that reflects the lobby
      if (/brass/i.test(name)) return doorBrass();      // every brass piece (pendants, pulls, trims): a baked metal reads black (rv2 m2/M9/M10)
      if (name === 'mirror_c') return scene.userData.mirror;
      if ((META.vbake || []).includes(grp) && /^LeatherBlack/.test(name)) return LEA.v;      // sofa body and seat (the throw pillows stay cream fabric)
      if ((META.vbake || []).includes(grp) && /fidle fig leaf/.test(name)) { const b_ = vcol(m); b_.color.multiply(new THREE.Color(.6, .66, .52)); return b_; }      // fiddle-leaf fig: deep natural green, not a bright plastic one
      if (isDoor || (META.vbake || []).includes(grp)) return vcol(m);
      m = own(m, grp); if (/_dk$/.test(name) && !m.userData.dk) { m.color.multiplyScalar(.17); if ('sheen' in m) m.sheen = 0; m.userData.dk = 1; }      // director carpet: charcoal (rv2 M2)
      if (L.LM[grp]) { m.lightMap = L.LM[grp]; m.lightMapIntensity = K * Math.PI; }
      m.envMap = ENV; m.envMapIntensity = (m.roughness < .45 || m.metalness > .5) ? .45 : 0.0; if (m.map) m.map.anisotropy = HI ? 8 : 4;
      if (HAS_PROBES && !m.userData.probe) { m.userData.probe = 1; const g_ = GLOSS[name]; if (g_ !== undefined) m.roughness = m.roughnessMap ? Math.min(1, g_ / .55) : g_; useProbe(m, 1); }
      if (name === 'metal_black') { m.metalness = 0; m.color.setScalar(.015); }   // TV fronts and black trims: a black metal with colour .01 reflects nothing and read as a hole in the wall (QA reviewer); glossy black glass instead
      if (name === 'fabric_sofa') { m.map = LEA.map; m.roughnessMap = null; m.color.setRGB(1, 1, 1); m.roughness = .5; m.envMapIntensity = .4; if ('sheen' in m) m.sheen = 0; m.needsUpdate = true; }      // lobby banquette in the same leather
      m.side = THREE.FrontSide; return FX.material(m, name, grp, L) || m; });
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
      if (n_ && s_ / n_ < .012) for (const m of out) if (m.vertexColors) { m.vertexColors = false; if (/lea(f|ves)/i.test(m.name)) m.color.setRGB(.11, .19, .06); else m.color.multiplyScalar(.12).multiply(new THREE.Color(.85, 1, .75)); m.needsUpdate = true; }
    }
    o.material = Array.isArray(o.material) ? out : out[0]; FX.mesh(o, grp, isDoor);
    if (!isDoor) { o.matrixAutoUpdate = false; o.updateMatrix(); }
  });
  for (const d of META.doors) { const n = root.getObjectByName(d.name); if (!n) continue;
    DOORS.push({ n, d, lv: k, cx: (d.span[0] + d.span[2]) / 2 - L.dx, cy: (d.span[1] + d.span[3]) / 2, t: 0, hold: 0, base: n.rotation.y, pos: n.position.clone() }); }
  // collision grid
  let img; for (let t = 0; !img; t++) img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = e => t < 2 ? setTimeout(() => res(null), 1500) : rej(e); i.src = `${L.D}grid_g.png${L.Q}${t ? '&r=' + t : ''}`; });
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
  L.STAIRS = (META.stairs || []).map((S, i) => trimStair({ ...S, region: S.region.slice(), lv: k, main: k === 'g' && i === 0 }));
}
// (2026-12-09, QA walk check) the emergency stairs' height maps have a 0.3 m strip without heights along the foot of the flight,
// inside the region: the walker stood on the floor at the region's edge and could not step onto the first tread. Edge lines of
// the region with (nearly) no heights are trimmed off, so the floor meets the first tread.
function trimStair(S) {
  const r = S.region, hv = (x, y) => { const i = Math.floor((x - S.box[0]) * S.res), j = Math.floor((y - S.box[1]) * S.res); return (i < 0 || j < 0 || i >= S.w || j >= S.h) ? -1 : S.hm[j * S.w + i]; };
  const st = 1 / S.res, emptyX = x => { let n = 0, e = 0; for (let y = r[1] + st / 2; y < r[3]; y += st) { n++; if (hv(x, y) < 0) e++; } return n && e / n > .5; };
  const emptyY = y => { let n = 0, e = 0; for (let x = r[0] + st / 2; x < r[2]; x += st) { n++; if (hv(x, y) < 0) e++; } return n && e / n > .5; };
  let k;                                                                   // a trimmed side gives one cell more: the tread's own edge cell is often half empty
  for (k = 0; k < 10 && emptyX(r[2] - st / 2); k++) r[2] -= st; if (k) r[2] -= st;
  for (k = 0; k < 10 && emptyX(r[0] + st / 2); k++) r[0] += st; if (k) r[0] += st;
  for (k = 0; k < 10 && emptyY(r[3] - st / 2); k++) r[3] -= st; if (k) r[3] -= st;
  for (k = 0; k < 10 && emptyY(r[1] + st / 2); k++) r[1] += st; if (k) r[1] += st;
  return S;
}
LV.f.STAIRS = [];
await setupLevel('g'); if (FIRST_F) await setupLevel('f'); phase(.84, .93);
// ---------------------------------------------------------------- probes at runtime
const PROBE_CACHE = MOB ? 5 : 10;
const PROBES = { g: [], f: [] }; let probeCur = null, probeWant = null; const probeCache = new Map();
if (HAS_PROBES) for (const k of ['g', 'f']) { const L = LV[k], kp = L.PJ.kp;
  PROBES[k] = L.PJ.probes.map(p => ({ id: k + p.id, url: L.D + p.file + L.Q, kp, mean: p.mean, room: p.kind === 'room', x: p.pos[0] - L.dx, y: p.pos[1],
    bx: [p.box[0] - L.dx, p.box[1], p.box[3] - L.dx, p.box[4]], area: (p.box[3] - p.box[0]) * (p.box[4] - p.box[1]),
    pos: new THREE.Vector3(p.pos[0] - L.dx, L.z + p.pos[2], -p.pos[1]),
    min: new THREE.Vector3(p.box[0] - L.dx, L.z + p.box[2], -p.box[4]), max: new THREE.Vector3(p.box[3] - L.dx, L.z + p.box[5], -p.box[1]) })); }
function probeFor(k, x, y) {
  let best = null;
  for (const p of PROBES[k]) if (x >= p.bx[0] && x <= p.bx[2] && y >= p.bx[1] && y <= p.bx[3] && (!best || (p.room && !best.room) || (p.room === best.room && p.area < best.area))) best = p;
  if (best && best.room) return best;
  let near = null, nd = 1e9;                       // open areas: the nearest probe whose box holds you, else simply the nearest
  for (const p of PROBES[k]) { if (p.room) continue; const d = Math.hypot(p.x - x, p.y - y) + (x >= p.bx[0] && x <= p.bx[2] && y >= p.bx[1] && y <= p.bx[3] ? 0 : 6); if (d < nd) { nd = d; near = p; } }
  return near || best;
}
function probeApply(p, tex) { if (FX.probe) FX.probe(p, tex);
  probeCur = p; PU.uBoxMin.value.copy(p.min); PU.uBoxMax.value.copy(p.max); PU.uProbePos.value.copy(p.pos); PU.uProbeMean.value = Math.max(.05, p.mean);
  for (const { m, k } of PROBE_MATS) { m.envMap = tex; m.envMapIntensity = p.kp * k; }
}
function probeLoad(p) {
  if (probeCache.has(p.id)) return Promise.resolve(probeCache.get(p.id));
  // decoded off the main thread: an <img> is decoded at upload, inside the frame (measured on Intel UHD: probe change 42 ms -> 22 ms)
  return fetch(p.url).then(r => r.blob()).then(b => createImageBitmap(b, { imageOrientation: 'flipY' })).then(bmp => {
    if (probeCache.has(p.id)) { bmp.close(); return probeCache.get(p.id); }
    const t = new THREE.Texture(bmp); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true;
    probeCache.set(p.id, t); t.userData.rt = { dispose: () => FX.release(t) };
    if (probeCache.size > PROBE_CACHE) for (const [id, tx] of probeCache) { if (probeCur && id === probeCur.id || id === p.id) continue; tx.userData.rt.dispose(); probeCache.delete(id); break; }
    return t; }).catch(() => null);
}
let probeT = 0, probeNext = null, probeIdle = 0;          // probeNext = { p, tex }: loaded, waiting for the fade-out to finish
function probes(dt) {
  if (!HAS_PROBES) return;
  const g = PU.uProbeGain;                             // reflections dip for a quarter second while the probe changes: no pop at doorways
  if (probeNext) { g.value = Math.max(0, g.value - dt / .12); if (g.value === 0) { probeApply(probeNext.p, probeNext.tex); probeNext = null; } }
  else if (g.value < 1) g.value = Math.min(1, g.value + dt / .25);
  if ((probeT -= dt) > 0) return; probeT = .2;
  const k = P.z > 2.6 ? 'f' : 'g', p = probeFor(k, P.x, P.y);
  if (p && p !== probeCur && p !== probeWant && !(probeNext && probeNext.p === p)) {
    probeWant = p; probeLoad(p).then(tex => { if (tex && probeWant === p) probeNext = { p, tex }; if (probeWant === p) probeWant = null; }); return; }
  // standing still: prefilter the nearest probes not yet cached (about 35 ms each on an integrated GPU), so the next doorway is instant
  probeIdle = Math.hypot(P.vx, P.vy) < .05 ? probeIdle + .2 : 0;
  if (probeIdle > .6 && !probeWant && !probeNext) {
    let best = null, bd = 12; for (const q of PROBES[k]) { if (probeCache.has(q.id)) continue; const d = Math.hypot(q.x - P.x, q.y - P.y); if (d < bd) { bd = d; best = q; } }
    if (best && probeCache.size < PROBE_CACHE) { probeIdle = .3; probeLoad(best); }
  }
}
// ---------------------------------------------------------------- lifts: centre-opening landing doors; the cab carries you between floors
const LIFTS = [];
function addLifts(lv) { for (const D_ of DOORS) {
  if (D_.d.kind !== 'lift' || D_.lv !== lv) continue;
  const dx = LV[D_.lv].dx, c = D_.d.cab, cab = [c[0] - dx, c[1], c[2] - dx, c[3]], key = Math.round((cab[0] + cab[2]) * 2) + ':' + Math.round((cab[1] + cab[3]) * 2);
  let F = LIFTS.find(f => f.key === key);
  if (!F) { F = { key, cab, at: 'g', t: { g: 0, f: 0 }, want: { g: 0, f: 0 }, leaves: { g: [], f: [] }, open: {}, busy: false, idle: 0 }; LIFTS.push(F); }
  const o = D_.d.open; F.open[D_.lv] = [o[0] - dx, o[1], o[2] - dx, o[3]]; F.leaves[D_.lv].push(D_); D_.lift = F;
} }
addLifts('g');
const inRect = (r, x, y, m = 0) => x >= r[0] - m && x <= r[2] + m && y >= r[1] - m && y <= r[3] + m;
const liftBlocked = (k, x, y, m = .02) => LIFTS.some(F => F.open[k] && F.t[k] < .85 && inRect(F.open[k], x, y, m));
const liftEl = document.getElementById('lift'), fadeEl = document.getElementById('fade'), fadeT = document.getElementById('fadeT');
const wait = ms => new Promise(r => setTimeout(r, ms));
let liftCur = null;
async function ride(F, to) {
  if (F.busy || to === P.lv) return; if (!LV[to].ready) { ffWait(); return; } F.busy = true; liftEl.classList.remove('on');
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
LV.g.ready = true;
// a short note while the first floor is still on its way (the visitor reached the stair top, the lift or a first-floor plan point early)
const ffNote = document.createElement('div'); ffNote.textContent = 'يُجهَّز الدور الأول… لحظات';
ffNote.style.cssText = 'position:fixed;left:50%;bottom:22%;transform:translateX(-50%);padding:10px 18px;border-radius:20px;background:rgba(10,16,24,.72);color:#fff;font:15px system-ui,sans-serif;opacity:0;transition:opacity .3s;pointer-events:none;z-index:30';
document.body.appendChild(ffNote); let ffNoteT = 0;
function ffWait() { if (LV.f.ready) return;
  const st = LV.f.state, pc = Math.min(99, Math.round(parts.f / .8 * 100));
  const tx = st === 'fail' ? 'تعذّر تحميل الدور الأول — اضغط لإعادة المحاولة' : st === 'prep' || pc >= 99 ? 'يُجهَّز الدور الأول… ثوانٍ' : `يُحمَّل الدور الأول… ${pc}%`;
  if (ffNote.textContent !== tx) ffNote.textContent = tx; ffNote.style.pointerEvents = st === 'fail' ? 'auto' : 'none'; ffNote.style.cursor = st === 'fail' ? 'pointer' : '';
  ffNote.style.opacity = 1; clearTimeout(ffNoteT); ffNoteT = setTimeout(() => ffNote.style.opacity = 0, st === 'fail' ? 8000 : 2200); }
// first-floor dressing that needs its model: built when it arrives
const headHouses = [];
function buildFF() {
if (LV.f.groups.site) LV.f.groups.site.visible = false;        // the paving belongs to the ground floor only
// the escape stairs climb on from the first floor toward the roof, which is not modelled: their tops opened on the sky (2026-12-06,
// the user's phone photos). A closed head-house over each (walls just behind the shaft walls, a lid, no floor) and a steel roof door
// on the wall beside the top step.
for (const S of LV.f.STAIRS || []) {
  const [x0, y0, x1, y1] = S.box, e = .03; let top = { h: -1, x: 0, y: 0 };
  for (let j = 0; j < S.h; j++) for (let i = 0; i < S.w; i++) { const h = S.hm[j * S.w + i]; if (h > top.h) top = { h, x: x0 + (i + .5) / S.res, y: y0 + (j + .5) / S.res }; }
  if (top.h < 1) continue;
  const z0 = 2.9, z1 = top.h + 4.5, wall = new THREE.MeshBasicMaterial({ color: new THREE.Color(.95, .9, .83), side: THREE.BackSide }), none = new THREE.MeshBasicMaterial({ visible: false });
  const g = new THREE.BoxGeometry(x1 - x0 + 2 * e, z1 - z0, y1 - y0 + 2 * e); for (const gr of g.groups) gr.materialIndex = gr === g.groups[3] ? 1 : 0;   // group 3 (bottom) left open; BoxGeometry numbers its groups 0-5, so with two materials only +x drew until this (caught by the QA hole check)
  const box = new THREE.Mesh(g, [wall, none]); box.position.set((x0 + x1) / 2, (z0 + z1) / 2, -(y0 + y1) / 2); box.name = 'headhouse';
  LV.f.root.add(box); headHouses.push(box);
  // below it, down to the ground floor: the stairwell walls have openings (a window slot without glass, the strip between the ground floor's
  // wall tops and the first-floor slab) that showed the outside (QA hole check, 2026-12-06). A shell 30 cm outside the walls, seen only from
  // inside (BackSide), hides behind every real wall and shows only through those openings; open at top and bottom.
  // it runs up to the head-house top and is closed there (a ring between the two boxes showed the sky); a soft vertical falloff instead of one flat tone
  const e2 = .3, s0 = -LV.f.z + .05, s1 = z1 + .05, g2 = new THREE.BoxGeometry(x1 - x0 + 2 * e2, s1 - s0, y1 - y0 + 2 * e2);
  for (const gr of g2.groups) gr.materialIndex = gr === g2.groups[3] ? 1 : 0;
  { const pa = g2.attributes.position, c = new Float32Array(pa.count * 3); for (let i = 0; i < pa.count; i++) { const t = .8 + .2 * (pa.getY(i) - (s0 - s1) / 2) / (s1 - s0); c.set([.95 * t, .9 * t, .83 * t], i * 3); } g2.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  const shellWall = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  const shell = new THREE.Mesh(g2, [shellWall, none]); shell.position.set((x0 + x1) / 2, (s0 + s1) / 2, -(y0 + y1) / 2).add(LV.f.root.position); shell.name = 'stairshell';
  scene.add(shell); headHouses.push(shell);      // in the scene, not the first floor's root: that root is hidden while the visitor stands at the foot of the stair
  const d = [[top.x - x0, 'w'], [x1 - top.x, 'e'], [top.y - y0, 's'], [y1 - top.y, 'n']].sort((a, b) => a[0] - b[0])[0][1];         // the wall nearest the top step
  const door = new THREE.Mesh(new THREE.PlaneGeometry(.95, 2.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(.11, .11, .12) }));
  const zc = top.h + 1.05;
  if (d === 'e') { door.position.set(x1 - .01, zc, -top.y); door.rotation.y = -Math.PI / 2; }
  else if (d === 'w') { door.position.set(x0 + .01, zc, -top.y); door.rotation.y = Math.PI / 2; }
  else if (d === 'n') { door.position.set(top.x, zc, -y1 + .01); }
  else { door.position.set(top.x, zc, -y0 - .01); door.rotation.y = Math.PI; }
  door.name = 'roofdoor'; LV.f.root.add(door); headHouses.push(door);
}
}
// ---- smart glass (2026-12-08, client file p62: "glazed wall to be PDLC / smart glass, switchable from clear to frosted"): the executive
// meeting room's glazing gets its own material and a switch that shows while the visitor is in or beside the room
const EMR = [50.74, 31.96, 58.06, 37.28];                                         // room box, DWG frame of the first floor
let PDLC = null, pdlcOn = false, pdlcT = 0;
const pdlcBtn = document.createElement('button'); pdlcBtn.className = 'pill'; pdlcBtn.textContent = 'تعتيم الزجاج الذكي';
pdlcBtn.style.cssText = 'position:fixed;left:50%;bottom:86px;transform:translateX(-50%);z-index:25;opacity:0;pointer-events:none;transition:opacity .3s;padding:9px 18px;border-radius:20px;border:1px solid rgba(255,255,255,.35);background:rgba(10,16,24,.72);color:#fff;font:14px system-ui,sans-serif;cursor:pointer';
document.body.appendChild(pdlcBtn);
function addSign() {                                                             // the lounge sign (rv2 M12) on the east wall x 58.22, centred y 10.95, z 1.76
  if (!LV.f.root || LV.f.sign) return; LV.f.root.updateMatrixWorld(true);
  const s = new THREE.Mesh(new THREE.PlaneGeometry(2.2, .62), signMat()); s.name = 'lounge_sign';
  const wp = new THREE.Vector3(58.196 - LV.f.dx, LV.f.z + 1.76, -10.95), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
  LV.f.root.add(s); s.position.copy(LV.f.root.worldToLocal(wp)); const rq = new THREE.Quaternion(); LV.f.root.getWorldQuaternion(rq); s.quaternion.copy(rq.invert().multiply(q));
  s.renderOrder = 2; LV.f.sign = s;
  // the first floor is the top floor: its ceiling is a thin plane right at the wall tops, and the live sun's shadow bias (~12 cm) let a
  // thin strip of sun in under it along every wall (read as a perimeter cove line, client p30/p53, rv2 C4/C5). An unseen roof 35 cm
  // above the ceiling, over the ceiling's footprint only, casts the shadow instead (the windows' sun passes below it).
  const cg = LV.f.groups && LV.f.groups.g_ceil;
  if (cg) { const bb = new THREE.Box3().setFromObject(cg), sz = bb.getSize(new THREE.Vector3()), ct = bb.getCenter(new THREE.Vector3());
    const rm = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); rm.name = 'roof_shadow';
    const r = new THREE.Mesh(new THREE.BoxGeometry(sz.x, .2, sz.z), rm); r.name = 'roof_shadow'; r.castShadow = true; r.receiveShadow = false;
    LV.f.root.add(r); r.position.copy(LV.f.root.worldToLocal(new THREE.Vector3(ct.x, bb.max.y + .45, ct.z))); r.updateMatrixWorld(); }
}
function setupPDLC() {                                                           // the floor's glass is one merged mesh: the room's panes are split off
  if (!LV.f.root) return; const dx = LV.f.dx, v = new THREE.Vector3(); let n = 0;
  PDLC = GLASS.clone(); PDLC.userData = {}; LV.f.root.updateMatrixWorld(true); const todo = [];
  LV.f.root.traverse(o => { if (o.isMesh && (o.material === GLASS || o.material === FROST) && o.geometry.index) todo.push(o); });      // the frosted band switches too (rv2 M11)
  for (const o of todo) {
    const g = o.geometry, ix = g.index.array, pos = g.attributes.position, keep = [], take = [];
    for (let t = 0; t < ix.length; t += 3) {
      let cx = 0, cz = 0; for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, ix[t + k]).applyMatrix4(o.matrixWorld); cx += v.x / 3; cz += v.z / 3; }
      const x = cx + dx, y = -cz; ((x > EMR[0] - .4 && x < EMR[2] + .4 && y > EMR[1] - .4 && y < EMR[3] + .4) ? take : keep).push(ix[t], ix[t + 1], ix[t + 2]);
    }
    if (!take.length) continue;
    const g2 = g.clone(); g2.setIndex(take); g2.clearGroups(); g.setIndex(keep); g.clearGroups();
    const m2 = new THREE.Mesh(g2, PDLC); m2.name = o.name + '_pdlc'; m2.renderOrder = o.renderOrder; m2.position.copy(o.position); m2.quaternion.copy(o.quaternion); m2.scale.copy(o.scale);
    m2.castShadow = o.castShadow; m2.receiveShadow = o.receiveShadow; o.parent.add(m2); n += take.length / 3;
  }
  if (!n) PDLC = null;
}
function pdlcSet(on) { pdlcOn = on; pdlcBtn.textContent = on ? 'إلغاء تعتيم الزجاج' : 'تعتيم الزجاج الذكي'; pdlcT = performance.now(); }
pdlcBtn.addEventListener('click', e => { e.stopPropagation(); pdlcSet(!pdlcOn); });
function pdlcFrame() {
  if (!PDLC) return; const k = Math.min(1, (performance.now() - pdlcT) / 450), f = pdlcOn ? k : 1 - k;        // 0 clear .. 1 frosted
  PDLC.opacity = GLASS.opacity + (FROST.opacity - GLASS.opacity) * f; PDLC.roughness = GLASS.roughness + (FROST.roughness - GLASS.roughness) * f;
  PDLC.color.copy(GLASS.color).lerp(FROST.color, f); PDLC.envMapIntensity = GLASS.envMapIntensity + (FROST.envMapIntensity - GLASS.envMapIntensity) * f;
  const near = P.lv === 'f' && !P.st && P.x + LV.f.dx > EMR[0] - 2.5 && P.x + LV.f.dx < EMR[2] + 2.5 && P.y > EMR[1] - 2.5 && P.y < EMR[3] + 2.5;
  pdlcBtn.style.opacity = near ? 1 : 0; pdlcBtn.style.pointerEvents = near ? 'auto' : 'none';
  slideFrame(near);
}
// ---- sliding panels (2026-12-08, client file p62: "all panels of the meeting room to be slidable to the side to allow merging this
// room with the lounge in a single open space; one panel only (door panel) to be fixed"). The south glazing (y 31.98) has four 1 m panes
// between mullions at x 52.7 .. 56.7, a fixed piece west of them and the door east. The panes (glass, frosted band, mullions) slide west
// and stack on the first one; the walk grid opens along the wall while they are open.
const SLW = [52.7, 56.7, 31.8, 32.16];
let SLIDE = [], slideOn = false, slideT = -1e9, slideOpenCells = null;
const slideBtn = document.createElement('button'); slideBtn.className = 'pill'; slideBtn.textContent = 'فتح الألواح المنزلقة';
slideBtn.style.cssText = pdlcBtn.style.cssText.replace('bottom:86px', 'bottom:132px'); document.body.appendChild(slideBtn);
function setupSlide() {
  if (!LV.f.root || SLIDE.length) return; const dx = LV.f.dx, z0 = LV.f.z, v = new THREE.Vector3(); LV.f.root.updateMatrixWorld(true);
  const users = new Map(); LV.f.root.traverse(o => { if (o.isMesh) users.set(o.geometry, (users.get(o.geometry) || 0) + 1); });
  const todo = []; LV.f.root.traverse(o => { if (o.isMesh && o.geometry.index && /^(ffv_|DF_)/.test(o.name)) todo.push(o); });
  for (const o of todo) {
    const pos = o.geometry.attributes.position, ix = o.geometry.index.array, keep = [], take = [[], [], [], []]; let moved = 0;
    for (let t = 0; t < ix.length; t += 3) {
      let ok = true, cx = 0, xa = 1e9, xb = -1e9;
      for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, ix[t + k]).applyMatrix4(o.matrixWorld); const X = v.x + dx, Y = -v.z; cx += X / 3; xa = Math.min(xa, X); xb = Math.max(xb, X); if (!(X > SLW[0] - .06 && X < SLW[1] + .04 && Y > SLW[2] && Y < SLW[3] && v.y > z0 - .02 && v.y < z0 + 3.02)) ok = false; }
      if (xb - xa > 1.06) ok = false;                                             // tracks and heads running along the wall stay
      const i = Math.floor(cx - SLW[0] + .03);
      if (ok && i >= 1 && i <= 3) { take[i].push(ix[t], ix[t + 1], ix[t + 2]); moved++; } else keep.push(ix[t], ix[t + 1], ix[t + 2]);
    }
    if (!moved) continue;
    if (users.get(o.geometry) > 1) o.geometry = o.geometry.clone();
    const g = o.geometry;
    for (let i = 1; i <= 3; i++) {
      if (!take[i].length) continue;
      const g2 = g.clone(); g2.setIndex(take[i]); g2.clearGroups();
      const m2 = new THREE.Mesh(g2, o.material); m2.name = o.name + '_slide' + i; m2.renderOrder = o.renderOrder; m2.position.copy(o.position); m2.quaternion.copy(o.quaternion); m2.scale.copy(o.scale);
      m2.castShadow = o.castShadow; m2.receiveShadow = o.receiveShadow; o.parent.add(m2); SLIDE.push({ m: m2, i, p: m2.position.clone() });
    }
    g.setIndex(keep); g.clearGroups();
  }
}
function slideCells(open) {                                                     // walk grid along the wall: cleared while open, put back when closing
  const G = LV.f.G; if (!G || !G.D) return;
  const i0 = Math.floor((SLW[0] + 1.05) * G.res), i1 = Math.floor((SLW[1] - .05) * G.res), j0 = G.h - 1 - Math.floor((SLW[3] + .2) * G.res), j1 = G.h - 1 - Math.floor((SLW[2] - .2) * G.res);
  if (open && !slideOpenCells) {
    slideOpenCells = { a: [], D: [] };
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * G.w + i; slideOpenCells.a.push([k, G.a[k]]); G.a[k] = 0; }
    // clearance map round the opening, recomputed from the grid (capped at 13 cells, far above the walker's radius)
    const M = 13;
    for (let j = j0 - M; j <= j1 + M; j++) for (let i = i0 - M; i <= i1 + M; i++) {
      if (i < 0 || j < 0 || i >= G.w || j >= G.h) continue; const k = j * G.w + i; let d = M;
      for (let jj = Math.max(0, j - M); jj <= Math.min(G.h - 1, j + M); jj++) for (let ii = Math.max(0, i - M); ii <= Math.min(G.w - 1, i + M); ii++)
        if (G.a[jj * G.w + ii]) { const e = Math.hypot(ii - i, jj - j); if (e < d) d = e; }
      slideOpenCells.D.push([k, G.D[k]]); G.D[k] = d;
    }
  } else if (!open && slideOpenCells) { for (const [k, a] of slideOpenCells.a) G.a[k] = a; for (const [k, d] of slideOpenCells.D) G.D[k] = d; slideOpenCells = null; }
}
slideBtn.addEventListener('click', e => { e.stopPropagation(); slideOn = !slideOn; slideT = performance.now(); slideBtn.textContent = slideOn ? 'إغلاق الألواح المنزلقة' : 'فتح الألواح المنزلقة'; if (!slideOn) slideCells(false); else setTimeout(() => { if (slideOn) slideCells(true); }, 1650); });
function slideFrame(near) {
  if (!SLIDE.length) return;
  slideBtn.style.opacity = near ? 1 : 0; slideBtn.style.pointerEvents = near ? 'auto' : 'none';
  const k = Math.min(1, (performance.now() - slideT) / 1600); if (k >= 1 && slideFrame.done === slideOn) return;
  const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2, f = slideOn ? e : 1 - e;
  for (const s of SLIDE) { s.m.position.set(s.p.x - s.i * f, s.p.y, s.p.z - s.i * .035 * f); }
  if (k >= 1) { slideFrame.done = slideOn; if (slideOn) slideCells(true); }
  else slideFrame.done = null;
}
if (FIRST_F) { buildFF(); addLifts('f'); LV.f.ready = true; setupPDLC(); setupSlide(); addSign(); }
// ---------------------------------------------------------------- geometry queries (x, y in the ground-floor frame)
const RAD = .24;
const blockedL = (L, x, y) => { const G = L.G, xx = x + L.dx; if (!G) return true; const i = Math.floor(xx * G.res), j = G.h - 1 - Math.floor(y * G.res); if (i < 0 || j < 0 || i >= G.w || j >= G.h) return true; return G.a[j * G.w + i] === 1; };
const inReg = (S, x, y, m = 0) => { const r = S.region, xx = x + LV[S.lv].dx; return xx >= r[0] - m && xx <= r[2] + m && y >= r[1] - m && y <= r[3] + m; };
const hmS = (S, x, y) => { const xx = x + LV[S.lv].dx; const i = Math.floor((xx - S.box[0]) * S.res), j = Math.floor((y - S.box[1]) * S.res);
  if (i < 0 || j < 0 || i >= S.w || j >= S.h) return -1; return S.hm[j * S.w + i]; };
function freeLevel(k, x, y, rad = RAD) {
  const L = LV[k], G = L.G; if (!G) return false; const i = Math.floor((x + L.dx) * G.res), j = G.h - 1 - Math.floor(y * G.res);
  if (i < 0 || j < 0 || i >= G.w || j >= G.h) return false;
  if ((G.D[j * G.w + i] - .5) / G.res < rad) return false;               // nearest blocked cell's edge closer than the walker's radius
  if (L.STAIRS.some(S => inReg(S, x, y, rad))) return false;
  return !liftBlocked(k, x, y, rad);
}
function freeStair(S, x, y, zabs) {
  const L = LV[S.lv];
  for (let i = 0; i < 9; i++) { const a = i * Math.PI / 4, r = i === 8 ? 0 : RAD * .8, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    // at the top of the main stair, off the flights, you stand on the first floor: its walls apply, not the ground floor's
    // (the first floor's void edge and the stair region do not meet exactly: a few cm of margin so the top step is never a trap)
    // (2026-12-09) so too at the top of the ground floor's emergency stairs
    if ((S.main || S.lv === 'g') && zabs > 4.0 && !inReg(S, px, py, S.main ? .07 : 0)) { if (blockedL(LV.f, px, py)) return false; continue; }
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
  const roots = ['g', 'f'].filter(k => LV[k].root && LV[k].root.visible).map(k => LV[k].root);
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
function walkTo(tx, ty, M_ = 5, PR = RAD + .08) { // M_: search margin around start and goal, widened when the way round leaves that box; PR: planning clearance
  const lv = P.lv, C = .15;
  const x0 = Math.min(P.x, tx) - M_, y0 = Math.min(P.y, ty) - M_, nx = Math.ceil((Math.max(P.x, tx) + M_ - x0) / C), ny = Math.ceil((Math.max(P.y, ty) + M_ - y0) / C);
  const cache = new Int8Array(nx * ny).fill(-1);
  // plan with a margin (the walk itself uses RAD) so a planned path never grazes a jamb; a doorway narrower than that margin is retried tight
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
  if (!found) { if (M_ < 30) walkTo(tx, ty, 30, PR); else if (PR > RAD + .02) walkTo(tx, ty, 30, RAD + .01); return; }   // tight retry: QA robot found rooms whose door is free for the walker but not for the margin
  let pts = []; for (let k = gj * nx + gi; k !== -1 && k !== start; k = from[k]) pts.push([x0 + (k % nx + .5) * C, y0 + (Math.floor(k / nx) + .5) * C]);
  pts.reverse();
  // smooth: keep a point only when the straight line to the next one would hit something
  const los = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / .05); for (let q = 1; q <= n; q++) if (!fp(a[0] + (b[0] - a[0]) * q / n, a[1] + (b[1] - a[1]) * q / n)) return false; return true; };
  const sm = []; let cur = [P.x, P.y], q = 0;
  while (q < pts.length) { let far = q; for (let r = pts.length - 1; r > q; r--) if (los(cur, pts[r])) { far = r; break; } sm.push(pts[far]); cur = pts[far]; q = far + 1; }
  if (!sm.length) return;                       // tapped where you already stand: nothing to walk (an empty path used to stop the whole loop)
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
    // (2026-12-07, the client: "the stair takes you up but not down"): the first in-region step under the landing is 4.18-4.35 m,
    // which the old 0.2 m test refused, so the walker stopped at the top. Same 0.45 m tolerance as on the flights.
    if (P.lv === 'f') { const S = LV.g.STAIRS[0], h_ = S ? hmS(S, nx, ny) : -1; if (S && h_ > 3.9 && Math.abs(h_ - 4.5) < .45 && freeStair(S, nx, ny, h_)) { P.st = S; P.lv = 'g'; P.x = nx; P.y = ny; P.z = h_; return true; } }
    // (2026-12-09) from the first floor across the emergency stair's landing strip down onto the ground floor flight
    if (P.lv === 'f') for (const T of LV.g.STAIRS) if (!T.main && inReg(T, nx, ny, RAD + .3) && landing(T, nx, ny)) return true;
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
    const h = (inReg(S, x, y) || P.z - L.z > 1) ? hmS(S, x, y) : 0; if (h < 0) return landing(S, x, y); const z = L.z + h;
    if (Math.abs(z - P.z) > .45 || !freeStair(S, x, y, z)) return landing(S, x, y);
    P.x = x; P.y = y; P.z = z; return true;
  };
  return go(nx, ny) || (nx !== P.x && go(nx, P.y)) || (ny !== P.y && go(P.x, ny));
}
// (2026-12-09, QA walk check) the emergency stairs: the ground floor flight ends at first floor height in the same stairwell where the first
// floor flight starts, and neither height map covers the landing strip between them. At first floor height a walker crosses that strip on the
// first floor's walls (its distance field), then steps onto the first floor, onto the first floor flight, or down onto the ground floor flight.
function landing(S, x, y) {
  if (S.main || !LV.f.G || !LV.g.G) return false;
  const Lf = LV.f, Gf = Lf.G, atF = S.lv === 'g' ? P.z > 4.3 : P.z - Lf.z < .35; if (!atF) return false;
  const i = Math.floor((x + Lf.dx) * Gf.res), j = Gf.h - 1 - Math.floor(y * Gf.res);
  if (i < 0 || j < 0 || i >= Gf.w || j >= Gf.h || (Gf.D[j * Gf.w + i] - .5) / Gf.res < .1) return false;
  for (const k of ['g', 'f']) for (const T of LV[k].STAIRS) { if (T.main || !inReg(T, x, y)) continue; const h = hmS(T, x, y), z = LV[k].z + h;
    if (h >= 0 && Math.abs(z - P.z) < .45) { P.st = T; P.lv = k; P.x = x; P.y = y; P.z = z; return true; } }
  if (!Lf.STAIRS.some(T => inReg(T, x, y))) { P.st = null; P.lv = 'f'; P.x = x; P.y = y; P.z = Lf.z; return true; }
  P.x = x; P.y = y; P.st = S; P.lv = S.lv; return true;                    // on the landing strip: keep the height
}
let roomCur = null; const roomEl = document.getElementById('room'), flrEl = document.getElementById('flr');
function hud() {
  pdlcFrame();
  const lvNow = P.z > 2.6 ? 'f' : 'g';
  const r = P.st ? ['الدرج', 'Stair'] : roomAt(P.lv, P.x, P.y); const key = r[0] + r[1];
  if (key !== roomCur) { roomCur = key; roomEl.classList.add('fade'); setTimeout(() => { roomEl.querySelector('.ar').textContent = r[0]; roomEl.querySelector('.en').textContent = r[1]; roomEl.classList.remove('fade'); }, 250); }
  flrEl.textContent = LV[lvNow].name;
}
// show only the floor(s) you can see: the one you are on, both around the stair
const MS = LV.g.STAIRS[0];
// the other floor shows only through the stair well: near it, but off the stair, it is drawn only while the well is in view
// (2026-12-06: in the rooms round the stair both floors were drawn whatever the view, twice the work on an integrated GPU)
const WELL = MS ? new THREE.Box3(new THREE.Vector3(MS.region[0] - LV.g.dx - .6, LV.g.z, -MS.region[3] - .6), new THREE.Vector3(MS.region[2] - LV.g.dx + .6, LV.f.z + 3.2, -MS.region[1] + .6)) : null;
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4();
function cull() {
  let nearStair = MS && Math.hypot(P.x - (MS.region[0] + MS.region[2]) / 2, P.y - (MS.region[1] + MS.region[3]) / 2) < 9;
  if (nearStair && !P.st && WELL) { cam.updateMatrixWorld(); _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm); nearStair = _fr.intersectsBox(WELL); }
  LV.g.root.visible = P.lv === 'g' && !P.st || !!P.st || nearStair || P.z < 2.6;
  if (LV.f.root) LV.f.root.visible = !!LV.f.ready && (P.lv === 'f' || !!P.st || nearStair || P.z > 2.6);
  if (P.st && P.st.main && P.z > 3.9 && !LV.f.ready) ffWait();             // at the top of the stair before the first floor has arrived
}
let zs = P.z;
// one bad frame must never stop the walk: an error in the step is logged once and the walk goes on
const step = dt => { try { stepCore(dt); } catch (e) { stopAuto(); if (!step.err) console.error(e); step.err = 1; } };
const stepCore = dt => {
  const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - J.y;
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + J.x;
  if (keys.ArrowLeft) P.tyaw += 1.6 * dt; if (keys.ArrowRight) P.tyaw -= 1.6 * dt;
  const sp = (keys.ShiftLeft || keys.ShiftRight ? 3.3 : 1.9);
  let f_ = f, s_ = s;
  if (f || s || J.id !== null) stopAuto();
  if (AUTO.path && !AUTO.path[AUTO.i]) stopAuto();   // never steer toward a waypoint that is not there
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
  // on a stair the eye follows the slope, not each riser: average the height map along the walking direction
  let zt = P.z;
  if (P.st) { const S = P.st, L = LV[S.lv], v = Math.hypot(P.vx, P.vy), ux = v > .05 ? P.vx / v : -Math.sin(P.yaw), uy = v > .05 ? P.vy / v : Math.cos(P.yaw); let s = 0, n = 0;
    for (let i = -4; i <= 4; i++) { const h = hmS(S, P.x + ux * i * .08, P.y + uy * i * .08); if (h >= 0 && Math.abs(L.z + h - P.z) < .5) { s += L.z + h; n++; } } if (n) zt = s / n; }
  zs += (zt - zs) * Math.min(1, dt * 8);
  doors(dt); lifts(dt); probes(dt);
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
// a plan node that sits too close to furniture would drop the visitor where they cannot move: land on the nearest free spot (QA reach check)
function nearestFree(k, x, y) { const m = RAD + .06; if (freeLevel(k, x, y, m)) return [x, y];
  for (let r = .1; r <= 2.5; r += .1) for (let a = 0; a < 6.283; a += .1 / r) { const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r; if (freeLevel(k, px, py, m)) return [px, py]; } return [x, y]; }
function jump(n) { if (!LV[n.lv].ready) { ffWait(); return; } stopAuto(); planEl.classList.remove('on'); [P.x, P.y] = nearestFree(n.lv, n.x, n.y); P.lv = n.lv; P.st = null; P.z = LV[n.lv].z; zs = P.z; P.vx = P.vy = 0; setYawFromAz(n.yaw); P.pitch = P.tpitch = -.04; }
document.getElementById('planBtn').onclick = togglePlan; document.getElementById('planX').onclick = () => planEl.classList.remove('on');
document.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => drawPlan(b.dataset.pf));
await FX.setup(LV); FX.bind({ P, DOORS, LIFTS, PU });
// ---------------------------------------------------------------- warm-up and loop
phase(.93, .995); await new Promise(r => setTimeout(r, 40));          // let the bar paint before the long synchronous compile
const hintEl = document.getElementById('hint'); function hideHint() { hintEl.style.opacity = 0; }
scene.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { for (const k of ['map', 'lightMap']) if (m[k] && renderer.initTexture) renderer.initTexture(m[k]); }); });
if (HAS_PROBES) { const p0 = probeFor(P.lv, P.x, P.y); if (p0) { const t0 = await probeLoad(p0); if (t0) probeApply(p0, t0); } }
place(); LV.g.root.visible = true; if (LV.f.root) LV.f.root.visible = true; await renderer.compileAsync(scene, cam);
// draw EVERY mesh once while the veil is up (culling off): Chrome on Windows (ANGLE / Direct3D) builds each shader on its first draw,
// and on an integrated GPU that took 2-14 s per new material in the walk. Done here, the walk itself never stalls on a shader.
{ const fc = []; scene.traverse(o => { if (o.frustumCulled) { fc.push(o); o.frustumCulled = false; } }); FX.render(typeof dt === 'number' ? dt : 1 / 30); for (const o of fc) o.frustumCulled = true; }
cull(); FX.render(typeof dt === 'number' ? dt : 1 / 30);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = lensFov(innerWidth < innerHeight ? 80 : 70); cam.updateProjectionMatrix(); });
dispatchEvent(new Event('resize'));
let last = performance.now(), running = true;
let slowT = 0, slowN = 0, slowSum = 0, RUN0 = 0;
function frame(now) { requestAnimationFrame(frame); const raw = (now - last) / 1000; const dt = Math.min(.05, raw); last = now;
  if (running && !RUN0) RUN0 = performance.now(); if (raw < .5 && running && performance.now() - RUN0 > 6000) { slowSum += raw; slowN++; slowT += raw; if (slowT > 2.5) { const avg = slowSum / slowN; slowT = slowSum = slowN = 0;      // long frames: render fewer pixels
    if (avg > .036 && PR > .8) { PR = Math.max(.8, PR - .2); renderer.setPixelRatio(PR); renderer.setSize(innerWidth, innerHeight, false); } } } if (!running) return; step(dt); place(); cull(); hud(); FX.render(typeof dt === 'number' ? dt : 1 / 30); }
requestAnimationFrame(frame);
if (BYTES_T) window.fetch = fetch0; clearInterval(phaseT); setProg(1); const enter = document.getElementById('enter'); document.getElementById('veil').classList.add('ready'); enter.classList.add('on');
enter.onclick = () => { enter.classList.remove('on'); document.getElementById('veil').classList.add('off'); setTimeout(hideHint, 6000); };
window.__walk = { FX, P, BYTES, BYTES_T, keys, step, place, draw: () => { place(); cull(); hud(); FX.render(typeof dt === 'number' ? dt : 1 / 30); }, jump: id => jump(NODES.find(n => n.id === id)),
  tp: (lv, x, y, yaw = 0, pitch = -.04) => { P.lv = lv; P.st = null; P.x = x - LV[lv].dx; P.y = y; P.z = LV[lv].z; zs = P.z; P.vx = P.vy = 0; setYawFromAz(yaw); P.pitch = P.tpitch = pitch; }, GPU, renderer, scene, cam, LV, DOORS, LIFTS, ride, ktx2, TIER, get PR() { return PR; }, PROBES, PROBE_MATS, PU, probeFor, get probe() { return probeCur; }, walkTo, AUTO, tryMove, freeLevel, hmS };
// ---------------------------------------------------------------- the first floor, loaded behind the ground floor
// its shaders are built off the walk's frames where the browser can (parallel compile); most share the ground floor's programs anyway
// (2026-12-08, the client: the stair top said "the first floor is being prepared" and never finished) every step that can hang now has
// a way out: the download restarts when it stalls or drops (3 tries), the shader warm-up waits 5 s at most (compileAsync polls a
// driver flag that some phones never set), and a failure says so with a tap to try again instead of the open-ended note.
const loadGlbR = async k => { for (let t = 0; ; t++) { try { return await new Promise((res, rej) => {
    let tm = 0; const arm = () => { clearTimeout(tm); tm = setTimeout(() => rej(new Error('download stalled')), 45000); }; arm();
    gl.load(LV[k].D + glbName(k) + LV[k].Q + (t ? '&r=' + t : ''), g => { clearTimeout(tm); parts[k] = 1; upd(); res(g); },
      e => { if (e.total && e.loaded >= e.total) clearTimeout(tm); else arm(); if (e.total) { parts[k] = .8 * e.loaded / e.total; upd(); } },
      e => { clearTimeout(tm); rej(e); }); });
  } catch (e) { if (t >= 2) throw e; console.warn('first floor download, retrying', e); parts[k] = 0; await wait(2000 * (t + 1)); } } };
let ffJob = null;
async function loadFF() {
  LV.f.state = 'load';
  if (!LV.f.gltf) LV.f.gltf = await loadGlbR('f');
  LV.f.state = 'prep';
  if (LV.f.root && !LV.f.G) { scene.remove(LV.f.root); LV.f.root = null; for (let i = DOORS.length - 1; i >= 0; i--) if (DOORS[i].lv === 'f') DOORS.splice(i, 1); }
  if (!LV.f.root) { await setupLevel('f'); buildFF(); addLifts('f'); setupPDLC(); setupSlide(); addSign(); }
  LV.f.root.traverse(o => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { for (const k of ['map', 'lightMap']) if (m[k] && renderer.initTexture) renderer.initTexture(m[k]); }); });
  try { LV.f.root.visible = true; const cp_ = renderer.compileAsync(LV.f.root, cam, scene); LV.f.root.visible = false;
    await Promise.race([cp_, wait(5000)]); } catch (e) { LV.f.root.visible = false; console.warn('first floor compile', e); }
  LV.f.ready = true; LV.f.state = 'ok'; ffNote.style.opacity = 0;
  try { if (typeof FX !== 'undefined' && FX.refresh) await FX.refresh(); } catch (e) { console.warn('first floor shadows', e); }
}
const startFF = () => ffJob = loadFF().catch(e => { console.error('first floor', e); LV.f.state = 'fail'; ffWait(); });
ffNote.addEventListener('click', () => { if (LV.f.state === 'fail') { LV.f.state = 'load'; ffWait(); startFF(); } });
window.__walk.ffReady = FIRST_F ? Promise.resolve() : startFF();
