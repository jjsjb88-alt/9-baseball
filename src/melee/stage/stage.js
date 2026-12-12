// The battle stage: PixiJS scene in a 480x270 logical world (pixel art at integer-ish scale), a camera,
// two actors, pixelfx effect layers, ambient rain/fog/embers and the cue player for compiled turns.
// Rules never run here: the stage replays a script compiled from engine events.

import { Application, Assets, Container, Graphics, Rectangle, Sprite, Texture, TilingSprite } from 'pixi.js';
import { ARCHER_ART, ART_SCALE, CELL, HERO, PIVOT, bgGateUrl } from '../art/assets.js';
import { PixelLayer, makeCanvas } from './pixel-layer.js';
import { flightArrow } from './projectile-art.js';
import { MODULES, PAL, spawnNumber, spawnRecipe, wardRibbon } from './fx.js';
import { draftContact, exchangeStyle, exchangeEdge, wardClash } from './exchange-fx.js';
import { doctrineEdge, forgeContact } from './technique-fx.js';
import { MASTERY_FX_CUES } from './mastery-fx.js';
import { STATE_CUES, contactPose, frozenAt, frozenBefore, slowAt } from './timeline.js';
import { ClipClock } from './clip-clock.js';
import { coverCells } from '../engine/zones.js';
import { bodyMarks } from './body-marks.js';
import { footprintSpokes } from '../ui/piece-drag.js';
import { EncounterEffects } from './encounter-effects.js';
import { AmbientLight } from './ambient-light.js';
import { lightsFor } from './ambient-model.js';

export const W = 480;
export const H = 270;
export const CONTEXT_RESTORE_GRACE_MS = 4000;
const HERO_Y = 236;
export const POS = {
  far: { hero: 118, archer: 392, ay: 214, as: 0.74 },
  mid: { hero: 140, archer: 316, ay: 224, as: 0.87 },
  // close: weapons may cross, bodies never (the v1 figures are ~110 world px wide)
  close: { hero: 158, archer: 250, ay: 234, as: 1 },
};
const ease = {
  outCubic: (u) => 1 - (1 - u) ** 3,
  inOutCubic: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  outBack: (u) => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2,
};
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Zone overlay colours.
const C = { threat: 0xff7a4a, red: 0xff3a2e, cover: 0x62d8cc, precise: 0xffc23d, link: 0xa5efe6, hover: 0xffffff, ink: 0x0b0f14, cream: 0xffe6ba };

// The planning marks on the hero are drawn in world pixels, like the art: open corner brackets round each zone a shot
// is aimed at, with the shot order in 3x5 digits on a plate at the corner (the same numbers as the 3x3 over the
// enemy's head; several shots on one zone read 1·3). A card that answers it closes the brackets into a frame (gold, with a
// diamond, for the precise catch).
const GLYPH = {
  1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '011', '001', '111'],
  4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'], 6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '010', '010', '010'], 8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'],
  dot: ['0', '0', '1', '0', '0'],
  diamond: ['0110', '1111', '1111', '0110'], // even width so it centres on the zone's pixel corner at one-pixel strokes
  diamondSmall: ['010', '111', '010'], // at two-pixel strokes: 6 world px, centred the same way
};
function glyph(g, rows, x, y, px, color, alpha = 1) {
  rows.forEach((row, j) => [...row].forEach((bit, i) => { if (bit === '1') g.rect(x + i * px, y + j * px, px, px).fill({ color, alpha }); }));
}
/** Corner brackets round [x0,x1]x[y0,y1], outlined in ink like the sprites so they read on armour of the same hue. */
function brackets(g, x0, y0, x1, y1, arm, px, color, alpha) {
  const bars = [];
  for (const [cx, sx] of [[x0, 1], [x1 - px, -1]]) {
    for (const [cy, sy] of [[y0, 1], [y1 - px, -1]]) {
      bars.push([cx + (sx < 0 ? px - arm : 0), cy, arm, px], [cx, cy + (sy < 0 ? px - arm : 0), px, arm]);
    }
  }
  for (const [x, y, w, h] of bars) g.rect(x - 1, y - 1, w + 2, h + 2).fill({ color: C.ink, alpha: 0.85 * alpha });
  for (const [x, y, w, h] of bars) g.rect(x, y, w, h).fill({ color, alpha });
}
/** A closed frame with clipped corners and a faint tint: the zone is answered. */
function frame(g, x0, y0, x1, y1, px, color, alpha) {
  const bars = [[x0 + px, y0, x1 - x0 - 2 * px, px], [x0 + px, y1 - px, x1 - x0 - 2 * px, px], [x0, y0 + px, px, y1 - y0 - 2 * px], [x1 - px, y0 + px, px, y1 - y0 - 2 * px]];
  g.rect(x0 + px, y0 + px, x1 - x0 - 2 * px, y1 - y0 - 2 * px).fill({ color, alpha: 0.16 * alpha });
  for (const [x, y, w, h] of bars) g.rect(x - 1, y - 1, w + 2, h + 2).fill({ color: C.ink, alpha: 0.85 * alpha });
  for (const [x, y, w, h] of bars) g.rect(x, y, w, h).fill({ color, alpha });
}
/** The shot-order plate hung on the bracket's top-right corner: ink rim, coloured fill, ink digits split by a dot. */
function plate(g, x, y, numbers, px, color) {
  const digits = numbers.map(String);
  const w = digits.length * 6 * px - 3 * px + 2 * px;
  const h = 7 * px;
  const left = x - px, top = y - h + px;
  g.rect(left - px, top - px, w + 2 * px, h + 2 * px).fill({ color: C.ink, alpha: 0.9 });
  g.rect(left, top, w, h).fill({ color });
  digits.forEach((d, i) => {
    glyph(g, GLYPH[d] ?? GLYPH[9], left + px + i * 6 * px, top + px, px, C.ink);
    if (i > 0) glyph(g, GLYPH.dot, left + px + i * 6 * px - 2 * px, top + px, px, C.ink);
  });
}
/**
 * A dotted line of whole pixels between two zones (the CONNECT link). It starts where the line leaves each end's sight
 * box ([half width, half height]), so it never runs over a mark; zones close enough that nothing is left still get a
 * dot at the midpoint, so the link never disappears.
 */
function dotted(g, a, b, boxA, boxB, px, color, alpha = 1) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!len) return;
  const exit = ([hw, hh]) => Math.min(Math.abs(dx) > 0 ? (hw * len) / Math.abs(dx) : Infinity, Math.abs(dy) > 0 ? (hh * len) / Math.abs(dy) : Infinity) + 2 * px;
  const from = exit(boxA), to = len - exit(boxB);
  const at = (d) => [Math.round((a.x + (dx * d) / len) / px) * px, Math.round((a.y + (dy * d) / len) / px) * px];
  const dots = [];
  for (let d = from; d <= to; d += 2 * px) dots.push(at(d));
  if (!dots.length) dots.push(at(len / 2));
  for (const [x, y] of dots) g.rect(x - 1, y - 1, px + 2, px + 2).fill({ color: C.ink, alpha: 0.6 * alpha }); // all the ink first,
  for (const [x, y] of dots) g.rect(x, y, px, px).fill({ color, alpha }); // so a neighbour's rim never dulls a dot
}

/** Breath ~1.5 px at the crown every 2.6 s, a lean ~1.5 px at the crown every 4.3 s; weight 0..1. Feet stay put. */
export function lifeAt(t, phase = 0, weight = 1) {
  if (!weight) return { breath: 0, lean: 0 };
  const tau = Math.PI * 2;
  return {
    breath: weight * 0.012 * (0.5 + 0.5 * Math.sin((t / 2.6) * tau + phase)),
    lean: weight * 0.011 * Math.sin((t / 4.3) * tau + phase * 1.7),
  };
}

