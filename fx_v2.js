// fx_v2.js: the camera, light and finish layer of the v2 walk (tour-agent/REALISM_UPGRADE.md, stages 1-3, WebGL tier).
// The scene renders into a half-float target in scene light units; this module turns it into a photograph:
//   stage 1  camera model (metered exposure that eases between rooms, AgX, contrast about mid-grey, dither), bicubic lightmaps,
//            roughness and paint variation, and "refine when still" (jittered frames accumulate while the visitor stands).
//   stage 2  the sun drawn live with a shadow map (the bake leaves the sun's direct light out), a planar mirror on polished floors,
//            small-radius ambient occlusion (desktop), bloom on the brightest things (lamps, windows, sun glints).
//   stage 3  direction maps: the baked light knows where it comes from, so normal-mapped wood, carpet and plaster show relief.
// Every feature can be switched off from the address bar to compare: ?sun=0&mirror=0&ao=0&bloom=0&refine=0&meter=0&dir=0&wear=0&bicubic=0
import * as THREE from './lib187/three.module.js';
import { GTAOPass } from './lib187/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from './lib187/addons/postprocessing/UnrealBloomPass.js';

const Q = new URLSearchParams(location.search);
const flag = (k, d) => (Q.has(k) ? Q.get(k) !== '0' : d);
const num = (k, d) => (Q.has(k) ? +Q.get(k) : d);

// ------------------------------------------------------------------ GLSL
const NOISE_GLSL = `
float fxHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float fxNoise( vec3 x ) { vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( fxHash( i ), fxHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( fxHash( i + vec3( 0, 1, 0 ) ), fxHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
		mix( mix( fxHash( i + vec3( 0, 0, 1 ) ), fxHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( fxHash( i + vec3( 0, 1, 1 ) ), fxHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }
`;
// B-spline bicubic from four bilinear taps (Sigg and Hadwiger): smooths the texel steps and the last of the bake noise
const BICUBIC_GLSL = `
vec4 fxCubic( float v ) { vec4 n = vec4( 1.0, 2.0, 3.0, 4.0 ) - v; vec4 s = n * n * n; float x = s.x; float y = s.y - 4.0 * s.x; float z = s.z - 4.0 * s.y + 6.0 * s.x;
	return vec4( x, y, z, 6.0 - x - y - z ) * ( 1.0 / 6.0 ); }
vec4 fxBicubic( sampler2D tex, vec2 uv ) {
	vec2 ts = vec2( textureSize( tex, 0 ) ); vec2 inv = 1.0 / ts; uv = uv * ts - 0.5; vec2 f = fract( uv ); uv -= f;
	vec4 xc = fxCubic( f.x ), yc = fxCubic( f.y ); vec4 c = uv.xxyy + vec2( -0.5, 1.5 ).xyxy;
	vec4 s = vec4( xc.xz + xc.yw, yc.xz + yc.yw ); vec4 o = ( c + vec4( xc.yw, yc.yw ) / s ) * inv.xxyy;
	vec4 s0 = texture2D( tex, o.xz ), s1 = texture2D( tex, o.yz ), s2 = texture2D( tex, o.xw ), s3 = texture2D( tex, o.yw );
	float sx = s.x / ( s.x + s.y ), sy = s.z / ( s.z + s.w );
	return mix( mix( s3, s2, sx ), mix( s1, s0, sx ), sy ); }
`;
// direction maps: three low-resolution bakes with the shading normal tilted to the Half-Life 2 basis, stored as ratios to their mean.
// For the normal map's own (tangent space) normal, the weighted ratio says how much more or less light that facet receives.
const DIR_GLSL = `
	#if defined( USE_DIRMAP ) && defined( USE_NORMALMAP_TANGENTSPACE )
	{
		vec3 nb_ = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0; nb_.xy *= abs( normalScale ); nb_ = normalize( nb_ );
		vec3 r_ = texture2D( uDirMap, vLightMapUv ).rgb * 2.0;
		vec3 w_ = max( vec3( dot( nb_, vec3( -0.4082483, -0.7071068, 0.5773503 ) ), dot( nb_, vec3( -0.4082483, 0.7071068, 0.5773503 ) ), dot( nb_, vec3( 0.8164966, 0.0, 0.5773503 ) ) ), 0.0 );
		w_ *= w_;
		lightMapIrradiance *= clamp( mix( 1.0, dot( w_, r_ ) / max( w_.x + w_.y + w_.z, 1e-4 ), uDirK ), 0.3, 2.5 );
	}
	#endif
`;
const MIRROR_GLSL = `
	vec3 ibl_ = iblRadiance * pOcc_ * uProbeGain;
	#ifdef USE_MIRROR
	if ( uMirrorOn > 0.5 && abs( vWPos.y - uMirrorY ) < 0.06 ) {
		vec4 mc_ = uMirrorMatrix * vec4( vWPos, 1.0 );
		vec2 muv_ = mc_.xy / mc_.w + ( normal.xy - normalize( vNormal ).xy ) * 0.05;
		vec3 mr_ = textureLod( uMirror, muv_, uMirrorLod * material.roughness ).rgb;
		float e_ = smoothstep( 0.0, 0.04, muv_.x ) * smoothstep( 1.0, 0.96, muv_.x ) * smoothstep( 0.0, 0.04, muv_.y ) * smoothstep( 1.0, 0.96, muv_.y ) * step( 0.0, mc_.w );
		ibl_ = mix( ibl_, mr_ * uProbeGain, e_ );
	}
	#endif
	radiance += ibl_;
`;
const QUAD_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

