// gpu_v2.js: the WebGPU "high" tier of the v2 walk (stage 3 of tour-agent/REALISM_UPGRADE.md). Same interface as fx_v2.js.
// The scene is drawn by WebGPURenderer with node materials built from the walk's materials:
//   room probes with box parallax and grounding by the baked light, bicubic and direction-aware lightmaps, wear,
//   a planar mirror on polished floors (three's reflector node), the live sun with a shadow map,
//   temporal antialiasing, bloom on the brightest light, and a display transform with HDR gain:
//   on an HDR screen (recent iPhones, MacBooks, HDR monitors) lamps, glints and windows go brighter than paper white.
// The display transform follows mrdoob's Codevember 2026 (MIT): AgX, then contrast about mid-grey, then a per-pixel HDR gain.
import * as THREE from './lib187/three.webgpu.js';
import { Fn, float, vec2, vec3, vec4, uniform, screenUV, texture, uv, positionWorld, positionViewDirection, normalView, cameraWorldMatrix, roughness, pmremTexture,
	materialRoughness, materialColor, isolate, pass, mrt, output, velocity, renderOutput, agxToneMapping, luminance, textureBicubicLevel, reflector,
	mix, max, min, smoothstep, pow, select, normalize, dot, mx_noise_float, clamp, exp2 } from './lib187/three.tsl.js';
import { bloom } from './lib187/addons/tsl/display/BloomNode.js';
import { traa } from './lib187/addons/tsl/display/TRAANode.js';

const Q = new URLSearchParams(location.search);
const flag = (k, d) => (Q.has(k) ? Q.get(k) !== '0' : d);
const num = (k, d) => (Q.has(k) ? +Q.get(k) : d);
const HL2 = [new THREE.Vector3(-0.4082483, -0.7071068, 0.5773503), new THREE.Vector3(-0.4082483, 0.7071068, 0.5773503), new THREE.Vector3(0.8164966, 0, 0.5773503)];
const MIRROR_NAMES = new Set(['spc', 'spc_ff', 'marble_white', 'marble_black', 'tile_conf', 'lift_floor', 'vinyl']);
const KEYS = ['name', 'color', 'map', 'roughness', 'metalness', 'roughnessMap', 'metalnessMap', 'normalMap', 'normalScale', 'lightMap', 'lightMapIntensity', 'aoMap', 'aoMapIntensity',
	'emissive', 'emissiveMap', 'emissiveIntensity', 'transparent', 'opacity', 'alphaTest', 'side', 'vertexColors', 'depthWrite', 'envMapIntensity', 'userData'];
const PHYS = ['sheen', 'sheenColor', 'sheenRoughness', 'clearcoat', 'clearcoatRoughness', 'specularIntensity', 'specularColor', 'ior'];