export class Actor {
  constructor(art, base, white, tint, extra = {}) {
    this.art = art;
    this.textures = new Map();
    this.whites = new Map();
    for (const f of art.frames) {
      const rect = new Rectangle(f.x, f.y, CELL, CELL);
      const [colorLayer, whiteLayer] = extra[f.sheet] ?? [base, white];
      this.textures.set(f.key, new Texture({ source: colorLayer.source, frame: rect }));
      this.whites.set(f.key, new Texture({ source: whiteLayer.source, frame: rect }));
    }
    this.view = new Container();
    this.sprite = new Sprite();
    this.sprite.anchor.set(PIVOT[0] / CELL, PIVOT[1] / CELL);
    this.sprite.tint = tint;
    this.white = new Sprite();
    this.white.anchor.copyFrom(this.sprite.anchor);
    this.white.alpha = 0;
    if (art.rim != null) {
      this.rim = new Sprite();
      this.rim.anchor.copyFrom(this.sprite.anchor);
      this.rim.tint = art.rim;
      this.rim.alpha = 0.30;
      this.rim.position.set(-1, -1);
      this.view.addChild(this.rim);
    }
    this.view.addChild(this.sprite, this.white);
    this.x = 0; this.y = 0; this.scale = 1;
    this.tweens = [];
    this.hold = { dx: 0, dy: 0 };
    this.squash = null;
    this.flash = null;
    this.clock = new ClipClock(art);
    // breathing and a slow lean in the wind while the body holds still (idle, ready, guard): the artist's frames
    // stay as drawn, the whole figure only rises and sways about its planted feet
    this.alive = true;
    this.calm = 0;
    this.lastT = null;
    this.lifeTime = 0;
    this.phase = Math.random() * Math.PI * 2;
  }

  get pose() { return this.clock.pose; }
  get cur() { return this.clock.cur; }

  /** Sprite px → world px: depth scale times the art's logical scale. */
  get k() { return this.scale * ART_SCALE; }

  show(key) {
    if (!key) return;
    this.sprite.texture = this.textures.get(key);
    this.white.texture = this.whites.get(key);
    if (this.rim) this.rim.texture = this.white.texture;
  }

  setPose(name, t = 0, opts) {
    this.poseEnd = opts?.hold == null ? Infinity : t + opts.hold;
    this.show(this.clock.set(name, t, opts));
  }

  animate(t) { this.show(this.clock.tick(Math.min(t, this.poseEnd))); }

  /**
   * Offsets from active tweens at scene time t. `rot` is a lean about the feet (radians, + tips forward), `dip`
   * a knee buckle as a fraction of height, squashed toward the feet so they stay planted on their shadow.
   */
  offset(t) {
    let dx = this.hold.dx, dy = this.hold.dy, rot = 0, dip = 0;
    for (const tw of this.tweens) {
      const u = clamp((t - tw.t0) / tw.dur);
      if (tw.shape === 'bounce' || tw.shape === 'lean') {
        // snaps in over the first fifth, eases back over the rest
        const k = u < 0.22 ? ease.outCubic(u / 0.22) : 1 - ease.inOutCubic((u - 0.22) / 0.78);
        dx += (tw.dx ?? 0) * k; dy += (tw.dy ?? 0) * k; rot += (tw.rot ?? 0) * k; dip += (tw.dip ?? 0) * k;
      } else if (tw.shape === 'lunge') {
        const k = u < 0.3 ? ease.outCubic(u / 0.3) : u < 0.65 ? 1 : 1 - ease.inOutCubic((u - 0.65) / 0.35);
        dx += tw.dx * k; rot += (tw.rot ?? 0) * k; dip += (tw.dip ?? 0) * k;
      }
    }
    this.tweens = this.tweens.filter((tw) => t < tw.t0 + tw.dur + 0.01);
    return { dx, dy, rot, dip };
  }

  apply(t) {
    this.animate(t);
    const o = this.offset(t);
    this.view.position.set(Math.round(this.x + o.dx), Math.round(this.y + o.dy));
    this.sprite.rotation = o.rot;
    this.white.rotation = o.rot;
    let sx = this.k, sy = this.k * (1 - o.dip);
    if (this.squash) {
      const u = clamp((t - this.squash.t0) / this.squash.dur);
      const k = this.squash.k * Math.sin(u * Math.PI) * (1 - u);
      sx *= 1 + k; sy *= 1 - k;
      if (u >= 1) this.squash = null;
    }
    const { breath, lean } = this.life(t);
    sy *= 1 + breath;
    this.sprite.scale.set(sx, sy);
    this.white.scale.set(sx, sy);
    this.sprite.skew.x = this.white.skew.x = lean;
    if (this.rim) {
      this.rim.rotation = o.rot;
      this.rim.scale.set(sx, sy);
      this.rim.skew.x = lean;
    }
    if (this.flash) {
      const u = clamp((t - this.flash.t0) / this.flash.dur);
      this.white.alpha = (u < 0.5 ? 1 : 1 - (u - 0.5) * 2) * (this.flash.alpha ?? 1);
      this.white.tint = this.flash.color;
      if (u >= 1) { this.flash = null; this.white.alpha = 0; }
    }
  }

  /** Idle life at actor time t: a breath (fraction of height) and a lean (skew, radians), eased in and out. */
  life(t) {
    // Actor time rewinds to 0 at every turn: a step backwards counts as one frame, so calm still eases
    // and the breath runs on its own clock without a jump. A hit-stop (t held) holds both.
    const step = this.lastT == null ? 0 : t - this.lastT;
    const dt = step < 0 ? 1 / 60 : Math.min(0.1, step);
    this.lastT = t;
    this.lifeTime += dt;
    const still = this.alive && /idle|Idle|ready|guard|aim/.test(this.pose ?? '');
    this.calm += ((still ? 1 : 0) - this.calm) * Math.min(1, dt * 4);
    if (this.calm < 0.01) return { breath: 0, lean: 0 };
    return lifeAt(this.lifeTime, this.phase, this.calm);
  }

  /** World point of a cell-space point of the drawn frame. */
  world(cx, cy, t = 0) {
    const o = this.offset(t);
    const vx = (cx - PIVOT[0]) * this.k, vy = (cy - PIVOT[1]) * this.k * (1 - o.dip);
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    return { x: this.x + o.dx + vx * c - vy * s, y: this.y + o.dy + vx * s + vy * c };
  }
}

export class MeleeStage {
  constructor(host, { sound = null, reducedMotion = false, onCue = () => {}, debugSockets = false, encounterAssets, heroArt = HERO } = {}) {
    this.host = host;
    this.sound = sound;
    this.reducedMotion = reducedMotion;
    this.onCue = onCue;
    this.debugSockets = debugSockets;
    this.encounterAssets = encounterAssets;
    this.heroArt = heroArt;
    this.enemyArt = encounterAssets?.art ?? ARCHER_ART;
    this.enemyPhase = 1;
    this.distance = 'far';
    this.camera = { mode: 'plan', from: null, to: null, t0: 0, dur: 0, cur: null };
    this.shakes = [];
    this.zoomPunch = null;
    this.script = null;
    this.sceneT = 0;
    this.actorT = 0; // scene time minus hit-stop: actors hold still inside a freeze
    this.realT = 0;
    this.speed = 1;
    this.plan = null;
    this.hover = null;
    this.destroyed = false;
    this.ghosts = [];
    this.flashes = [];
    this.dimTarget = 0;
    this.seed = 1;
  }