export function createFX({ renderer, scene, cam, TIER, MOB }) {
	const OPT = {
		sun: flag('sun', true), mirror: flag('mirror', TIER === 'desktop'), ao: flag('ao', TIER === 'desktop'), bloom: flag('bloom', TIER === 'desktop'),
		refine: flag('refine', true), dyn: num('dyn', TIER === 'desktop' ? 1 : TIER === 'laptop' ? .6 : .72), meter: flag('meter', true), dir: flag('dir', true), wear: flag('wear', true), bicubic: flag('bicubic', true), paper: flag('paper', true),
	};
	const GRADE = { exposure: num('ev', 1.15), contrast: num('contrast', 1.18), saturation: num('sat', 1.0), meterK: num('meterk', .94), lcal: num('lcal', -1.6), tau: 1.2 };
	const HDR = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
	const size = new THREE.Vector2(1, 1);
	const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false;
	const qScene = new THREE.Scene(); qScene.add(quad);
	const drawQuad = (mat, target) => { quad.material = mat; renderer.setRenderTarget(target); renderer.render(qScene, quadCam); };
	const RT = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...o });

	// ---------------------------------------------------------------- render targets
	const samples = TIER === 'desktop' ? 4 : 0;
	const rtMain = RT(1, 1, OPT.ao ? { depthBuffer: true, samples, depthTexture: new THREE.DepthTexture(1, 1) } : { depthBuffer: true, samples });
	// motion target: while the camera moves the scene is drawn at OPT.dyn of full size and upscaled; still frames go back to full size and refine
	const rtLow = OPT.dyn < 1 ? RT(1, 1, { depthBuffer: true }) : null;
	const acc = [RT(1, 1), RT(1, 1)]; let accI = 0, accN = 0; const ACC_MAX = MOB ? 8 : 16;
	const meterRT = RT(64, 36, { minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true });
	const avgRT = RT(1, 1), adapt = [RT(1, 1), RT(1, 1)]; let adI = 0, adFirst = 1;
	const mirrorRT = OPT.mirror ? RT(1, 1, { depthBuffer: true, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true }) : null;

	// ---------------------------------------------------------------- passes
	const accMat = new THREE.ShaderMaterial({ uniforms: { tCur: { value: null }, tPrev: { value: null }, uW: { value: 1 } }, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
		fragmentShader: 'uniform sampler2D tCur, tPrev; uniform float uW; varying vec2 vUv; void main() { gl_FragColor = mix( texture2D( tPrev, vUv ), texture2D( tCur, vUv ), uW ); }' });
	// meter: log luminance, centre-weighted; windows and glints are held to a ceiling so a bright minority of the frame does not darken the room
	const meterMat = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null } }, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
		fragmentShader: `uniform sampler2D tSrc; varying vec2 vUv;
			void main() { vec3 c = vec3( 0.0 );
				for ( int i = 0; i < 4; i ++ ) { vec2 o = ( vec2( float( i & 1 ), float( i >> 1 ) ) - 0.5 ) / vec2( 128.0, 72.0 ); c += texture2D( tSrc, vUv + o ).rgb; }
				float l = clamp( log2( max( dot( c * 0.25, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 ) ), -7.0, 1.2 );
				float w = 1.0 - 0.55 * smoothstep( 0.15, 0.75, length( ( vUv - 0.5 ) * vec2( 1.6, 1.0 ) ) );
				gl_FragColor = vec4( l * w, w, 0.0, 1.0 ); }` });
	const avgMat = new THREE.ShaderMaterial({ uniforms: { tMeter: { value: meterRT.texture } }, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
		fragmentShader: 'uniform sampler2D tMeter; varying vec2 vUv; void main() { vec4 m = textureLod( tMeter, vec2( 0.5 ), 10.0 ); gl_FragColor = vec4( m.x / max( m.y, 1e-4 ), 0.0, 0.0, 1.0 ); }' });
	// exposure eases towards the metered target (log2 domain): partial compensation, at most 1.3 stops either way
	const adaptMat = new THREE.ShaderMaterial({ uniforms: { tAvg: { value: avgRT.texture }, tPrev: { value: null }, uBase: { value: 0 }, uK: { value: GRADE.meterK }, uCal: { value: GRADE.lcal }, uA: { value: 1 }, uOn: { value: 1 } },
		vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
		fragmentShader: `uniform sampler2D tAvg, tPrev; uniform float uBase, uK, uCal, uA, uOn; varying vec2 vUv;
			void main() { float avg = texture2D( tAvg, vec2( 0.5 ) ).r; float t = uBase + uOn * clamp( uK * ( uCal - avg ), -1.5, 1.5 );
				float p = texture2D( tPrev, vec2( 0.5 ) ).r; gl_FragColor = vec4( mix( p, t, uA ), avg, 0.0, 1.0 ); }` });
	const outMat = new THREE.ShaderMaterial({
		uniforms: { tSrc: { value: null }, tAdapt: { value: null }, tAO: { value: null }, uAO: { value: 0 }, uContrast: { value: GRADE.contrast }, uSat: { value: GRADE.saturation },
			uFrame: { value: 0 }, toneMappingExposure: { value: 1 } },
		vertexShader: QUAD_VS, depthTest: false, depthWrite: false, toneMapped: false,
		fragmentShader: `#include <common>
			#include <tonemapping_pars_fragment>
			uniform sampler2D tSrc, tAdapt, tAO; uniform float uAO, uContrast, uSat, uFrame; varying vec2 vUv;
			vec3 fxOETF( vec3 c ) { return mix( c * 12.92, 1.055 * pow( c, vec3( 0.41666 ) ) - 0.055, step( vec3( 0.0031308 ), c ) ); }
			void main() {
				vec3 c = texture2D( tSrc, vUv ).rgb;
				if ( uAO > 0.0 ) c *= mix( 1.0, texture2D( tAO, vUv ).r, uAO );
				c *= exp2( texture2D( tAdapt, vec2( 0.5 ) ).r );
				vec3 m = AgXToneMapping( max( c, 0.0 ) );
				float l = dot( m, vec3( 0.2126, 0.7152, 0.0722 ) ); m = max( mix( vec3( l ), m, uSat ), 0.0 );
				m = min( pow( m / 0.18, vec3( uContrast ) ) * 0.18, 1.0 );
				vec3 o = fxOETF( m );
				float n = fract( sin( dot( gl_FragCoord.xy + uFrame * 7.13, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) + fract( sin( dot( gl_FragCoord.xy * 1.37 + uFrame * 3.1, vec2( 39.346, 11.135 ) ) ) * 24634.6345 ) - 1.0;
				gl_FragColor = vec4( o + n / 255.0, 1.0 ); }` });

	let gtao = null, bloom = null;
	if (OPT.ao && HDR) {
		gtao = new GTAOPass(scene, cam, 2, 2, { depthTexture: rtMain.depthTexture });
		gtao.output = GTAOPass.OUTPUT.Off;
		gtao.updateGtaoMaterial({ radius: .32, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 12, distanceFallOff: 1 });
		gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
	}
	if (OPT.bloom && HDR) bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), .14, .55, 3.0);

	function setSize(w, h) {
		rtMain.setSize(w, h); if (rtLow) rtLow.setSize(Math.max(2, Math.round(w * OPT.dyn)), Math.max(2, Math.round(h * OPT.dyn))); acc[0].setSize(w, h); acc[1].setSize(w, h); accN = 0;
		if (mirrorRT) { const s = TIER === 'desktop' ? .5 : .33; mirrorRT.setSize(Math.max(2, Math.round(w * s)), Math.max(2, Math.round(h * s))); }
		if (gtao) gtao.setSize(Math.round(w / 2), Math.round(h / 2));
		if (bloom) bloom.setSize(Math.round(w / 2), Math.round(h / 2));
	}

	// ---------------------------------------------------------------- materials
	const DUMMY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); DUMMY.needsUpdate = true;
	const MIR = { uMirror: { value: mirrorRT ? mirrorRT.texture : null }, uMirrorMatrix: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 }, uMirrorY: { value: 0 }, uMirrorLod: { value: num('mlod', 5) } };
	const DIRK = { value: num('dirk', .8) }, SHJ = { value: new THREE.Vector2() };
	const MIRROR_NAMES = new Set(['spc', 'spc_ff', 'marble_white', 'marble_black', 'tile_conf', 'lift_floor', 'vinyl']);
	const tl = new THREE.TextureLoader(); const texCache = new Map();
	const linTex = url => { if (!texCache.has(url)) { const t = tl.load(url); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; texCache.set(url, t); } return texCache.get(url); };
	const maxAniso = renderer.capabilities.getMaxAnisotropy(); const ANISO = MOB ? Math.min(4, maxAniso) : Math.min(TIER === 'desktop' ? 16 : 8, maxAniso);
	let LVref = null;
	function material(m, name, grp, L) {
		const u = m.userData.fx = m.userData.fx || {};
		for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = ANISO;
		if (OPT.mirror && grp.endsWith('_floor') && MIRROR_NAMES.has(name)) u.mirror = 1;
		if (OPT.wear && m.roughness < .5) u.gloss = 1;
		// walls: one even coat of paint. No paint noise, no plaster relief, no direction map (they read as patches) (2026-12-02)
		// (2026-12-08, client file p5/p32/p54/p58: "all wall paint to be changed to commercial wallpaper; white finishes to heavy
		// wallpaper"): painted walls get a woven wallpaper (linen weave in the wall plane, faded out where a pixel covers several threads)
		if (OPT.paper && grp.endsWith('_walls') && /^wall_(white|beige|greige)$/.test(name)) u.paper = 1;
		if (OPT.dir && L.META.dirmaps && L.META.dirmaps.includes(grp) && !grp.endsWith('_walls')) {
			if (!m.normalMap && /^carpet_/.test(name)) {
				const src = { carpet_oo: 'carpet_oo_n', carpet_tiles: 'carpet_dir_n', carpet_gm: 'carpet_ceo_n', carpet_ceo: 'carpet_ceo_n' }[name];
				if (src) { const t = linTex(`tex2/${src}.jpg`).clone(); if (m.map) { t.repeat.copy(m.map.repeat); t.offset.copy(m.map.offset); t.rotation = m.map.rotation; t.center.copy(m.map.center); t.channel = m.map.channel; }
					t.needsUpdate = true; m.normalMap = t; m.normalScale = new THREE.Vector2(.7, -.7); } }
			if (m.normalMap) u.dirMap = linTex(`${L.D}dir_${grp}.png${L.Q}`);
		}
	}
	function patch(shader, m) {
		const u = (m.userData && m.userData.fx) || {};
		let fs = shader.fragmentShader, head = NOISE_GLSL;
		if (OPT.bicubic) { head += BICUBIC_GLSL; fs = fs.replace('vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );', 'vec4 lightMapTexel = fxBicubic( lightMap, vLightMapUv );'); }
		if (u.dirMap) { shader.uniforms.uDirMap = { value: u.dirMap }; shader.uniforms.uDirK = DIRK; head += 'uniform sampler2D uDirMap; uniform float uDirK;\n#define USE_DIRMAP\n'; fs = fs.replace('irradiance += lightMapIrradiance;', DIR_GLSL + '\t\tirradiance += lightMapIrradiance;'); }
		if (u.mirror) { Object.assign(shader.uniforms, MIR); head += 'uniform sampler2D uMirror; uniform mat4 uMirrorMatrix; uniform float uMirrorOn, uMirrorY, uMirrorLod;\n#define USE_MIRROR\n'; }
		fs = fs.replace('radiance += iblRadiance * pOcc_ * uProbeGain;', MIRROR_GLSL);
		if (u.gloss) fs = fs.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor *= mix( 0.72, 1.35, fxNoise( vWPos * 1.7 ) * 0.6 + fxNoise( vWPos * 7.3 ) * 0.4 );');
		if (u.paper) fs = fs.replace('#include <color_fragment>', `#include <color_fragment>
	{ vec3 wn_ = normalize( cross( dFdx( vWPos ), dFdy( vWPos ) ) ); float h_ = abs( wn_.x ) > abs( wn_.z ) ? vWPos.z : vWPos.x;
	  // heavy commercial vinyl: horizontal grasscloth fibres, a slow slub, and the roll seams every 1.37 m (54" commercial width).
	  // 2026-12-08 (the user: "the quality looks lower, it pixelates"): the r14 version drew 240-260 lines/m and faded them only past
	  // the pixel size, so they broke into jagged noise and shimmer. Every band now fades out before half a cycle fits in one pixel
	  // (f * pixel < 0.25), measured per axis, and the sub-centimetre weave is gone (unreadable beyond arm's length, costly everywhere)
	  float fh_ = max( fwidth( h_ ), 1e-5 ), fy_ = max( fwidth( vWPos.y ), 1e-5 ), s_ = 0.0;
	  float k1_ = 1.0 - smoothstep( 0.1, 0.25, 85.0 * fy_ ); if ( k1_ > 0.0 ) s_ += 0.09 * k1_ * ( fxNoise( vec3( h_ * 2.6, vWPos.y * 85.0, 3.0 ) ) - 0.5 );
	  float k2_ = 1.0 - smoothstep( 0.1, 0.25, 34.0 * fy_ ); if ( k2_ > 0.0 ) s_ += 0.06 * k2_ * ( fxNoise( vec3( h_ * 1.4, vWPos.y * 34.0, 7.0 ) ) - 0.5 );
	  float k3_ = 1.0 - smoothstep( 0.1, 0.25, 30.0 * fh_ ); if ( k3_ > 0.0 ) s_ += 0.04 * k3_ * ( fxNoise( vec3( h_ * 30.0, vWPos.y * 2.2, 9.0 ) ) - 0.5 );
	  float kse_ = 1.0 - smoothstep( 0.0006, 0.0012, fh_ );
	  if ( kse_ > 0.0 ) { float sd_ = abs( fract( h_ / 1.37 + 0.5 ) - 0.5 ) * 1.37; s_ -= 0.08 * kse_ * ( 1.0 - smoothstep( 0.0008, 0.0008 + fh_ * 1.5, sd_ ) ); }
	  diffuseColor.rgb *= 1.0 + s_; }`);
		if (u.paint) fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb *= 1.0 + 0.05 * ( fxNoise( vWPos * 0.55 ) - 0.5 ) + 0.02 * ( fxNoise( vWPos * 3.1 ) - 0.5 );');
		if (OPT.sun) { head += 'uniform vec2 fxShadowJitter;\n'; shader.uniforms.fxShadowJitter = SHJ;
			fs = fs.replace('#include <shadowmap_pars_fragment>', THREE.ShaderChunk.shadowmap_pars_fragment.split('interleavedGradientNoise( gl_FragCoord.xy )').join('interleavedGradientNoise( gl_FragCoord.xy + fxShadowJitter )')); }
		shader.fragmentShader = head + fs;
	}
	const key = m => { const u = (m.userData && m.userData.fx) || {}; return (OPT.bicubic ? 'b' : '') + (u.dirMap ? 'd' : '') + (u.mirror ? 'm' : '') + (u.gloss ? 'g' : '') + (u.paint ? 'p' : '') + (u.paper ? 'w' : ''); };
	function mesh(o, grp, isDoor) {
		if (/^far_/.test(o.name)) { o.visible = false; return; }        // older bakes exported the panorama's ground plane
		const mats = Array.isArray(o.material) ? o.material : [o.material];
		const glassy = grp.endsWith('glass') || mats.every(m => m.transparent && m.opacity < .9 && !m.alphaTest);
		const emit = grp.endsWith('emit');
		o.castShadow = OPT.sun && !glassy && !emit; o.receiveShadow = OPT.sun && !grp.endsWith('_ceil') && mats.some(m => m.isMeshStandardMaterial || m.isMeshStandardNodeMaterial);      // ceilings never face the sun
		if (HDR) for (const m of mats) if (m.isMeshBasicMaterial && !m.userData.fxBoost && (emit || (m.toneMapped === false && m.map))) {       // glowing things carry HDR values
			m.userData.fxBoost = 1; m.color.multiplyScalar(m.map ? 1 : 5); /* plain lit panels bloom; textured logos stay readable */ }
	}

	// ---------------------------------------------------------------- the sun
	let sun = null;
	async function setup(LV) {
		LVref = LV;
		const sj = await fetch(LV.g.D + 'sky.json' + LV.g.Q).then(r => r.ok ? r.json() : null).catch(() => null);
		if (sj && sj.gain && HDR) scene.backgroundIntensity = sj.gain;
		const S = LV.g.META.sun;
		if (OPT.sun && S && S.split && ((LV.f.META.sun && LV.f.META.sun.split) || flag('sunforce', false))) {
			const GL = [.82, .84, .83];                                   // window glass: the bake's shadow rays pass through it with this tint
			sun = new THREE.DirectionalLight(new THREE.Color().setRGB(S.color[0] * GL[0], S.color[1] * GL[1], S.color[2] * GL[2], THREE.LinearSRGBColorSpace), S.strength);
			sunDir = new THREE.Vector3(S.to_sun[0], S.to_sun[2], -S.to_sun[1]).normalize();
			scene.add(sun, sun.target); fitSun();
		} else OPT.sun = false;
	}
	let sunDir = null;
	// the shadow camera round the floors loaded so far; called again when the first floor arrives behind the ground floor (2026-12-07)
	function fitSun() {
			const LV = LVref, d = sunDir;
			const box = new THREE.Box3(), bb = new THREE.Box3();      // the building only: no hidden panorama ground, no site paving
			for (const k of ['g', 'f']) if (LV[k].root) LV[k].root.traverse(o => { if (o.isMesh && o.visible && !/^far_/.test(o.name)) { let g = o; while (g && g.name !== 'site') g = g.parent; if (!g) { bb.setFromObject(o); box.union(bb); } } });
			const c = box.getCenter(new THREE.Vector3()); sun.position.copy(c).addScaledVector(d, 150); sun.target.position.copy(c);
			sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
			const view = new THREE.Matrix4().lookAt(sun.position, c, new THREE.Vector3(0, 1, 0)); view.setPosition(sun.position); view.invert();
			const p = new THREE.Vector3(), mn = new THREE.Vector3(1e9, 1e9, 1e9), mx = new THREE.Vector3(-1e9, -1e9, -1e9);
			for (let i = 0; i < 8; i++) { p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(view); mn.min(p); mx.max(p); }
			const sc_ = sun.shadow.camera; sc_.left = mn.x - 1; sc_.right = mx.x + 1; sc_.bottom = mn.y - 1; sc_.top = mx.y + 1; sc_.near = Math.max(.5, -mx.z - 2); sc_.far = -mn.z + 2; sc_.updateProjectionMatrix();
			const ms = Math.min(renderer.capabilities.maxTextureSize, TIER === 'desktop' ? 8192 : TIER === 'laptop' ? 4096 : 2048);
			sun.castShadow = true; sun.shadow.mapSize.set(ms, ms); sun.shadow.bias = -.0004; sun.shadow.normalBias = TIER === 'desktop' ? .03 : .05; sun.shadow.radius = TIER === 'phone' ? 1.2 : 1.6;
			renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
			const tiny = new THREE.WebGLRenderTarget(1, 1); const rs = ['g', 'f'].map(k => LV[k].root).filter(Boolean), vis = rs.map(r => r.visible);
			for (const r of rs) r.visible = true; renderer.setRenderTarget(tiny); renderer.render(scene, cam); renderer.setRenderTarget(null);   // the shadow map, drawn once with the floors loaded
			rs.forEach((r, i) => r.visible = vis[i]); tiny.dispose();
	}
	function refresh() { if (sun && sunDir) { renderer.shadowMap.needsUpdate = true; fitSun(); } }

	// ---------------------------------------------------------------- planar mirror (as three's Reflector: a virtual camera below the floor, an oblique near plane at it)
	const vcam = new THREE.PerspectiveCamera(); const tmp = { r: new THREE.Matrix4(), look: new THREE.Vector3(), plane: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4(),
		bias: new THREE.Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1), up: new THREE.Vector3() };
	let ctx = null;
	function renderMirror() {
		const P = ctx.P, k = P.z > 2.6 ? 'f' : 'g', L = LVref[k], h = L.z; const floor = L.groups[Object.keys(L.groups).find(g => g.endsWith('_floor'))];
		const cp = cam.position; if (cp.y < h + .05) { MIR.uMirrorOn.value = 0; return; }
		vcam.copy(cam, false); vcam.position.set(cp.x, 2 * h - cp.y, cp.z);
		tmp.r.extractRotation(cam.matrixWorld); tmp.look.set(0, 0, -1).applyMatrix4(tmp.r).add(cp); tmp.look.y = 2 * h - tmp.look.y;
		tmp.up.set(0, 1, 0).applyMatrix4(tmp.r); tmp.up.y = -tmp.up.y; vcam.up.copy(tmp.up); vcam.lookAt(tmp.look); vcam.updateMatrixWorld();
		vcam.projectionMatrix.copy(cam.projectionMatrix);
		MIR.uMirrorMatrix.value.copy(tmp.bias).multiply(vcam.projectionMatrix).multiply(vcam.matrixWorldInverse);
		tmp.plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, h, 0)).applyMatrix4(vcam.matrixWorldInverse);
		const c = tmp.clip.set(tmp.plane.normal.x, tmp.plane.normal.y, tmp.plane.normal.z, tmp.plane.constant), pm = vcam.projectionMatrix.elements, q = tmp.q;
		q.x = (Math.sign(c.x) + pm[8]) / pm[0]; q.y = (Math.sign(c.y) + pm[9]) / pm[5]; q.z = -1; q.w = (1 + pm[10]) / pm[14];
		c.multiplyScalar(2 / c.dot(q)); pm[2] = c.x; pm[6] = c.y; pm[10] = c.z + 1 - .003; pm[14] = c.w;
		vcam.projectionMatrixInverse.copy(vcam.projectionMatrix).invert();
		const fv = floor ? floor.visible : true; if (floor) floor.visible = false; MIR.uMirrorOn.value = 0; MIR.uMirror.value = DUMMY;      // no floor samples the image being drawn
		renderer.setRenderTarget(mirrorRT); renderer.clear(); renderer.render(scene, vcam);
		if (floor) floor.visible = fv; MIR.uMirrorOn.value = 1; MIR.uMirrorY.value = h; MIR.uMirror.value = mirrorRT.texture;
	}

	// ---------------------------------------------------------------- frame
	const H2 = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
	const lastM = new Float64Array(33); let lastT = performance.now(), frameN = 0;
	function signature() {
		let s = 0; for (const d of ctx.DOORS) s += d.n.rotation.y * 7.1 + d.n.position.x * 3.3 + d.n.position.z * 1.7;
		return s + ctx.PU.uProbeGain.value * 13.7 + (ctx.LIFTS ? ctx.LIFTS.length : 0) + (MIR.uMirrorOn.value || 0) * .01;
	}
	function still() {
		// the camera's world matrix is only refreshed inside renderer.render: once the refine has finished nothing renders the scene, so
		// without this the matrix stayed old, the view counted as still for good and the picture froze while the walker moved on
		// (2026-12-06, the user: "it still freezes and I cannot move")
		cam.updateMatrixWorld();
		const e = cam.matrixWorld.elements, p = cam.projectionMatrix.elements, s = signature(); let same = true;
		for (let i = 0; i < 16; i++) { if (Math.abs(e[i] - lastM[i]) > 1e-6) same = false; lastM[i] = e[i]; }
		for (let i = 0; i < 16; i++) { const v = i === 8 || i === 9 ? 0 : p[i]; if (Math.abs(v - lastM[16 + i]) > 1e-7) same = false; lastM[16 + i] = v; }
		if (Math.abs(s - lastM[32]) > 1e-6) same = false; lastM[32] = s; return same;
	}
	function renderScene(rt = rtMain) {
		if (OPT.mirror && mirrorRT) renderMirror();
		renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
		if (gtao && OPT.ao) gtao.render(renderer, null, rtMain);
		if (bloom && OPT.bloom) bloom.render(renderer, null, rtMain, 0, false);
	}
	function render(dt) {
		if (!HDR) { renderer.setRenderTarget(null); renderer.render(scene, cam); return; }
		renderer.getDrawingBufferSize(size); if (size.x !== rtMain.width || size.y !== rtMain.height) setSize(size.x, size.y);
		const st = OPT.refine && still(); if (!st) accN = 0;
		let src;
		if (st) {
			if (accN < ACC_MAX) {
				const jx = accN === 0 ? 0 : H2(accN, 2) - .5, jy = accN === 0 ? 0 : H2(accN, 3) - .5;
				if (accN) cam.setViewOffset(size.x, size.y, jx, jy, size.x, size.y);
				SHJ.value.set(accN * 37.0, accN * 17.0);
				renderScene(); if (accN) cam.clearViewOffset();
				accMat.uniforms.tCur.value = rtMain.texture; accMat.uniforms.tPrev.value = acc[accI].texture; accMat.uniforms.uW.value = 1 / (accN + 1);
				drawQuad(accMat, acc[1 - accI]); accI = 1 - accI; accN++;
			}
			src = acc[accI].texture;
		} else {
			SHJ.value.set(0, 0);
			const low = rtLow && !(gtao && OPT.ao) && !(bloom && OPT.bloom);
			if (low) { renderScene(rtLow); src = rtLow.texture; } else { renderScene(); src = rtMain.texture; }
		}
		// meter -> average -> eased exposure (all on the GPU, no read-back)
		meterMat.uniforms.tSrc.value = src; drawQuad(meterMat, meterRT); drawQuad(avgMat, avgRT);
		const now = performance.now(); const realDt = Math.min(.25, (now - lastT) / 1000); lastT = now;
		adaptMat.uniforms.uBase.value = Math.log2(GRADE.exposure); adaptMat.uniforms.uOn.value = OPT.meter ? 1 : 0; adaptMat.uniforms.uK.value = GRADE.meterK; adaptMat.uniforms.uCal.value = GRADE.lcal;
		adaptMat.uniforms.uA.value = adFirst ? 1 : 1 - Math.exp(-Math.max(dt || 0, realDt) / GRADE.tau); adFirst = 0;
		adaptMat.uniforms.tPrev.value = adapt[adI].texture; drawQuad(adaptMat, adapt[1 - adI]); adI = 1 - adI;
		outMat.uniforms.tSrc.value = src; outMat.uniforms.tAdapt.value = adapt[adI].texture; outMat.uniforms.uFrame.value = ++frameN % 64;
		outMat.uniforms.uAO.value = gtao && OPT.ao ? .55 : 0; outMat.uniforms.tAO.value = gtao ? gtao.pdRenderTarget.texture : null;
		outMat.uniforms.uContrast.value = GRADE.contrast; outMat.uniforms.uSat.value = GRADE.saturation;
		drawQuad(outMat, null);
	}
	function bind(c) { ctx = c; }
	function readMeter() { const b = new Uint16Array(4); renderer.readRenderTargetPixels(adapt[adI], 0, 0, 1, 1, b); const f = THREE.DataUtils.fromHalfFloat; return { exposureLog2: f(b[0]), meterLog2: f(b[1]), exposure: 2 ** f(b[0]) }; }
	function reset() { accN = 0; adFirst = 1; }
	return { OPT, GRADE, HDR, DIRK, MIR, material, patch, key, mesh, setup, refresh, bind, render, readMeter, reset, get accN() { return accN; }, get sun() { return sun; } };
}