export function createFX({ renderer, scene, cam, TIER, MOB }) {
	const HDRSCREEN = matchMedia('(dynamic-range: high)').matches;
	const OPT = { sun: flag('sun', true), mirror: flag('mirror', !MOB), bloom: flag('bloom', true), dir: flag('dir', true), wear: flag('wear', true), meter: flag('meter', true), bicubic: flag('bicubic', true), hdr: flag('hdr', HDRSCREEN) };
	const GRADE = { exposure: num('ev', 1.15), contrast: num('contrast', 1.18), saturation: num('sat', 1.0), meterK: num('meterk', .94), lcal: num('lcal', -1.6), tau: 1.2,
		headroom: num('headroom', HDRSCREEN ? 2.5 : 1), knee: .5, span: 6 };
	renderer.toneMapping = THREE.NoToneMapping;

	// ---------------------------------------------------------------- probes: one PMREM node whose texture follows the room
	const PU = { min: uniform(new THREE.Vector3(-1e3, -1e3, -1e3)), max: uniform(new THREE.Vector3(1e3, 1e3, 1e3)), pos: uniform(new THREE.Vector3()), mean: uniform(.3), gain: uniform(1) };
	const blank = new THREE.DataTexture(new Uint8Array([60, 60, 60, 255]), 1, 1); blank.mapping = THREE.EquirectangularReflectionMapping; blank.needsUpdate = true;
	const probeNode = pmremTexture(blank);
	const reflDir = rough => {                       // the reflection ray, box-projected on the room as seen from its probe
		let r = positionViewDirection.negate().reflect(normalView);
		r = pow(rough, 4).mix(r, normalView).normalize().transformDirection(cameraWorldMatrix);
		const a = PU.max.sub(positionWorld).div(r), b = PU.min.sub(positionWorld).div(r), f = max(a, b), d = min(min(f.x, f.y), f.z);
		return select(d.greaterThan(0), normalize(positionWorld.add(r.mul(d)).sub(PU.pos)), r);
	};
	const DIRK = uniform(num('dirk', .8));
	let MIRROR = null, mirrorUpd = null; const MY = uniform(0), MIRROR_MATS = [], NOMAT = { visible: true };      // one reflector, moved to the floor you stand on
	function mirrorFor() {
		if (!MIRROR) { MIRROR = reflector({ resolutionScale: TIER === 'desktop' ? .5 : .33, generateMipmaps: true, bounces: false });
			MIRROR.target.rotateX(-Math.PI / 2); scene.add(MIRROR.target); MIRROR.target.updateMatrixWorld();
			const rb = MIRROR.reflector; rb.updateBeforeType = 'none'; mirrorUpd = rb.updateBefore.bind(rb);      // drawn by hand, with the mirror floors hidden
		}
		return MIRROR;
	}
	class ProbeEnv extends THREE.LightingNode {
		constructor(lm, k, mir) { super(); this.lm = lm; this.k = k; this.mir = mir; }
		setup(builder) {
			const rough = roughness; let occ = float(1);
			if (this.lm) occ = clamp(luminance(this.lm.rgb).mul(this.k).div(PU.mean), .3, 1.25);      // as the WebGL tier: the room's baked light against its probe
			let rad = probeNode.context({ getUV: () => reflDir(rough), getTextureLevel: () => rough }).mul(PU.gain).mul(occ);
			if (this.mir) rad = mix(rad, this.mir.level(rough.mul(num('mlod', 5))).rgb.mul(PU.gain), positionWorld.y.sub(MY).abs().lessThan(.06).select(float(1), float(0)));
			builder.context.radiance.addAssign(isolate(rad));
		}
	}
	class LightMapNode extends THREE.LightingNode {
		constructor(node) { super(); this.node = node; }
		setup(builder) { builder.context.irradiance.addAssign(this.node); }
	}

	// ---------------------------------------------------------------- materials
	const tl = new THREE.TextureLoader(); const texCache = new Map();
	const linTex = url => { if (!texCache.has(url)) { const t = tl.load(url); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; texCache.set(url, t); } return texCache.get(url); };
	const ANISO = MOB ? 4 : 16;
	function material(m, name, grp, L) {
		for (const k of ['map', 'normalMap', 'roughnessMap']) if (m[k]) m[k].anisotropy = ANISO;
		const DIRG = OPT.dir && L.META.dirmaps && L.META.dirmaps.includes(grp) && !grp.endsWith('_walls');      // walls: one even coat, no relief or direction map (2026-12-02)
		if (DIRG) {
			if (!m.normalMap && /^carpet_/.test(name)) {
				const src = { carpet_oo: 'carpet_oo_n', carpet_tiles: 'carpet_dir_n', carpet_gm: 'carpet_ceo_n', carpet_ceo: 'carpet_ceo_n' }[name];
				if (src) { const t = linTex(`tex2/${src}.jpg`).clone(); if (m.map) { t.repeat.copy(m.map.repeat); t.offset.copy(m.map.offset); t.rotation = m.map.rotation; t.center.copy(m.map.center); t.channel = m.map.channel; }
					t.needsUpdate = true; m.normalMap = t; m.normalScale = new THREE.Vector2(.7, -.7); } }
		}
		const phys = m.isMeshPhysicalMaterial; const n = phys ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
		for (const k of phys ? KEYS.concat(PHYS) : KEYS) if (m[k] !== undefined && m[k] !== null) n[k] = m[k].clone && !m[k].isTexture ? m[k].clone() : m[k];
		if (m.normalScale) n.normalScale = m.normalScale.clone();
		let lm = null;
		if (m.lightMap) {
			const ch = m.lightMap.channel || 1; lm = OPT.bicubic ? textureBicubicLevel(texture(m.lightMap, uv(ch)), float(0)) : texture(m.lightMap, uv(ch));
			let irr = lm.rgb.mul(m.lightMapIntensity);
			const dirTex = DIRG && m.normalMap ? linTex(`${L.D}dir_${grp}.png${L.Q}`) : null;
			if (dirTex) {
				const nb = texture(m.normalMap).setUpdateMatrix(true).xyz.mul(2).sub(1).mul(vec3(Math.abs(n.normalScale.x), Math.abs(n.normalScale.y), 1)).normalize();
				const r = texture(dirTex, uv(ch)).rgb.mul(2);
				const w = max(vec3(dot(nb, vec3(...HL2[0].toArray())), dot(nb, vec3(...HL2[1].toArray())), dot(nb, vec3(...HL2[2].toArray()))), 0).pow(2);
				irr = irr.mul(clamp(mix(float(1), dot(w, r).div(max(w.x.add(w.y).add(w.z), 1e-4)), DIRK), .3, 2.5));
			}
			n.setupLightMap = () => new LightMapNode(irr); n.lightMap = null;      // a new lighting node for every build (shadow and colour passes build separately)
		}
		const mir = OPT.mirror && grp.endsWith('_floor') && MIRROR_NAMES.has(name) ? mirrorFor() : null;
		const kk = (m.lightMapIntensity || 0) / Math.PI; n.setupEnvironment = () => new ProbeEnv(lm, kk, mir);
		if (OPT.wear && m.roughness < .5) n.roughnessNode = materialRoughness.mul(mix(.72, 1.35, mx_noise_float(positionWorld.mul(1.7)).mul(.3).add(.5)));
		if (mir) MIRROR_MATS.push(n);
		n.userData.fxGPU = 1; return n;
	}
	function mesh(o, grp) {
		if (/^far_/.test(o.name)) { o.visible = false; return; }
		const mats = Array.isArray(o.material) ? o.material : [o.material];
		const glassy = grp.endsWith('glass') || mats.every(m => m.transparent && m.opacity < .9 && !m.alphaTest), emit = grp.endsWith('emit');
		o.castShadow = OPT.sun && !glassy && !emit; o.receiveShadow = OPT.sun && !grp.endsWith('_ceil') && mats.some(m => m.isMeshStandardMaterial || m.isMeshStandardNodeMaterial);      // ceilings never face the sun
		for (const m of mats) if (m.isMeshBasicMaterial && !m.userData.fxBoost && (emit || (m.toneMapped === false && m.map))) { m.userData.fxBoost = 1; m.color.multiplyScalar(m.map ? 1 : 5); /* plain lit panels bloom; textured logos stay readable */ }
	}
	const patch = () => {}, key = () => '';
	function release(t) { setTimeout(() => { if (probeNode.value !== t) t.dispose(); else release(t); }, 3000); }      // a probe texture is freed only once no frame can still use it
	function probe(p, tex) { PU.min.value.copy(p.min); PU.max.value.copy(p.max); PU.pos.value.copy(p.pos); PU.mean.value = Math.max(.05, p.mean); if (tex) probeNode.value = tex; meterTarget = p.mean; }

	// ---------------------------------------------------------------- sun
	let sun = null, LVref = null, ctx = null, meterTarget = .3;
	async function setup(LV) {
		LVref = LV;
		if (MIRROR) { for (const m of MIRROR_MATS) m.visible = false; mirrorUpd({ scene, camera: cam, renderer, material: NOMAT }); for (const m of MIRROR_MATS) m.visible = true; }   // first draw before the floors compile: their sampled copies then hold its render target
		const sj = await fetch(LV.g.D + 'sky.json' + LV.g.Q).then(r => r.ok ? r.json() : null).catch(() => null);
		if (sj && sj.gain) scene.backgroundIntensity = sj.gain;
		const S = LV.g.META.sun;
		if (OPT.sun && S && S.split && LV.f.META.sun && LV.f.META.sun.split) {
			const GL = [.82, .84, .83];
			sun = new THREE.DirectionalLight(new THREE.Color().setRGB(S.color[0] * GL[0], S.color[1] * GL[1], S.color[2] * GL[2], THREE.LinearSRGBColorSpace), S.strength);
			sunDir = new THREE.Vector3(S.to_sun[0], S.to_sun[2], -S.to_sun[1]).normalize();
			scene.add(sun, sun.target); fitBox();
			const ms = TIER === 'desktop' ? 8192 : TIER === 'laptop' ? 4096 : 2048;
			sun.castShadow = true; sun.shadow.mapSize.set(ms, ms); sun.shadow.bias = -.0004; sun.shadow.normalBias = TIER === 'desktop' ? .03 : .05; sun.shadow.radius = 1.6;
			sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true;
			renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
			await drawShadow();
		} else OPT.sun = false;
		buildPipeline();
	}
	// the shadow camera round the floors loaded so far; again when the first floor arrives behind the ground floor (2026-12-07)
	let sunDir = null;
	function fitBox() {
		const LV = LVref, d = sunDir, box = new THREE.Box3(), bb = new THREE.Box3();      // the building only: no hidden panorama ground, no site paving
		for (const k of ['g', 'f']) if (LV[k].root) LV[k].root.traverse(o => { if (o.isMesh && o.visible && !/^far_/.test(o.name)) { let g = o; while (g && g.name !== 'site') g = g.parent; if (!g) { bb.setFromObject(o); box.union(bb); } } });
		const c = box.getCenter(new THREE.Vector3()); sun.position.copy(c).addScaledVector(d, 150); sun.target.position.copy(c);
		sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
		const view = new THREE.Matrix4().lookAt(sun.position, c, new THREE.Vector3(0, 1, 0)); view.setPosition(sun.position); view.invert();
		const p = new THREE.Vector3(), mn = new THREE.Vector3(1e9, 1e9, 1e9), mx = new THREE.Vector3(-1e9, -1e9, -1e9);
		for (let i = 0; i < 8; i++) { p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(view); mn.min(p); mx.max(p); }
		const sc_ = sun.shadow.camera; sc_.left = mn.x - 1; sc_.right = mx.x + 1; sc_.bottom = mn.y - 1; sc_.top = mx.y + 1; sc_.near = Math.max(.5, -mx.z - 2); sc_.far = -mn.z + 2; sc_.updateProjectionMatrix();
	}
	async function drawShadow() {
		const rs = ['g', 'f'].map(k => LVref[k].root).filter(Boolean), vis = rs.map(r => r.visible); for (const r of rs) r.visible = true;
		await renderer.compileAsync(scene, cam); renderer.render(scene, cam); rs.forEach((r, i) => r.visible = vis[i]);
	}
	async function refresh() { if (!sun || !sunDir) return; fitBox(); sun.shadow.needsUpdate = true; await drawShadow(); }

	// ---------------------------------------------------------------- pipeline: scene -> TRAA -> exposure -> bloom -> AgX, contrast, HDR gain
	let pipe = null; const EXP = uniform(GRADE.exposure), HEAD = uniform(GRADE.headroom), CON = uniform(GRADE.contrast), SAT = uniform(GRADE.saturation);
	const display = Fn(([radiance]) => {
		const mapped = agxToneMapping(radiance.max(0), float(1)).clamp().toVar();
		const l = luminance(mapped);
		const graded = mix(vec3(l), mapped, SAT).max(0).div(.18).pow(CON).mul(.18);
		const stops = luminance(radiance.max(0)).div(GRADE.knee).max(1e-6).log2().div(GRADE.span).clamp().toVar();
		const gain = stops.mul(stops).mul(stops.mul(-2).add(3)).mul(HEAD.sub(1)).add(1);
		return graded.min(1).mul(gain);
	});
	function buildPipeline() {
		pipe = new THREE.RenderPipeline(renderer); pipe.outputColorTransform = false;
		const sp = pass(scene, cam); sp.setMRT(mrt({ output, velocity }));
		const col = sp.getTextureNode('output'), dep = sp.getTextureNode('depth'), vel = sp.getTextureNode('velocity');
		const aa = traa(col, dep, vel, cam);
		let hdr = vec3(aa.rgb).mul(EXP);
		if (OPT.bloom) { const g = bloom(vec4(hdr.min(24), 1), .12, .5, 1.6); hdr = hdr.add(g.rgb); }
		pipe.outputNode = renderOutput(vec4(display(hdr), 1));
		// meter, as the WebGL tier: centre-weighted log luminance of the frame, held below a ceiling, read back asynchronously
		meterQuad = new THREE.QuadMesh(new THREE.NodeMaterial());
		meterQuad.material.fragmentNode = Fn(() => {
			const l = luminance(col.sample(screenUV).rgb).max(1e-4).log2().clamp(-7, 1.2);
			const w = float(1).sub(smoothstep(.15, .75, screenUV.sub(.5).mul(vec2(1.6, 1)).length()).mul(.55));
			return vec4(l.mul(w), w, 0, 1);
		})();
	}
	let meterQuad = null, meterBusy = false, meterN = 0, meterLog = GRADE.lcal; const meterRT = new THREE.RenderTarget(64, 36, { type: THREE.FloatType, depthBuffer: false });
	function meter() {
		if (!meterQuad || meterBusy || (meterN++ % 10)) return; meterBusy = true;
		renderer.setRenderTarget(meterRT); meterQuad.render(renderer); renderer.setRenderTarget(null);
		renderer.readRenderTargetPixelsAsync(meterRT, 0, 0, 64, 36).then(b => { let a = 0, c = 0; for (let i = 0; i < b.length; i += 4) { a += b[i]; c += b[i + 1]; } if (c > 0) meterLog = a / c; meterBusy = false; }).catch(() => { meterBusy = false; });
	}
	let lastT = performance.now(), expLog = Math.log2(GRADE.exposure), first = true;
	function render(dt) {
		const now = performance.now(), realDt = Math.min(.25, (now - lastT) / 1000); lastT = now;
		const target = Math.log2(GRADE.exposure) + (OPT.meter ? Math.max(-1.5, Math.min(1.5, GRADE.meterK * (GRADE.lcal - meterLog))) : 0);
		expLog = first ? target : expLog + (target - expLog) * (1 - Math.exp(-Math.max(dt || 0, realDt) / GRADE.tau)); first = false;
		if (ctx && ctx.PU) PU.gain.value = ctx.PU.uProbeGain.value;
		if (MIRROR && ctx) { const h = ctx.P.z > 2.6 ? 4.5 : 0; MIRROR.target.position.y = h; MIRROR.target.updateMatrixWorld(); MY.value = h; }
		EXP.value = 2 ** expLog; HEAD.value = OPT.hdr ? GRADE.headroom : 1; CON.value = GRADE.contrast; SAT.value = GRADE.saturation;
		if (MIRROR && OPT.mirror) { for (const m of MIRROR_MATS) m.visible = false; mirrorUpd({ scene, camera: cam, renderer, material: NOMAT }); for (const m of MIRROR_MATS) m.visible = true; }
		if (pipe) { pipe.render(); meter(); } else renderer.render(scene, cam);
	}
	function bind(c) { ctx = c; }
	function readMeter() { return { exposure: 2 ** expLog, meterLog2: meterLog, probeMean: meterTarget }; }
	return { OPT, GRADE, HDR: true, GPU: true, DIRK, PU, release, material, patch, key, mesh, setup, refresh, bind, render, readMeter, probe, reset() { first = true; }, get accN() { return 0; }, get sun() { return sun; } };
}
