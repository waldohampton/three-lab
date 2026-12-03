import * as THREE from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';

/* ------------------------------------------------------------------ *
 *  The lens.
 *
 *  A whole frame that is sharp to the horizon reads as a render, not a
 *  photograph. Everything here is one job: put a focus plane on the
 *  subject and let the rest of the frame fall away from it, the way a
 *  stills lens does at f4 on a product table.
 *
 *  Implementation is three's BokehPass. It re-renders the scene into its
 *  own depth target with a MeshDepthMaterial, so a frame costs one more
 *  geometry pass. The alternative was a shader reading the composer's
 *  depth attachment, but that buffer is multisampled (`samples: 4`) and
 *  a multisampled depth attachment cannot be sampled as a texture
 *  without resolving it first, which three does not do. Dropping MSAA to
 *  get a depth texture would trade stair-stepped silhouettes for a
 *  cheaper blur, which is the wrong trade.
 *
 *  The rig owns: the pass, focus tracking, the aperture ramp with scroll,
 *  the `f` key, and the post line in the HUD.
 * ------------------------------------------------------------------ */

// Aperture is in the BokehShader's units: blur in uv per metre of
// defocus. Bigger number, shallower depth of field. These two are tuned
// against the scene, not copied from a formula: wide framing is nearly
// flat, the close keyframe has a visible falloff down the plinth.
const APERTURE_WIDE = 0.0024;
const APERTURE_CLOSE = 0.0032;

// Cap on the blur, in uv. At the close keyframe 0.022 is a radius of
// roughly 6px at 720p on the far floor, which is where a surface stops
// reading as a surface. Wide framing keeps this low: everything is
// further away there, so a small cap is all the softness it needs.
const BLUR_WIDE = 0.008;
const BLUR_CLOSE = 0.022;

// Focus racks over roughly a third of a second. Fast enough to feel
// deliberate on a swap, slow enough that it is a move, not a cut.
const EASE = 2.8;

// Aim this far in front of the subject's centre, as a fraction of its
// radius. A photographer focuses on the near edge of the thing.
const FRONT_BIAS = 0.2;

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _centre = new THREE.Vector3();
const _point = new THREE.Vector3();
const _forward = new THREE.Vector3();

class Lens {
  /**
   * @param {object} o
   * @param {import('three/addons/postprocessing/EffectComposer.js').EffectComposer} o.composer
   * @param {THREE.Scene} o.scene
   * @param {THREE.PerspectiveCamera} o.camera
   * @param {() => {bloom: boolean, aa: number}} [o.state] current bloom and
   *        sample count, read when the HUD line is rewritten.
   * @param {string} [o.hud] selector for the post readout.
   */
  constructor({ composer, scene, camera, state, hud = '#hud-post' }) {
    this.camera = camera;
    this.state = state || (() => ({ bloom: false, aa: 0 }));
    this.hudSelector = hud;

    this.pass = new BokehPass(scene, camera, {
      focus: 4.0,
      aperture: APERTURE_WIDE,
      maxblur: BLUR_WIDE,
    });
    // After bloom and before the pass that tone maps and writes to the
    // canvas: the bokeh has to blend linear HDR, not display values.
    const out = composer.passes.findIndex((p) => p.constructor.name === 'OutputPass');
    composer.insertPass(this.pass, out === -1 ? composer.passes.length : out);

    this._focus = 4.0;
    this._primed = false;
    this._subject = null;
    this._radius = 0.4;
    this._hud = null;

    addEventListener('keydown', (e) => {
      if (e.key === 'f' || e.key === 'F') this.enabled = !this.enabled;
    });

    this.sync();
  }

  get enabled() {
    return this.pass.enabled;
  }

  set enabled(on) {
    this.pass.enabled = !!on;
    this.sync();
  }

  get focus() {
    return this._focus;
  }

  /** Copy the current post state into the HUD readout. */
  sync() {
    if (!this._hud) this._hud = document.querySelector(this.hudSelector);
    if (!this._hud) return;
    const s = this.state();
    const parts = [s.bloom ? 'bloom' : 'off', s.aa ? 'msaa' : 'no aa'];
    parts.push(this.enabled ? 'dof' : 'no dof');
    this._hud.textContent = parts.join(' / ');
  }

  /**
   * Per-frame update. `subject` is the active object (any Object3D) or a
   * world-space point; `progress` is scroll 0..1.
   */
  update(dt, subject, progress = 0) {
    const t = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(progress, 0, 1), 0, 1);
    const u = this.pass.uniforms;
    u.aperture.value = APERTURE_WIDE + (APERTURE_CLOSE - APERTURE_WIDE) * t;
    u.maxblur.value = BLUR_WIDE + (BLUR_CLOSE - BLUR_WIDE) * t;

    const target = subject ? this.depthOf(subject) : this._focus;
    if (!this._primed) {
      this._focus = target; // first frame: no rack from a placeholder value
      this._primed = true;
    } else {
      this._focus += (target - this._focus) * Math.min(1, dt * EASE);
    }
    u.focus.value = this._focus;
    return this._focus;
  }

  /**
   * Distance from the camera to the subject measured along the view axis,
   * which is the axis BokehShader compares against (`focus + viewZ`).
   */
  depthOf(subject) {
    this.camera.getWorldDirection(_forward);

    if (subject.isObject3D) {
      if (subject !== this._subject) {
        _box.setFromObject(subject);
        _box.getCenter(_centre);
        this._radius = _box.getSize(_size).length() * 0.5 || 0.4;
        this._subject = subject;
      }
      _point.copy(_centre).addScaledVector(_forward, -this._radius * FRONT_BIAS);
    } else {
      _point.copy(subject);
    }

    return _point.sub(this.camera.position).dot(_forward);
  }

  dispose() {
    this.pass.dispose();
  }
}

export function createLens(options) {
  return new Lens(options);
}

export { Lens };