  async init() {
    const app = new Application();
    await app.init({
      backgroundAlpha: 0, antialias: false, resolution: Math.min(2, window.devicePixelRatio || 1),
      autoDensity: true, resizeTo: this.host, roundPixels: true, preference: 'webgl', powerPreference: 'high-performance',
    });
    if (this.destroyed) { app.destroy(true); return; }
    this.app = app;
    app.canvas.classList.add('melee-canvas');
    app.canvas.setAttribute('aria-hidden', 'true');
    this.host.appendChild(app.canvas);
    // Phones drop the GL context when the tab is backgrounded or memory is tight, then restore it. Pixi re-uploads
    // on restore, so only report a failure when the context stays lost while the page is visible.
    app.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.armContextLoss(); });
    app.canvas.addEventListener('webglcontextrestored', () => {
      clearTimeout(this.contextLossTimer); this.contextLossTimer = null;
      if (!this.destroyed) this.onCue({ type: 'contextRestored' });
    });

    const [heroTex, archerTex, bgTex, doctrineTex, masteryTex] = await Promise.all([
      Assets.load(this.heroArt.url),
      this.encounterAssets ? this.loadEnemyTexture() : Assets.load(this.enemyArt.url),
      Assets.load(this.encounterAssets?.backdrop ?? bgGateUrl),
      this.heroArt.doctrineUrl && Assets.load(this.heroArt.doctrineUrl),
      this.heroArt.masteryUrl && Assets.load(this.heroArt.masteryUrl),
    ]);
    for (const t of [heroTex, archerTex, bgTex, doctrineTex, masteryTex]) if (t) t.source.scaleMode = 'nearest';
    if (this.destroyed) { this.unloadEnemyTexture(); return; }

    this.root = new Container();
    this.world = new Container();
    this.root.addChild(this.world);
    // clip to the 480x270 frame: the camera never shows past the painted edges into the letterbox
    this.clip = new Graphics().rect(0, 0, W, H).fill(0xffffff);
    this.root.addChild(this.clip);
    this.root.mask = this.clip;
    app.stage.addChild(this.root);

    this.bg = new Sprite(bgTex);
    this.bgFlash = new Graphics().rect(0, 0, W, H).fill(0xbfe8ff);
    this.bgFlash.alpha = 0;
    this.bgFlash.blendMode = 'add';
    this.fogBack = this.makeFog(0.55, 4);
    this.embers = new Graphics();
    this.shadows = new Graphics();
    this.overlay = new Graphics();
    this.ghostLayer = new Container();
    this.ghostBack = new Container(); // afterimages that pass behind the archer
    this.fxBack = new PixelLayer(W, H, { lightK: 0.9 });
    this.fx = new PixelLayer(W, H);
    this.rain = new Graphics();
    this.fogFront = this.makeFog(this.encounterAssets ? 0.13 : 0.22, 9);

    this.whiteAtlases = [this.whiteTexture(heroTex), this.whiteTexture(archerTex)];
    const extra = {};
    for (const [sheet, texture] of Object.entries({ doctrine: doctrineTex, mastery: masteryTex })) {
      if (!texture) continue;
      const white = this.whiteTexture(texture);
      this.whiteAtlases.push(white);
      extra[sheet] = [texture, white];
    }
    this.hero = new Actor(this.heroArt, heroTex, this.whiteAtlases[0], 0xeef3f4, extra);
    this.archer = new Actor(this.enemyArt, archerTex, this.whiteAtlases[1], this.encounterAssets ? 0xffffff : 0xdde6e6);
    this.hero.alive = this.archer.alive = !this.reducedMotion;
    this.hero.setPose('hero-idle-a', 0);
    this.archer.setPose(this.enemyPose('archer-idle'), 0);

    this.ambient = new AmbientLight(lightsFor(this.encounterAssets?.backdropKey ?? 'gate'), [this.hero, this.archer], { reducedMotion: this.reducedMotion });
    this.world.addChild(this.bg, this.bgFlash, this.ambient.glow, this.fogBack, this.ambient.streaks, this.embers, this.ambient.reflections, this.shadows, this.fxBack.colorSprite, this.fxBack.lightSprite,
      this.ghostBack, this.archer.view, this.ghostLayer, this.hero.view, this.overlay, this.fx.colorSprite, this.fx.lightSprite, this.rain, this.fogFront);
    if (this.encounterAssets) this.attachOrdnance();

    // Screen-space layers: flashes, dim, vignette, impact frame.
    this.screen = new Container();
    this.dim = new Graphics().rect(0, 0, W, H).fill(0x000000);
    this.dim.alpha = 0;
    this.flashRect = new Graphics().rect(0, 0, W, H).fill(0xffffff);
    this.flashRect.alpha = 0;
    this.vignette = new Sprite(this.vignetteTexture());
    this.vignette.alpha = 0.7;
    this.hurtVignette = new Sprite(this.vignetteTexture(0xb01818));
    this.hurtVignette.alpha = 0;
    this.screenFx = new PixelLayer(W, H);
    // the impact frame is authored at 320x180: its own layer, scaled to cover the whole 480x270 view
    this.impactFx = new PixelLayer(320, 180);
    for (const sp of [this.impactFx.colorSprite, this.impactFx.lightSprite]) sp.scale.set(W / 320, H / 180);
    this.screen.addChild(this.dim, this.vignette, this.hurtVignette, this.screenFx.colorSprite, this.screenFx.lightSprite, this.impactFx.colorSprite, this.impactFx.lightSprite, this.flashRect);
    this.root.addChild(this.screen);

    this.initRain();
    this.initEmbers();
    this.placeActors(this.distance, true);
    this.camera.cur = this.cameraTarget('plan');
    this.layout();
    app.renderer.on('resize', () => this.layout());
    app.ticker.add((tk) => this.tick(Math.min(0.05, tk.deltaMS / 1000)));
    return this;
  }

  async loadEnemyTexture() {
    const source = new Image();
    source.src = this.enemyArt.url;
    await source.decode();
    this.enemyTexture = Texture.from(source, true);
    return this.enemyTexture;
  }

  unloadEnemyTexture() {
    this.enemyTexture?.destroy(true);
    this.enemyTexture = null;
  }

  enemyPose(pose) {
    if (!this.encounterAssets || !pose.startsWith('archer-')) return pose;
    if (pose === 'archer-down') return 'defeat';
    if (['archer-hit', 'archer-stagger', 'archer-knockback'].includes(pose)) return 'hurt';
    return this.enemyPhase === 2 ? 'phase2Idle' : 'idle';
  }

  whiteTexture(tex) {
    const src = tex.source.resource;
    const c = makeCanvas(tex.width, tex.height);
    const g = c.getContext('2d');
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    const t = Texture.from(c);
    t.source.scaleMode = 'nearest';
    return t;
  }

  vignetteTexture(color = 0x000000) {
    const c = makeCanvas(W, H);
    const g = c.getContext('2d');
    const r = (color >> 16) & 255, gg = (color >> 8) & 255, b = color & 255;
    const grad = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62);
    grad.addColorStop(0, `rgba(${r},${gg},${b},0)`);
    grad.addColorStop(1, `rgba(${r},${gg},${b},0.85)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    return Texture.from(c);
  }

  /** One frame of pixelfx fog, baked once and scrolled as a tiling sprite (no per-frame cost). */
  makeFog(alpha, speed) {
    const layer = new PixelLayer(W, H);
    const item = layer.spawn(MODULES.fog, { x: 0, y: 0, palette: PAL.fog, seed: speed });
    item.fx.update(speed);
    layer.update(0);
    const sprite = new TilingSprite({ texture: layer.colorTex, width: W, height: H });
    sprite.alpha = alpha;
    sprite.speed = speed;
    return sprite;
  }

  initRain() {
    this.drops = Array.from({ length: 120 }, (_, i) => this.newDrop(i, true));
    this.splashes = [];
  }

  newDrop(i, scatter = false) {
    // three depths: a fine far curtain, the middle rain and a few long near streaks
    const tier = i % 4 === 0 ? 2 : i % 3 === 0 ? 0 : 1;
    return { x: Math.random() * (W + 60) - 30, y: scatter ? Math.random() * H : -10 - Math.random() * 40, v: [150, 230, 330][tier], len: [3, 5, 9][tier],
      near: tier === 2, tier, ground: tier === 0 ? 130 + Math.random() * 30 : 160 + Math.random() * 105 };
  }

  initEmbers() {
    // Braziers on the painted gate (logical coords of the interim background).
    this.braziers = [[48, 128], [266, 128], [384, 126], [131, 128]];
    this.sparks = [];
  }

  attachOrdnance() {
    this.ordnance = new EncounterEffects(this);
    this.world.addChildAt(this.ordnance.ground, this.world.getChildIndex(this.shadows));
    this.world.addChildAt(this.ordnance.behind, this.world.getChildIndex(this.hero.view));
    this.world.addChildAt(this.ordnance.air, this.world.getChildIndex(this.overlay));
  }

  layout() {
    if (!this.app) return;
    const { width, height } = this.app.screen;
    const s = Math.min(width / W, height / H);
    this.root.scale.set(s);
    this.root.position.set(Math.round((width - W * s) / 2), Math.round((height - H * s) / 2));
    this.fitScale = s;
  }

  placeActors(distance, snap = false) {
    const p = this.positions(distance);
    this.distance = distance;
    if (snap) {
      this.hero.x = p.hero; this.hero.y = HERO_Y; this.hero.scale = 1;
      this.archer.x = p.archer; this.archer.y = p.ay; this.archer.scale = p.as;
    }
  }

  positions(distance) {
    const p = POS[distance];
    if (!this.encounterAssets) return p;
    // Normalise the drawn figure, not its transparent 160 px carrier. Preserve
    // creature proportions and the existing close-range socket geometry.
    const compact = clamp((90 - this.enemyArt.idleHeight) * 0.0045, 0, 0.18);
    if (distance === 'far') return { ...p, archer: 345, as: p.as + 0.09 + compact * 0.64 };
    const clearance = (this.enemyArt.clearance ?? 0) * ART_SCALE;
    return { ...p, archer: p.archer + clearance * (distance === 'close' ? 0.63 : 0.2),
      as: distance === 'mid' ? p.as + 0.04 + compact * 0.36 : p.as };
  }

  cameraTarget(mode, distance = this.distance) {
    const p = this.positions(distance);
    let z, fx, fy;
    if (mode === 'plan') {
      // the hero sits left of the card tray and as high as the floor allows, so every zone stays reachable
      z = this.encounterAssets ? 1.16 : 1.3;
      fx = p.hero + 110; fy = this.encounterAssets ? 153 : 166;
    } else {
      z = { far: 1.04, mid: 1.09, close: 1.17 }[distance];
      fx = (p.hero + p.archer) / 2 + (this.camBias ?? 0); fy = { far: 138, mid: 146, close: 154 }[distance];
    }
    const hw = W / (2 * z), hh = H / (2 * z);
    return { z, x: clamp(fx, hw, W - hw), y: clamp(fy, hh, H - hh) };
  }

  setCamera(mode, dur, t = this.sceneT) {
    this.camera = { mode, from: { ...this.camera.cur }, to: this.cameraTarget(mode), t0: t, dur, cur: this.camera.cur };
  }

  // ---- planning view -----------------------------------------------------------------------------------

  /** Battle state for the planning view (positions, poses, the threat overlay). */
  showState(state, { snap = true } = {}) {
    this.state = state;
    this.enemyPhase = state.enemy.phase ?? 1;
    this.placeActors(state.distance, snap);
    if (snap) {
      this.camera.cur = this.cameraTarget('plan');
      this.camera.mode = 'plan';
      if (state.phase === 'plan') this.resetHolds();
      const keep = { keep: true };
      this.hero.setPose(state.phase === 'won' ? 'hero-victory' : state.phase === 'lost' ? 'hero-down' : 'hero-idle-a', this.actorT, keep);
      this.archer.setPose(this.enemyPose(state.phase === 'won' ? 'archer-down' : 'archer-idle'), this.actorT, keep);
    }
    this.hurtVignette.alpha = state.player.hp / state.player.maxHp < 0.3 ? 0.35 : 0;
  }

  setPlan(analysis, hover = null) {
    this.plan = analysis;
    this.hover = hover;
  }

  /** Zone sockets of the hero's planning pose in world space. */
  heroZones(pose = this.hero.pose) {
    const k = this.hero.k;
    return this.heroSockets(pose).map((z) => ({ ...this.hero.world(z.x, z.y, this.actorT), rx: z.rx * k, ry: z.ry * k }));
  }

  /** Cell-space sockets: of the drawn frame for the current pose, else of the frame another pose settles on. */
  heroSockets(pose = this.hero.pose) {
    const cur = this.hero.cur;
    return pose === this.hero.pose && cur ? this.heroArt.socketsAt(cur.row, cur.i) : this.heroArt.socketsFor(pose);
  }

  /** Client pixels per world pixel (one layout read). */
  clientScale() {
    const r = this.app.canvas.getBoundingClientRect();
    return this.world.scale.x * this.root.scale.x * (r.width / this.app.screen.width);
  }

  /** Hide the planning marks (a result card covers the stage). */
  setMarksHidden(hidden) {
    this.marksHidden = hidden;
  }

  /** Client pixel → world point through root and camera. */
  toWorld(clientX, clientY) {
    const r = this.app.canvas.getBoundingClientRect();
    const sx = (clientX - r.left) * (this.app.screen.width / r.width);
    const sy = (clientY - r.top) * (this.app.screen.height / r.height);
    const lx = (sx - this.root.position.x) / this.root.scale.x;
    const ly = (sy - this.root.position.y) / this.root.scale.y;
    const w = this.world;
    return { x: (lx - w.position.x) / w.scale.x, y: (ly - w.position.y) / w.scale.y };
  }

  /** World point → client pixel (for DOM labels). */
  toClient(p) {
    const r = this.app.canvas.getBoundingClientRect();
    const w = this.world;
    const lx = p.x * w.scale.x + w.position.x, ly = p.y * w.scale.y + w.position.y;
    const sx = lx * this.root.scale.x + this.root.position.x, sy = ly * this.root.scale.y + this.root.position.y;
    return { x: r.left + sx * (r.width / this.app.screen.width), y: r.top + sy * (r.height / this.app.screen.height) };
  }

  /** The body zone under a client point, generous enough for a thumb; null when off the body. */
  zoneAt(clientX, clientY, slack = 2.1) {
    if (!this.app) return null;
    const p = this.toWorld(clientX, clientY);
    let best = null, bestD = Infinity;
    this.heroZones().forEach((z, i) => {
      const d = Math.hypot((p.x - z.x) / (z.rx * slack), (p.y - z.y) / (z.ry * slack));
      if (d < 1 && d < bestD) { best = i; bestD = d; }
    });
    return best;
  }

  drawOverlay(t) {
    const g = this.overlay;
    g.clear();
    const planning = this.camera.mode === 'plan' && !this.script && this.state?.phase === 'plan' && !this.marksHidden;
    if (!planning && !this.debugSockets) return;
    const zones = this.heroZones();
    const pulse = 0.5 + 0.5 * Math.sin(t * 6);
    if (planning) {
      // small screens get two-pixel strokes and digits so the numbers stay ~10 screen px tall, and smaller sights so
      // neighbouring zones do not run into each other
      const px = this.clientScale() >= 1.8 ? 1 : 2;
      const [lo, hi] = px === 1 ? [4, 6] : [3, 4];
      const step = pulse > 0.5 ? px : 0; // the next unanswered shot's brackets breathe one pixel, in steps like the art
      const marks = bodyMarks(this.state, this.plan);
      const next = Math.min(...marks.filter((m) => !m.answered).flatMap((m) => m.shots));
      const hoverCells = this.hover ? new Set(coverCells({ shape: this.hover.shape, extraZone: this.hover.extra }, this.hover.zone)) : new Set();
      const plates = []; // drawn last, so a neighbour's brackets never cover a number
      const boxes = []; // each sight's half size, where a CONNECT link leaves it
      // when a zone is first answered its frame clamps shut from a little wider, with a white first frame
      const lockedAt = this.lockedAt ?? (this.lockedAt = new Map());
      zones.forEach((z, i) => {
        const cx = Math.round(z.x), cy = Math.round(z.y);
        // a compact sight on the aim point (about 30 screen px across on a big screen), not the whole zone: big leg
        // zones would spread the corners too far apart to read as one mark
        const size = (r) => Math.min(hi * px, Math.max(lo * px, Math.round(r * 0.7)));
        const hw = size(z.rx), hh = size(z.ry);
        boxes[i] = [hw, hh];
        const arm = (Math.min(hw, hh) >= 5 * px ? 3 : 2) * px;
        const { shots, red, card, precise, answered, maybe, mitigated } = marks[i];
        const tag = shots.length > 0;
        const cardColor = precise ? C.precise : mitigated ? C.threat : C.cover;
        if (answered && !lockedAt.has(i)) lockedAt.set(i, t);
        if (!answered) lockedAt.delete(i);
        const age = answered ? t - lockedAt.get(i) : 1;
        const shut = age < 0.15 ? Math.round((1 - age / 0.15) * 3) * px : 0;
        const lockColor = age < 0.05 ? C.hover : cardColor;
        const box = (out) => [cx - hw - out, cy - hh - out, cx + hw + out, cy + hh + out];
        const out = answered ? shut : shots.includes(next) ? step : 0;
        const aimColor = red ? C.red : C.threat;
        if (answered) frame(g, ...box(out), px, lockColor, tag ? 1 : 0.65);
        else if (tag) brackets(g, ...box(out), arm, px, aimColor, 1);
        else if (maybe > 0) g.rect(cx - px, cy - px, 2 * px, 2 * px).fill({ color: C.threat, alpha: 0.25 + 0.5 * maybe }); // a less likely landing spot
        if (card && !answered) { // keep the outer threat marker visible around the card
          const inset = Math.min(hw, hh) >= 5 * px ? 2 * px : px;
          frame(g, cx - hw + inset, cy - hh + inset, cx + hw - inset, cy + hh - inset, px, cardColor, 0.6);
        }
        if (precise || (red && !answered && this.encounterAssets)) {
          const d = px === 1 ? GLYPH.diamond : GLYPH.diamondSmall;
          glyph(g, d, cx - (d[0].length * px) / 2, cy - (d.length * px) / 2, px, precise ? C.precise : C.cream);
        }
        if (tag) plates.push([cx + hw + out, cy - hh - out, shots, answered ? lockColor : aimColor]);
        if (hoverCells.has(i)) brackets(g, ...box(px), arm, px, C.hover, 0.5 + pulse * 0.5);
      });
      for (const [a, b] of this.plan?.links ?? []) dotted(g, zones[a], zones[b], boxes[a], boxes[b], px, C.link);
      // the card in hand or under the finger: its cells (white brackets above) joined into one piece
      if (this.hover) for (const [a, b] of footprintSpokes(this.hover.shape, this.hover.zone)) dotted(g, zones[a], zones[b], boxes[a], boxes[b], px, C.hover, 0.55 + 0.35 * pulse);
      for (const [x, y, shots, color] of plates) plate(g, x, y, shots, px, color);
    }
    if (this.debugSockets) {
      zones.forEach((z) => g.ellipse(z.x, z.y, z.rx, z.ry).stroke({ color: 0xff00ff, width: 0.5, alpha: 0.8 }));
    }
  }

  // ---- playback ----------------------------------------------------------------------------------------

  /** Play a compiled turn. Resolves when the last cue has run (or after skip()). */
  play(script, { speed = 1 } = {}) {
    // the scene clock restarts at 0: carry running clips over so idle loops keep their phase
    for (const a of [this.hero, this.archer]) a.clock.rebase(-this.actorT);
    this.script = script;
    this.cueIndex = 0;
    this.sceneT = 0;
    this.actorT = 0;
    this.clearTransient();
    this.speed = speed;
    return new Promise((resolve) => { this.resolvePlay = resolve; });
  }

  setSpeed(speed) { this.speed = speed; }

  /** Jump to the end: apply every remaining state cue silently and settle. */
  skip() {
    if (!this.script) return;
    this.sound?.stopCombat?.();
    const cues = this.script.cues;
    for (; this.cueIndex < cues.length; this.cueIndex++) this.runCue(cues[this.cueIndex], true);
    // settle every clip on its last frame (a skipped fall ends fallen, not standing)
    this.actorT = this.sceneT;
    for (const a of [this.hero, this.archer]) a.show(a.clock.settle(this.actorT));
    this.finishScript();
  }

  /** Per-turn presentation state that must never leak into the next turn. */
  clearTransient() {
    this.move = null;
    this.camBias = 0;
    this.ghostUntil = 0; this.ghostAcc = 0;
    this.ordnance?.clear();
    for (const a of [this.hero, this.archer]) {
      a.tweens = [];
      a.squash = null;
      a.flash = null;
      a.white.alpha = 0;
    }
  }

  resetHolds() {
    this.hero.hold = { dx: 0, dy: 0 }; this.archer.hold = { dx: 0, dy: 0 };
  }

  finishScript() {
    this.fx.stopAll();
    this.fxBack.stopAll();
    this.screenFx.stopAll();
    this.impactFx.stopAll();
    for (const l of [this.ghostLayer, this.ghostBack]) l.removeChildren().forEach((c) => c.destroy());
    this.ghosts = [];
    this.clearTransient();
    // a battle that just ended keeps its last picture (the hero may stand past the fallen archer)
    const ended = this.script?.cues.some((c) => c.type === 'result');
    if (!ended) this.resetHolds();
    this.placeActors(this.distance, true);
    this.dimTarget = 0;
    // off-script the actor clock is the scene clock again: shift clips by the hit-stop time so none jump
    const jump = this.sceneT - this.actorT;
    for (const a of [this.hero, this.archer]) a.clock.rebase(jump);
    this.actorT = this.sceneT;
    const done = this.resolvePlay;
    this.script = null;
    this.resolvePlay = null;
    done?.();
  }

  tick(realDt) {
    if (this.destroyed || !this.root) return;
    this.realT += realDt;
    let dt = realDt;
    if (this.script) {
      const k = this.speed * slowAt(this.script, this.sceneT);
      dt = realDt * k;
      const next = this.sceneT + dt;
      const cues = this.script.cues;
      while (this.cueIndex < cues.length && cues[this.cueIndex].t <= next) this.runCue(cues[this.cueIndex++], false);
      this.sceneT = next;
      if (this.sceneT >= this.script.duration && this.cueIndex >= cues.length) this.finishScript();
    } else {
      this.sceneT += dt;
    }
    const frozen = this.script ? frozenAt(this.script, this.sceneT) : false;
    this.actorT = this.script ? this.sceneT - frozenBefore(this.script, this.sceneT) : this.sceneT;
    const fxDt = frozen ? 0 : dt;

    // actors
    this.updateMoves(this.actorT);
    this.hero.apply(this.actorT);
    this.archer.apply(this.actorT);
    this.drawShadows();
    this.updateGhosts(fxDt);

    // effects hold during hit-stop; the camera keeps shaking
    this.fxBack.update(fxDt);
    this.fx.update(fxDt);
    this.screenFx.update(fxDt);
    // an impact frame plays out inside the hit-stop it belongs to
    this.impactFx.update(realDt * this.speed);
    this.updateAmbient(frozen ? 0 : dt, realDt);
    this.updateCamera(realDt);
    this.updateScreen(realDt);
    this.drawOverlay(this.realT);
    this.ordnance?.draw(this.actorT);
  }

  updateMoves(t) {
    const m = this.move;
    if (!m) return;
    const u = ease.inOutCubic(clamp((t - m.t0) / m.dur));
    if (m.hero) { this.hero.x = lerp(m.hero[0], m.hero[1], u); this.hero.hold.dx = lerp(m.heroHold, 0, u); }
    if (m.archer) {
      this.archer.x = lerp(m.archer[0], m.archer[1], u);
      this.archer.y = lerp(m.ay[0], m.ay[1], u) - Math.sin(u * Math.PI) * (m.hop ?? 0);
      this.archer.scale = lerp(m.as[0], m.as[1], u);
      this.archer.hold.dx = lerp(m.archerHold, 0, u);
    }
    if (u >= 1) this.move = null;
  }

  drawShadows() {
    const g = this.shadows;
    g.clear();
    for (const a of [this.hero, this.archer]) {
      const o = a.offset(this.actorT);
      const x = a.x + o.dx;
      if (a === this.archer && this.encounterAssets) {
        const width = Math.round(clamp(a.art.idleWidth * 0.58, 31, 69) * a.k);
        const left = Math.round(x - width / 2), floor = Math.round(a.y);
        g.rect(left + 4, floor - 3, width - 8, 8).rect(left, floor, width, 3).fill({ color: 0x151721, alpha: 0.52 });
        g.rect(left + 7, floor - 1, width - 14, 4).fill({ color: 0x0f1018, alpha: 0.68 });
      } else g.ellipse(x, a.y + 1, 28 * a.k, 4 * a.k).fill({ color: 0x000000, alpha: 0.5 });
    }
  }

  updateGhosts(dt) {
    const h = this.hero;
    if (this.ghostUntil && this.sceneT < this.ghostUntil && dt > 0) {
      this.ghostAcc = (this.ghostAcc ?? 0) + dt;
      if (this.ghostAcc > 0.04) {
        this.ghostAcc = 0;
        const s = new Sprite(h.white.texture);
        s.anchor.copyFrom(h.sprite.anchor);
        s.position.copyFrom(h.view.position);
        s.scale.copyFrom(h.sprite.scale);
        s.tint = 0x62d8cc;
        s.alpha = 0.55;
        s.blendMode = 'add';
        this.ghostLayer.addChild(s);
        this.ghosts.push({ s, life: 0.3, max: 0.3, peak: 0.55 });
      }
    }
    for (const g of this.ghosts) { g.life -= dt; g.s.alpha = Math.max(0, Math.min(1, g.life / g.max)) * g.peak; }
    const dead = this.ghosts.filter((g) => g.life <= 0);
    for (const g of dead) g.s.destroy();
    this.ghosts = this.ghosts.filter((g) => g.life > 0);
  }

  /** Afterimages laid along a straight dash, oldest (start) fading first. */
  streak(fromX, toX, y, n = 5, layer = this.ghostLayer) {
    const h = this.hero;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const s = new Sprite(h.white.texture);
      s.anchor.copyFrom(h.sprite.anchor);
      s.position.set(Math.round(lerp(fromX, toX, u)), Math.round(y));
      s.scale.copyFrom(h.sprite.scale);
      s.tint = i === n - 1 ? 0xa5efe6 : 0x2f8f8a;
      s.blendMode = 'add';
      layer.addChild(s);
      const life = 0.14 + 0.24 * u;
      this.ghosts.push({ s, life, max: life, peak: 0.22 + 0.2 * u });
    }
  }

  updateAmbient(dt, realDt) {
    // rain falls at scene speed: slow-motion slows it, a hit-stop freezes it in the air
    const g = this.rain;
    g.clear();
    const lit = [];
    for (const tier of [0, 1, 2]) {
      for (let i = 0; i < this.drops.length; i++) {
        const d = this.drops[i];
        if (d.tier !== tier) continue;
        d.y += d.v * dt; d.x -= d.v * 0.18 * dt;
        if (d.y > d.ground) {
          if (d.ground > 200) this.splashes.push({ x: d.x, y: d.ground, life: 0.12 });
          this.drops[i] = this.newDrop(i);
          continue;
        }
        // a drop falling through a lamp's glow catches its colour
        const lamp = this.ambient?.lights.find((l) => Math.abs(d.x - l.x) < l.r * 1.3 && Math.abs(d.y - l.y) < l.r * 1.6);
        if (lamp) { lit.push([d, lamp]); continue; }
        g.moveTo(Math.round(d.x), Math.round(d.y)).lineTo(Math.round(d.x + d.len * 0.18), Math.round(d.y - d.len));
      }
      g.stroke({ color: 0x9fc4d0, width: 1, alpha: [0.16, 0.3, 0.42][tier] });
    }
    for (const [d, lamp] of lit) {
      g.moveTo(Math.round(d.x), Math.round(d.y)).lineTo(Math.round(d.x + d.len * 0.18), Math.round(d.y - d.len));
      g.stroke({ color: lamp.color, width: 1, alpha: 0.75 });
    }
    for (const s of this.splashes) { s.life -= dt; g.rect(Math.round(s.x) - 1, Math.round(s.y), 1, 1).rect(Math.round(s.x) + 1, Math.round(s.y) - 1, 1, 1); }
    g.fill({ color: 0xbfe0ea, alpha: 0.5 });
    this.splashes = this.splashes.filter((s) => s.life > 0);

    // embers over the braziers
    const e = this.embers;
    e.clear();
    if (dt > 0 && Math.random() < 0.35) {
      const [bx, by] = this.braziers[Math.floor(Math.random() * this.braziers.length)];
      this.sparks.push({ x: bx + (Math.random() - 0.5) * 4, y: by, vx: (Math.random() - 0.5) * 6, vy: -10 - Math.random() * 12, life: 0.8 + Math.random() * 0.8 });
    }
    for (const s of this.sparks) {
      s.life -= dt; s.x += s.vx * dt + Math.sin(this.realT * 3 + s.y) * 0.05; s.y += s.vy * dt;
      e.rect(Math.round(s.x), Math.round(s.y), 1, 1);
    }
    e.fill({ color: 0xffb04a, alpha: 0.85 });
    this.sparks = this.sparks.filter((s) => s.life > 0);

    this.fogBack.tilePosition.x -= this.fogBack.speed * realDt;
    this.fogFront.tilePosition.x -= this.fogFront.speed * realDt;

    // distant lightning: rare sky flash, thunder later
    this.thunderIn = (this.thunderIn ?? 6 + Math.random() * 8) - realDt;
    if (this.thunderIn <= 0) {
      this.thunderIn = 9 + Math.random() * 12;
      this.bgFlashT = 0.35;
      this.sound?.play('thunder', { delay: 0.6 + Math.random() * 0.8 });
    }
    if (this.bgFlashT > 0) {
      this.bgFlashT -= realDt;
      const u = this.bgFlashT / 0.35;
      this.bgFlash.alpha = (u > 0.7 || (u > 0.3 && u < 0.45) ? 0.18 : 0.04) * (this.reducedMotion ? 0.4 : 1);
    } else this.bgFlash.alpha = 0;
    this.ambient?.update(this.realT, this.bgFlash.alpha);
  }

  updateCamera(realDt) {
    const cam = this.camera;
    if (cam.from && cam.to) {
      const u = ease.inOutCubic(clamp((this.sceneT - cam.t0) / Math.max(0.001, cam.dur)));
      cam.cur = { z: lerp(cam.from.z, cam.to.z, u), x: lerp(cam.from.x, cam.to.x, u), y: lerp(cam.from.y, cam.to.y, u) };
      if (u >= 1) { cam.from = null; }
    }
    if (this.move && cam.mode === 'action') {
      const tgt = this.cameraTarget('action', this.move.to);
      const u = clamp((this.actorT - this.move.t0) / this.move.dur);
      cam.cur = { z: lerp(cam.cur.z, tgt.z, u * 0.2), x: lerp(cam.cur.x, tgt.x, u * 0.2), y: lerp(cam.cur.y, tgt.y, u * 0.2) };
    }
    let { z, x, y } = cam.cur;
    if (this.zoomPunch && !this.reducedMotion) {
      const u = clamp((this.realT - this.zoomPunch.t0) / this.zoomPunch.dur);
      z *= 1 + (this.zoomPunch.k - 1) * (u < 0.15 ? u / 0.15 : 1 - ease.inOutCubic((u - 0.15) / 0.85));
      if (u >= 1) this.zoomPunch = null;
    }
    let sx = 0, sy = 0;
    for (const s of this.shakes) {
      const u = clamp((this.realT - s.t0) / s.dur);
      const a = s.amp * (1 - u) ** 2;
      const ph = (this.realT - s.t0) * 60;
      sx += a * (Math.sin(ph * 1.7 + s.seed) * 0.7 + (s.dir || 0) * 0.5 * Math.cos(ph * 0.9));
      sy += a * Math.sin(ph * 2.3 + s.seed * 2) * 0.6;
    }
    this.shakes = this.shakes.filter((s) => this.realT < s.t0 + s.dur);
    const hw = W / (2 * z), hh = H / (2 * z);
    x = clamp(x, hw, W - hw); y = clamp(y, hh, H - hh);
    this.world.scale.set(z);
    this.world.position.set(Math.round((W / 2 - x * z + sx) * 4) / 4, Math.round((H / 2 - y * z + sy) * 4) / 4);
  }

  updateScreen(realDt) {
    let a = 0, color = 0xffffff;
    for (const f of this.flashes) {
      const u = clamp((this.realT - f.t0) / f.dur);
      const v = f.alpha * (1 - u) ** 2;
      if (v > a) { a = v; color = f.color; }
    }
    this.flashes = this.flashes.filter((f) => this.realT < f.t0 + f.dur);
    this.flashRect.alpha = a;
    this.flashRect.tint = color;
    this.dim.alpha += (this.dimTarget - this.dim.alpha) * Math.min(1, realDt * 10);
    if (this.dimUntil && this.sceneT > this.dimUntil) { this.dimTarget = 0; this.dimUntil = 0; }
  }

  // ---- cues --------------------------------------------------------------------------------------------

  actor(name) { return name === 'archer' ? this.archer : this.hero; }

  zonePoint(zone, pose = this.hero.pose) {
    const s = this.heroSockets(pose)[zone];
    return this.hero.world(s.x, s.y, this.actorT);
  }

  wardPoint(zone, at = this.actorT, pose = this.hero.pose) {
    const mark = this.heroArt.contactMarks?.[pose];
    return this.hero.world(...(mark ?? this.heroArt.wards[zone].contact), at);
  }

  wardRear(zone) {
    return this.heroArt.wards[zone].rear ?? zone % 3 === 0;
  }

  archerPoint(which = 'chest') {
    const cur = this.archer.cur ?? { row: 'idle', i: 0 };
    const p = this.enemyArt.pointsAt(cur.row, cur.i)[which];
    const w = this.archer.world(p.x, p.y, this.actorT);
    return { ...w, feetY: this.archer.y };
  }

  /** Above the enemy's head (the overhead intent), from its first idle frame so the anchor does not bob. */
  enemyHead() {
    const p = this.enemyArt.pointsAt('idle', 0).head;
    return this.archer.world(p.x, p.y - 6, this.actorT);
  }

  enemySpan() {
    const bounds = this.enemyArt.idleBounds;
    if (!bounds) return null;
    const [left, top, right] = bounds;
    return [left, right].map((x) => this.archer.world(x, top, this.actorT));
  }

  /** Above the hero's head (labels), from the drawn frame's head socket. */
  heroHead() {
    const s = this.heroSockets()[1];
    return this.hero.world(s.x, s.y - s.ry - 8, this.actorT);
  }

  anchor(at, zone) {
    if (at === 'archer') return this.archerPoint('head');
    if (at === 'archerFeet') return { x: this.archer.x, y: this.archer.y - 18 * this.archer.k };
    if (at === 'center') return { x: (this.hero.x + this.archer.x) / 2, y: 120 };
    if (zone != null) return this.zonePoint(zone, this.hero.pose);
    return this.heroHead();
  }

  runCue(c, silent) {
    const t = c.t;
    const at = this.script ? t - frozenBefore(this.script, t) : t; // actor clock
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    // state cues run on skip too (silent): they decide where everyone ends up. Everything else is show.
    if (!STATE_CUES.has(c.type)) { if (!silent) this.runShow(c, t, at); return; }
    switch (c.type) {
      case 'pose':
        this.actor(c.actor).setPose(c.actor === 'archer' ? this.enemyPose(c.pose) : c.pose, at, { hold: c.hold });
        return;
      case 'enemyPhase':
        this.enemyPhase = c.value;
        return;
      case 'hp': case 'phase': case 'result':
        this.onCue(c);
        return;
      case 'camera':
        if (silent) { this.camera.mode = c.mode; this.camera.from = null; this.camera.cur = this.cameraTarget(c.mode); return; }
        this.setCamera(c.mode, c.dur, t);
        return;
      case 'dash': {
        const p = this.positions(c.to);
        const who = c.who ?? 'hero';
        if (silent || c.to === this.distance && who !== 'both') {
          if (!silent && c.to === this.distance) {
            // chase at close: both move but the gap holds
            this.hero.tweens.push({ t0: at, dur: c.dur + 0.2, dx: 18, shape: 'bounce' });
            this.archer.tweens.push({ t0: at, dur: c.dur + 0.2, dx: 26, dy: -10, shape: 'bounce' });
          }
          this.distance = c.to;
          if (silent) this.placeActors(c.to, true);
          return;
        }
        this.move = {
          t0: at, dur: c.dur, to: c.to,
          hero: who === 'hero' || who === 'both' ? [this.hero.x, p.hero] : null, heroHold: this.hero.hold.dx,
          archer: who === 'archer' || who === 'both' ? [this.archer.x, p.archer] : null, archerHold: this.archer.hold.dx,
          ay: [this.archer.y, p.ay], as: [this.archer.scale, p.as], hop: who === 'archer' ? 12 : 0,
        };
        if (who === 'hero') this.move.archer = null;
        this.distance = c.to;
        return;
      }
      case 'teleport': {
        // a flash step: the hero lands past the archer (or back home); a streak of afterimages shows the way
        const h = this.hero;
        const fromX = h.x + h.offset(at).dx;
        const home = c.to === 'home';
        const toX = home ? POS[c.distance ?? this.distance].hero : this.archer.x + 84 * this.archer.k;
        if (home) { h.x = toX; h.hold.dx = 0; } else h.hold.dx = toX - h.x;
        if (silent) return;
        // the way home runs behind the archer, so the streak never washes over them
        this.streak(fromX, toX, h.y, 5, home ? this.ghostBack : this.ghostLayer);
        // the camera leans after the hero past the archer, and back once they return
        this.camBias = home ? 0 : 0.25 * (toX - POS[this.distance].hero);
        if (this.camera.mode === 'action') this.setCamera('action', 0.22, t);
        return;
      }
      default:
    }
  }

  /** Presentation-only cues (sound, shake, flashes, effects, labels): skipped by skip(). */
  runShow(c, t, at) {
    switch (c.type) {
      case 'sfx':
        this.sound?.play(c.id);
        return;
      case 'shake':
        this.shakes.push({ t0: this.realT, amp: c.amp, dur: c.dur / Math.max(1, this.speed * 0.8), dir: c.dir, seed: this.seed % 100 });
        return;
      case 'zoom':
        this.zoomPunch = { t0: this.realT, k: c.k, dur: c.dur };
        return;
      case 'flash':
        this.flashes.push({ t0: this.realT, color: c.color, alpha: this.reducedMotion ? c.alpha * 0.4 : c.alpha, dur: c.dur });
        return;
      case 'dim':
        this.dimTarget = c.alpha; this.dimUntil = t + c.dur;
        return;
      case 'whiteout':
        this.actor(c.actor).flash = { t0: at, dur: c.dur, color: c.color, alpha: c.alpha ?? 1 };
        return;
      case 'knock':
        this.actor(c.actor).tweens.push({ t0: at, dur: c.dur, dx: c.dx, dy: c.dy ?? 0, shape: 'bounce' });
        return;
      case 'lean': {
        const m = this.reducedMotion ? 0.5 : 1;
        this.actor(c.actor).tweens.push({ t0: at, dur: c.dur, rot: c.rot * m, dip: (c.dip ?? 0) * m, shape: 'lean' });
        return;
      }
      case 'wardWeight': {
        const motion = this.reducedMotion ? 0.45 : 1;
        const [step, twist, knee] = exchangeStyle(this.heroArt.id).brace;
        this.hero.tweens.push({ t0: at, dur: c.dur, dx: c.dx * step * motion,
          rot: c.rot * twist * motion, dip: c.dip * knee * motion, shape: 'lean' });
        return;
      }
      case 'lunge': {
        const [reach, tip, bend] = c.tight && !c.drawn ? exchangeStyle(this.heroArt.id).motion : [1, 0, 0];
        const motion = c.tight && this.reducedMotion ? 0.68 : 1;
        this.actor(c.actor).tweens.push({ t0: at, dur: c.dur + (c.tight ? 0 : 0.3),
          dx: c.dx * reach * motion, rot: tip * motion, dip: bend * motion, shape: 'lunge' });
        return;
      }
      case 'squash':
        this.actor(c.actor).squash = { t0: at, k: c.k, dur: c.dur };
        return;
      case 'afterimage':
        this.ghostUntil = t + 0.42;
        return;
      case 'impactFrame':
        if (c.dur > 0) this.impactFx.spawn(MODULES.impactFrame, { x: 160, y: 90, palette: ['#000000', '#ffffff'], lines: 72, seed: this.seed % 997 }, { speed: 0.3 / c.dur });
        return;
      case 'approvedNine':
        // Visual-only authored scene; not a state cue. Skip discards it and
        // the owning Battle component clears the overlay on completion.
        this.onCue(c);
        return;
      case 'finisherCutIn':
        this.onCue(c);
        return;
      case 'arrow':
        this.launchArrow(c, at);
        return;
      case 'ordnance':
        this.ordnance?.launch(c, at);
        return;
      case 'ground':
        this.ordnance?.mark(c, at);
        return;
      case 'groundBurst':
        this.ordnance?.burst(c, at);
        return;
      case 'aimGuide':
      case 'fixture':
        this.ordnance?.prepare(c, at);
        return;
      case 'contact':
        this.ordnance?.contact(c, at);
        this.onCue(c);
        return;
      case 'wardSweep': {
        if (this.reducedMotion) return;
        const trace = (zone) => {
          const shield = c.beat && this.heroArt.data.shieldFaces?.[zone];
          if (shield) {
            // Follow Sera's shield face. Her dagger tips do not describe this block.
            const [x, y] = shield;
            const lean = (zone % 3 - 1) * 5;
            return { grip: this.hero.world(x - lean, y + 12, at), tip: this.hero.world(x + 8 + lean, y - 14, at) };
          }
          const { grip, tip } = this.hero.art.wards[zone];
          return { grip: this.hero.world(...grip, at), tip: this.hero.world(...tip, at) };
        };
        const layer = c.beat && this.wardRear(c.to) ? this.fxBack : this.fx;
        layer.spawn(wardRibbon, { from: trace(c.from), to: trace(c.to), dur: c.dur, palette: this.hero.art.data.wardPalette,
          beat: c.beat, twin: !!c.beat && this.heroArt.id === 'ines' });
        return;
      }
      case 'wardClash': {
        if (this.reducedMotion) return;
        const p = this.wardPoint(c.zone, at);
        this.fx.spawn(wardClash, { ...p, intensity: c.intensity, precise: c.precise, parry: c.parry, linked: c.linked, rhythm: c.rhythm });
        return;
      }
      case 'draftContact': {
        if (this.reducedMotion) return;
        const p = this.wardPoint(c.zone, at, c.pose);
        this.fx.spawn(draftContact, { ...p, fighter: this.heroArt.id });
        return;
      }
      case 'exchangeCut': {
        if (this.reducedMotion) return;
        const p = this.archerPoint('chest');
        this.fx.spawn(exchangeEdge, { x: p.x, y: p.y, style: exchangeStyle(this.heroArt.id),
          intensity: c.intensity, heavy: c.heavy, last: c.last, rising: c.zone >= 6 });
        return;
      }
      case 'fx':
        this.spawnFx(c, at);
        return;
      case 'number': {
        const p = c.actor === 'archer' ? this.archerPoint('head') : this.zonePoint(c.zone ?? 1, this.hero.pose);
        spawnNumber(this.fx, { x: p.x, y: p.y - 4 }, c.value, c.tone, this.seed % 997);
        return;
      }
      case 'label': {
        const p = this.anchor(c.at, c.zone);
        this.onCue({ ...c, client: this.toClient(p) });
        return;
      }
      case 'haptic':
        if (!this.reducedMotion) navigator.vibrate?.(c.ms);
        return;
      default:
    }
  }

  spawnFx(c, at) {
    const seed = this.seed % 9973;
    const authored = MASTERY_FX_CUES.get(c.fx);
    if (authored) {
      const point = this.heroArt.doctrineContacts?.[c.pose];
      if (point) this.fx.spawn(authored, this.hero.world(...point, at));
      return;
    }
    if (c.at === 'technique') {
      const point = this.heroArt.doctrineContacts?.[c.pose ?? this.hero.pose];
      if (!point) return;
      const p = this.hero.world(...point, at);
      if (c.fx === 'doctrineEdge') this.fx.spawn(doctrineEdge, { x: p.x, y: p.y, kind: c.kind });
      else if (c.fx === 'forgeContact') this.fx.spawn(forgeContact, { x: p.x, y: p.y, mode: c.mode });
      else spawnRecipe(this.fx, c.fx, p, { seed, direction: c.direction, anchored: c.anchored });
      return;
    }
    if (c.fx === 'redCharge') {
      const bow = this.archerPoint('bow');
      this.fx.spawn(MODULES.chargeUp, { x: bow.x + 6, y: bow.y + 38, palette: PAL.redCrit, sparks: ['#ffffff', '#ffd2a0', '#ff7a4a', '#d0402e'], charge: 1.2, seed, light: 1 }, { speed: 2.7 / Math.max(0.3, c.dur) / 2, until: c.dur + 0.15 });
      return;
    }
    let p;
    if (c.at === 'shield') {
      const point = this.heroArt.data.shieldFaces?.[c.zone];
      p = point ? this.hero.world(...point, at) : this.wardPoint(c.zone, at);
    } else if (c.at === 'dagger') {
      const tip = this.heroArt.bladeTips?.[this.hero.pose]?.[c.hand];
      p = tip ? this.hero.world(...tip, at) : this.archerPoint('chest');
    } else if (c.at === 'blade') p = this.wardPoint(c.zone, at);
    else if (c.zone != null) p = this.zonePoint(c.zone, this.hero.pose);
    else if (c.at === 'archer') p = this.archerPoint('chest');
    else if (c.at === 'heroFeet') p = { x: this.hero.x, y: this.hero.y };
    else if (c.at === 'archerFeet') p = { x: this.archer.x, y: this.archer.y };
    else p = this.zonePoint(4);
    const ground = c.fx === 'dashDust' || c.fx === 'landDust' || c.fx === 'guardSkid' || c.fx === 'shieldFooting' || c.fx === 'shadowSkid' || c.fx === 'shadowOpening';
    spawnRecipe(ground ? this.fxBack : this.fx, c.fx, p, { seed, scale: this.archer.scale, heavy: !!c.heavy, direction: c.direction,
      anchored: c.at === 'dagger' });
  }

  launchArrow(c, at) {
    const back = !!c.back;
    const impact = c.kind === 'hit' ? this.heroArt.socketsStart(contactPose('hit', c.zone))[c.zone] : null;
    const aim = impact ? () => this.hero.world(impact.x, impact.y, this.actorT) : () => this.wardPoint(c.zone);
    const from = back ? this.wardPoint(c.zone, at) : this.archerPoint('release');
    const end = back ? () => this.archerPoint('chest') : aim;
    const profile = back ? 'rush' : c.profile;
    const pal = back ? (c.heavy ? PAL.arrowGold : PAL.arrowTeal) : c.red ? PAL.arrowRed : PAL.arrowFletch;
    const path = (u) => {
      const to = end();
      const x = lerp(from.x, to.x, u);
      let y = lerp(from.y, to.y, u);
      if (profile === 'drop') y -= Math.sin(u * Math.PI) * 34;
      else if (profile === 'sweep') y -= Math.sin(u * Math.PI) * 14;
      else y -= Math.sin(u * Math.PI) * 4;
      return { x, y };
    };
    const dur = c.dur;
    const layer = c.kind !== 'hit' && this.wardRear(c.zone) ? this.fxBack : this.fx;
    layer.spawn(flightArrow, { x: from.x, y: from.y, colors: pal, showWake: !this.reducedMotion }, {
      until: dur,
      follow: (o, age) => {
        const u = clamp(age / dur);
        const a = path(u), b = path(Math.min(1, u + 0.02));
        o.x = a.x; o.y = a.y;
        o.angle = Math.atan2(b.y - a.y, b.x - a.x);
      },
    });
  }

  armContextLoss() {
    clearTimeout(this.contextLossTimer);
    this.contextLossTimer = setTimeout(() => {
      if (this.destroyed) return;
      if (typeof document !== 'undefined' && document.hidden) { this.armContextLoss(); return; }
      this.contextLossTimer = null;
      this.onCue({ type: 'contextLost' });
    }, CONTEXT_RESTORE_GRACE_MS);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.contextLossTimer);
    this.resolvePlay?.();
    if (this.app) {
      this.fx?.destroy(); this.fxBack?.destroy(); this.screenFx?.destroy(); this.impactFx?.destroy();
      this.app.destroy(true, { children: true, texture: false });
      this.app = null;
    }
    this.ambient?.destroy();
    for (const texture of this.whiteAtlases ?? []) texture.destroy(true);
    this.unloadEnemyTexture();
  }
}
