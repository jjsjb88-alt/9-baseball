import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RESERVES } from '../engine/focus.js';
import { axisFor, depthLines } from './depth-forecast.js';
import { depthRoles } from '../engine/depth-cards.js';
import { capstoneText } from '../engine/capstones.js';
import { planUses, useLine } from './use-feedback.js';
import {
  ARCHER, CARD_DEFS, DISTANCES, DISTANCE_LABEL, PROVISIONAL, ZONES,
  analysePlan, commitTurn, createBattle, emptyPlan, evadeOption, fighterFor, finisherOption, landedDamage, moveOption, cardDefOf, seedFrom,
} from '../engine/index.js';
import { conceptModCost, conceptStatus } from '../engine/concept-play.js';
import { DRAFT_DISCOUNT_NAMES } from '../engine/draft-combos.js';
import { nextDrawPreview } from '../engine/battle.js';
import { rageCountdown } from '../engine/encounter.js';
import { nextCoverCost, strikeCost } from '../engine/plan.js';
import { capstoneRule } from '../campaign/tech-trees.js';
import { FOLLOWUP_ADVANCE, FOLLOWUP_OPENINGS, followupOption } from '../engine/followups.js';
import DoctrineCel from './DoctrineCel.jsx';
import { NineDefenseReplay } from './ApprovedNineCinematic.jsx';
import { readCombatSettings, rememberCombatSetting } from './combat-settings.js';
import { hasEarnedFullNine } from '../stage/approved-nine-cinematic.js';
import { compileTurn } from '../stage/timeline.js';
import { createSound } from '../audio.js';

import { STRATEGIES } from '../engine/bots.js';
import { recommendZone, shotZone } from '../engine/suggest.js';
import { cardIllustration, fighterPortrait } from '../art/premiere.js';
import { DeckReader } from './DeckReader.jsx';
import { CardShape } from './Premiere.jsx';
import { Glyph, RoleTags } from './Glyph.jsx';
import { ROLE_GLYPH } from './glyphs.js';
import { OverheadIntent } from './OverheadIntent.jsx';
import { DamageTotal, VolleyStrip, volleySlots } from './VolleyStrip.jsx';
import { LoadRecovery } from './LoadRecovery.jsx';
import { prologueTitle } from '../campaign/gate-fighter-stories.js';
import { createGatePractice, reviewGatePractice } from '../campaign/gate-prologue.js';
import { GateGuide, GatePracticeResult } from './GateGuide.jsx';
import { placeGuide } from './guide-place.js';
import { WinningExchange } from './WinningExchange.jsx';
import { editTurn, newTurnHistory } from './plan-history.js';
import { dragAnchor, pieceAt, placeAt } from './piece-drag.js';
import { describeDefeat, worstContact } from './defeat-recap.js';
import { trySignature } from '../campaign/first-exchange.js';
import { carryPreview, echoText, placementChange } from './placement.js';
import './placement.css';
import { baseCounter, liveShots, planVerdict, zoneForecast } from './zone-forecast.js';
import { FinisherCutIn, useFinisherArt } from './FinisherCutIn.jsx';
import './battle-desk.css';
import './bell-fight.css';

const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const CONTACT_LABEL = { guard: '가드', parry: '패링', hit: '피격', evade: '회피' };
const START = ['far', 'mid', 'close'].includes(params.get('start')) ? params.get('start') : 'far'; // QA hook

const BATTLE_ICONS = {
  menu: 'M3 5h18M3 12h18M3 19h18',
  undo: 'M9 4 3 10l6 6M4 10h10a6 6 0 0 1 6 6v3',
  deck: 'M8 3h12v14H8zM4 7v14h12',
  save: 'M12 3v13m-6-6 6 6 6-6M4 16v5h16v-5',
};

function BattleIcon({ name }) {
  return <svg className="battle-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter">
    <path d={BATTLE_ICONS[name]} />
  </svg>;
}

function initialSeed() {
  const s = params.get('seed');
  return s ? (/^\d+$/.test(s) ? Number(s) >>> 0 : seedFrom(s)) : (Date.now() ^ (Math.random() * 1e9)) >>> 0;
}

/** Where a card sits, in words: the zone for one-zone cards, the row for a row, the centre for a cross. */
const spotName = (shape, zone) => (shape === 'row' ? `${['위', '가운데', '아래'][Math.floor(zone / 3)]} 줄` : shape === 'cross' ? `${ZONES[zone].name} 중심` : ZONES[zone].name);

/**
 * Under the dragged card's name: the plan's verdict as the overhead intent says it, and why the card does not block a
 * shot it covers (reduced piercing damage or a floor attack that calls for an evade).
 */
function DragVerdict({ battle, analysis, change }) {
  if (change) return <em className={analysis.valid && change.priority < 4 ? 'is-safe' : ''}>{change.text}</em>;
  const verdict = planVerdict(battle, analysis);
  return <em className={verdict.hurt ? '' : 'is-safe'}>{verdict.text}</em>;
}

export default function App(props) {
  const [failure, setFailure] = useState(null);
  if (failure) return <LoadRecovery title={failure} resume={props.resume} onBack={props.onExit}
    backLabel={props.practice ? '지도 바로 가기' : props.exitLabel} />;
  return <Battle {...props} onStageFailure={setFailure} />;
}

function Battle({ encounterAssets, onRoute, onExit, onVictory, onDefeat, onStageFailure, nextStop, expeditionDeck, runMods, retry = true, fighter = 'hero', playerHp, seedInput, auto = false, practice, prepareBattle, resultRouteLabel, chainHints, startDistance = START, exitLabel = '지도', initialMuted = false, onMute }) {
  const hostRef = useRef(null);
  const stageRef = useRef(null);
  const soundRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [seed, setSeed] = useState(() => seedInput ?? initialSeed());
  const makeBattle = (value) => {
    if (practice) return createGatePractice(practice.index, fighter, practice.checkpoint);
    const initial = createBattle(value, { startDistance, encounter: encounterAssets?.encounter, fighter, playerHp, expeditionDeck, run: runMods });
    return prepareBattle ? prepareBattle(initial) : initial;
  };
  const [battle, setBattle] = useState(() => makeBattle(seed));
  const [history, dispatch] = useReducer(editTurn, null, newTurnHistory);
  const plan = history.preview ?? history.current;
  const [inspectSource, setInspected] = useState(null);
  const tactics = useRef(null);
  const largestHit = useRef(null);
  const lastExchange = useRef(null);
  const [replay, setReplay] = useState(null);
  const [selected, setSelected] = useState(null); // source being placed by tap
  const [drag, setDrag] = useState(null); // { source, x, y, zone }
  const [playing, setPlaying] = useState(false);
  const [shownHp, setShownHp] = useState(null);
  const [fatigue, setFatigue] = useState(null);
  const [labels, setLabels] = useState([]);
  const [contact, setContact] = useState(null);
  const [received, setReceived] = useState([]);
  const [hoveredShot, setHoveredShot] = useState(null);
  const [earnedZones, setEarnedZones] = useState(null);
  const [cutInPhase, setCutInPhase] = useState(null);
  const [result, setResult] = useState(null);
  const [practiceReport, setPracticeReport] = useState(null);
  const [speed, setSpeed] = useState(() => auto ? 1 : readCombatSettings().speed);
  const [muted, setMuted] = useState(initialMuted);
  const [markers, setMarkers] = useState([]);
  const [head, setHead] = useState(null); // the enemy's head on the 1440x810 board (where its intent floats)
  const [guideAt, setGuideAt] = useState(null); // the gate lesson card, kept clear of both heads and the intent bubble
  const frameRef = useRef(null);
  const [tutorial, setTutorial] = useState(true);
  const labelId = useRef(0);
  const rootRef = useRef(null);
  const detachDrag = useRef(null);
  useEffect(() => () => detachDrag.current?.(), []);
  // Keep a fast or skipped reshuffle legible into the next hand, unless the
  // player has already started a new action.
  useEffect(() => {
    if (!fatigue) return undefined;
    const timer = setTimeout(() => setFatigue(null), 1600);
    return () => clearTimeout(timer);
  }, [fatigue]);

  // The HUD is laid out on a 1440x810 board scaled to fit, the same fit the stage uses for its 480x270 world.
  useEffect(() => {
    const fit = () => {
      const el = rootRef.current;
      if (!el) return;
      const s = Math.min(el.clientWidth / 1440, el.clientHeight / 810);
      el.style.setProperty('--s', String(s));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const analysis = useMemo(() => analysePlan(battle, plan), [battle, plan]);
  const reserve = !practice && battle.pilot?.charge != null && RESERVES[battle.player.fighter];
  const axis = !practice && axisFor(battle);
  const reducedMotion = useMemo(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const finisherArt = useFinisherArt(battle.player.fighter, !reducedMotion && !auto);

  // ---- stage lifecycle -----------------------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    const borrowed = practice?.stage;
    const sound = practice?.sound ?? createSound({ bgm: !auto });
    sound.setScene?.({ fighter: fighterFor(fighter).id, arena: encounterAssets?.backdropKey, enemy: battle.enemy.id });
    soundRef.current = sound;
    let stage = null;
    const previousCue = borrowed?.onCue;
    (async () => {
      try {
        if (borrowed) {
          stage = borrowed;
          stage.sound = sound;
          stage.onCue = (c) => alive && onCueRef.current(c);
          stageRef.current = stage;
          stage.showState(battle);
          setReady(true);
          return;
        }
        const [{ MeleeStage }, { FIGHTER_ART }] = await Promise.all([
          import('../stage/stage.js'), import('../art/fighters.js'),
        ]);
        if (!alive) return;
        stage = new MeleeStage(hostRef.current, {
          openStage: !practice,
          sound: auto ? null : sound, heroArt: FIGHTER_ART[fighterFor(fighter).id], reducedMotion, debugSockets: params.get('sockets') === '1', encounterAssets,
          hitFeel: params.get('feel') !== '0', // hit-feel trial; QA hook: ?feel=0 plays the old shake and no bloom
          cameraSnap: params.get('snap') !== '0', // camera snap trial; QA hook: ?snap=0 keeps the old zoom punch only
          valueMass: params.get('mass') !== '0', // QA hook: ?mass=0 shows the arena without the value-mass trial
          depthLayers: params.get('depth') !== '0', // QA hook: ?depth=0 shows the arena without the depth layers (option C)
          onCue: (c) => alive && onCueRef.current(c),
        });
        await stage.init();
        if (!alive) { stage.destroy(); return; }
        stageRef.current = stage;
        stage.showState(battle);
        setReady(true);
      } catch (err) {
        console.error(err);
        if (alive) onStageFailure('전투 화면을 불러오지 못했습니다');
      }
    })();
    return () => {
      alive = false;
      if (borrowed) { borrowed.onCue = previousCue; borrowed.setPlan(null); borrowed.setMarksHidden(true); }
      else stage?.destroy();
      stageRef.current = null;
      if (!practice?.sound) sound.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onCueRef = useRef(() => {});
  onCueRef.current = (c) => {
    if (c.type === 'hp') {
      setShownHp({ player: c.player, enemy: c.enemy });
      if (c.fatigue) {
        setContact(null);
        setFatigue({ damage: c.fatigue, playerHp: c.player });
      }
    }
    else if (c.type === 'cutReceiptEnd') setLabels(l => l.filter(x => !x.cut));
    else if (c.type === 'label') {
      if (!practice && /^(정밀 패링!|패링!|막기|강공격 막기!|장판 회피)$/.test(c.text)) return;
      const id = ++labelId.current;
      // A mastery takes over the same headroom as the previous shot's receipt.
      if (c.at === 'mastery') setContact(null);
      setLabels((l) => [...(c.at === 'mastery' ? [] : l.filter(x => x.at !== c.at).slice(-2)), { id, at: c.at, text: c.text, tone: c.tone, cut: c.cut, x: c.client.x, y: c.client.y }]);
      // A cut clears the space over the blade. Its receipt follows playback
      // time even if a slow device holds a drawing for several refreshes.
      if (!c.cut) setTimeout(() => setLabels((l) => l.filter((x) => x.id !== id)), 900);
    } else if (c.type === 'contact') {
      setContact(c);
      setReceived(previous => {
        const next = previous.slice();
        next[c.shot] = c;
        return next;
      });
    } else if (c.type === 'finisherCutIn') {
      if (c.phase === 'focus') setLabels([]);
      setCutInPhase(c.phase);
    } else if (c.type === 'contextLost') onStageFailure('전투 그래픽 연결이 끊겼습니다');
  };

  const carry = useMemo(() => carryPreview(battle, plan, analysis), [battle, plan, analysis]);
  useEffect(() => {
    if (!drag) soundRef.current?.setLinks?.(playing || replay || !analysis.valid ? 0 : analysis.connect);
  }, [drag, playing, replay, analysis.valid, analysis.connect]);
  const change = drag?.pinned && placementChange(battle, drag.before, analysis, drag.source);
  const aim = drag ? change?.zone : hoveredShot?.zone;
  const displayPlan = useMemo(() => ({ ...analysis, benefits: carry.zones, changedZone: aim,
    aimOrder: drag ? undefined : hoveredShot?.index, stance: drag || practice ? undefined : (plan.covers.at(-1)?.zone ?? null) }),
    [analysis, carry, aim, drag, hoveredShot, plan, practice]);

  // keep the overlay in sync with the plan; the card in hand or under the finger is outlined on the body as one piece
  useEffect(() => {
    const st = stageRef.current;
    if (!st || replay) return;
    const src = drag?.source ?? selected;
    const kind = battle.cards[src]?.kind;
    const cover = src ? plan.covers.find((c) => c.source === src) : null;
    st.setPlan(displayPlan, kind && cover ? { zone: cover.zone, shape: CARD_DEFS[kind].shape, extra: cardDefOf(battle, src)?.extraZone } : null);
    st.setMarksHidden(Boolean(practiceReport));
  }, [displayPlan, plan, drag, selected, battle, ready, practiceReport, replay]);

  // the placed cards' keyboard remove buttons follow the body on screen (the stage draws the marks); the intent follows the enemy's head
  useEffect(() => {
    if (!ready || playing) { setMarkers([]); return undefined; }
    let raf = 0;
    const loop = () => {
      const st = stageRef.current;
      if (st?.app) {
        const zones = st.heroZones();
        setMarkers((prev) => {
          const next = analysis.covers.map((c) => ({ zone: c.zone, kind: c.kind, source: c.source, ...st.toClient(zones[c.zone]) }));
          const same = prev.length === next.length && prev.every((p, i) => Math.abs(p.x - next[i].x) < 0.5 && Math.abs(p.y - next[i].y) < 0.5 && p.source === next[i].source);
          return same ? prev : next;
        });
        const frame = frameRef.current;
        if (frame) {
          const r = frame.getBoundingClientRect();
          const k = r.width / 1440;
          const note = frame.querySelector('.volley-note')?.getBoundingClientRect();
          const c = st.toClient(st.enemyHead());
          const span = st.enemySpan?.();
          // Reserve the whole pose, even untouched cells and the outer number tags.
          // Project once at the furthest socket instead of reading the canvas nine times.
          const edge = !practice && zones.length && st.toClient({ x: Math.max(...zones.map(z => z.x + z.rx)), y: 0 });
          const meter = edge && frame.querySelector('.melee-hp.s-enemy')?.getBoundingClientRect();
          const lane = meter && k ? {
            hero: Math.ceil((edge.x - r.left + 16) / k),
            end: Math.floor((window.innerWidth - r.left - 10) / k),
            top: Math.ceil((meter.bottom - r.top + 7) / k),
            strip: note && Math.ceil((note.right - r.left + 6) / k),
            scale: k,
          } : null;
          const next = { x: (c.x - r.left) / k, y: (c.y - r.top) / k,
            lane,
            outside: note && note.top < r.top,
            clearTop: k && note ? Math.ceil((note.bottom - r.top + 4) / k) + 5 : null,
            left: span && (st.toClient(span[0]).x - r.left) / k,
            right: span && (st.toClient(span[1]).x - r.left) / k };
          setHead((prev) => (prev && prev.outside === next.outside && prev.clearTop === next.clearTop && Math.abs(prev.x - next.x) < 0.5 && Math.abs(prev.y - next.y) < 0.5
            && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.right - next.right) < 0.5
            && prev.lane?.hero === lane?.hero && prev.lane?.end === lane?.end && prev.lane?.top === lane?.top
            && prev.lane?.strip === lane?.strip && prev.lane?.scale === lane?.scale ? prev : next));
        }
        const root = practice && rootRef.current;
        if (root) {
          const r = root.getBoundingClientRect();
          const bubble = root.querySelector('.melee-overhead')?.getBoundingClientRect();
          const next = r.width > r.height ? placeGuide({
            width: r.width,
            hero: st.toClient(st.heroHead()).x - r.left,
            heroReach: Math.max(...zones.slice(0, 6).map((z) => st.toClient({ x: z.x + z.rx, y: z.y }).x)) - r.left,
            enemy: st.toClient(st.enemyHead()).x - r.left,
            bubble: bubble && { left: bubble.left - r.left, right: bubble.right - r.left },
          }) : null;
          setGuideAt((prev) => (prev === next || (prev && next && Math.abs(prev.left - next.left) < 6 && Math.abs(prev.width - next.width) < 6) ? prev : next));
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready, playing, analysis, practice]);

  // ---- plan edits ----------------------------------------------------------------------------------
  const setPlan = useCallback(change => {
    if (!detachDrag.current) dispatch({ type: 'edit', change });
  }, []);
  const kindOf = (src) => battle.cards[src]?.kind;
  const placeCover = useCallback((source, zone) => {
    setPlan(p => {
      const covers = placeAt(p.covers, source, zone);
      return covers === p.covers ? p : { ...p, covers };
    });
    soundRef.current?.play('place');
    setSelected(null);
    setInspected(null);
  }, [setPlan]);
  const removeCover = (source) => { if (detachDrag.current) return; setPlan((p) => ({ ...p, covers: p.covers.filter((c) => c.source !== source) })); soundRef.current?.play('ui'); };
  const toggleMod = (uid) => { setPlan((p) => ({ ...p, mods: p.mods.includes(uid) ? p.mods.filter((m) => m !== uid) : [...p.mods, uid] })); soundRef.current?.play('ui'); };
  const toggleMove = () => { setPlan((p) => ({ ...p, move: !p.move, finisher: false, evade: false, followup: null, mastery: false })); soundRef.current?.play('ui'); };
  const toggleFinisher = () => { setPlan((p) => ({ ...p, finisher: !p.finisher, move: false, evade: false, followup: null, mastery: false })); soundRef.current?.play('ui'); };
  const toggleEvade = () => { setPlan((p) => ({ ...p, evade: !p.evade, move: false, finisher: false, followup: null, mastery: false })); soundRef.current?.play('ui'); };
  const toggleFollowup = (uid) => {
    if (!planEditable()) return;
    setPlan((p) => ({ ...p, followup: p.followup === uid ? null : uid, mastery: false, move: false, finisher: false, evade: false }));
    soundRef.current?.play('ui');
  };
  // A tap places the card where it helps most this turn and keeps it held: tapping the body moves it there,
  // tapping the placed card takes it back. Dragging onto the body still places it exactly. The gate tutorial uses the
  // same input, so what it teaches is what every fight asks for.
  const tapCard = (source) => {
    if (detachDrag.current || playing || practiceReport || battle.phase !== 'plan') return;
    if (plan.covers.some((c) => c.source === source)) {
      setPlan((p) => ({ ...p, covers: p.covers.filter((c) => c.source !== source) }));
      setSelected(null);
      soundRef.current?.play('ui');
      return;
    }
    const zone = recommendZone(battle, plan, source);
    if (zone == null) {
      // It helps nowhere this turn: hold it so the player can place it or tap again to let go.
      setSelected((current) => (current === source ? null : source));
      soundRef.current?.play('ui');
      return;
    }
    setPlan((p) => ({ ...p, covers: placeAt(p.covers, source, zone) }));
    setSelected(source);
    soundRef.current?.play('place');
  };
  // Some touch clicks have detail 0 even after a full pointer sequence.
  // Pointer-up already placed the card. Only non-pointer activation is left.
  const keyboardCover = (source, event) => {
    if (event.detail === 0 && !event.nativeEvent.pointerType) tapCard(source);
  };
  const revise = (type) => {
    if (!planEditable()) return;
    const next = type === 'undo' ? history.past.at(-1) : type === 'redo' ? history.future.at(-1) : emptyPlan();
    if (!next) return;
    // Restoring a plan never counts as playing the cards again.
    usedPlan.current = next;
    setUses([]);
    setSelected(null);
    setInspected(null);
    setHoveredShot(null);
    tactics.current?.close();
    if (type === 'clear') setPlan(next);
    else dispatch({ type });
    soundRef.current?.play('ui');
  };

  // A card follows the finger and the body marks show what each spot blocks while the finger is still down. From the hand the card's centre sits under the finger;
  // on the body it is picked up by any of its cells and slides with that cell kept under the finger.
  //   before  the card's cover when the gesture began (null if it was not on the body); the covers as they were then
  //           come back whole if the gesture is cancelled or ends off the body, so the CONNECT order cannot change
  //   anchor, grab  (body) the centre and the pressed cell at the start;  jumped: a held card was pressed elsewhere
  //   held    (body) the card was held in hand before the press
  const follow = (source, e, { fromHand = false, before = null, anchor = null, grab = null, jumped = false, held = false }) => {
    const id = e.pointerId;
    const st = stageRef.current;
    const start = { x: e.clientX, y: e.clientY };
    const restore = () => dispatch({ type: 'cancel' });
    let moved = false;
    let at = fromHand ? before?.zone ?? null : jumped ? null : anchor; // the zone the card's centre is on now
    let over = fromHand ? null : grab; // the zone under the finger
    const put = (zone) => {
      if (zone === at) return;
      at = zone;
      dispatch({ type: 'preview', change: p => ({ ...p, covers: placeAt(p.covers, source, zone) }) });
      if (zone != null) soundRef.current?.play('ui');
    };
    // the card's name and spot float at the finger while it is carried, and over the hero's head once it is on the
    // body, so the label never hides the marks the finger is trying to read
    const show = (x, y) => {
      const head = at != null && st ? st.toClient(st.heroHead()) : null;
      if (!head) { setDrag({ source, before: analysis, x, y, zone: at }); return; }
      // kept inside the screen's sides; a pinned label that has not moved is not set again on every pointermove
      const hx = Math.min(window.innerWidth - 116, Math.max(116, head.x));
      setDrag((d) => (d?.pinned && d.source === source && d.zone === at && d.x === hx && d.y === head.y ? d : { source, before: analysis, x: hx, y: head.y, zone: at, pinned: true }));
    };
    if (jumped) put(anchor); // a held card goes where the body was pressed
    if (!fromHand) show(start.x, start.y);
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 8) {
        moved = true;
        if (fromHand) setSelected(null); // dragging another card disarms the tapped one
      }
      if (!moved) return;
      over = st?.zoneAt(ev.clientX, ev.clientY) ?? null;
      if (fromHand && over == null) { if (at !== (before?.zone ?? null)) { at = before?.zone ?? null; restore(); } } // off the body it goes back where it was
      else if (fromHand) put(over);
      else if (over != null) put(dragAnchor(anchor, grab, over)); // off the body it stays on the last spot
      show(ev.clientX, ev.clientY);
    };
    const detach = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      detachDrag.current = null;
    };
    const up = (ev) => {
      if (ev.pointerId !== id) return;
      detach();
      setDrag(null);
      if (ev.type === 'pointercancel') { restore(); return; }
      if (fromHand && !moved) { tapCard(source); return; }
      if (fromHand && over == null) { restore(); return; } // let go off the body: nothing changed
      dispatch({ type: 'finish' });
      if (!fromHand && !moved && !jumped && !held) { // a tap on a placed card picks it up; the next press moves it
        setSelected(source);
        soundRef.current?.play('ui');
        return;
      }
      setSelected(null);
      setInspected(null);
      soundRef.current?.play('place');
    };
    detachDrag.current = detach;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const planEditable = () => ready && !playing && !practiceReport && !detachDrag.current && battle.phase === 'plan' && !stageRef.current?.script;

  // drag from a card onto the body
  const startDrag = (source, e) => {
    if (!planEditable()) return;
    soundRef.current?.unlock();
    e.preventDefault();
    follow(source, e, { fromHand: true, before: plan.covers.find((c) => c.source === source) ?? null });
  };

  // press on the body: a held card goes there (and slides from there); with nothing held, a placed card is picked up
  // by any cell of its shape and slides with the finger
  const onBodyDown = (e) => {
    if (!planEditable() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const zone = stageRef.current?.zoneAt(e.clientX, e.clientY);
    if (zone == null) return;
    const shapeOf = (src) => CARD_DEFS[kindOf(src)].shape;
    if (selected) {
      const before = plan.covers.find((c) => c.source === selected) ?? null;
      const onIt = before != null && pieceAt([before], shapeOf, zone) != null;
      e.preventDefault();
      follow(selected, e, { before, anchor: onIt ? before.zone : zone, grab: zone, jumped: !onIt, held: true });
      return;
    }
    const piece = pieceAt(plan.covers, shapeOf, zone);
    if (!piece) return;
    e.preventDefault();
    follow(piece.source, e, { before: piece, anchor: piece.zone, grab: zone });
  };

  // ---- commit & playback ---------------------------------------------------------------------------
  const commit = async (nextPlan = plan, skip = false) => {
    if (detachDrag.current || !ready || practiceReport || !analysePlan(battle, nextPlan).valid || playing || stageRef.current?.script || battle.phase !== 'plan') return;
    if (!skip) {
      soundRef.current?.unlock();
      soundRef.current?.play('confirm');
    }
    setTutorial(false);
    const outcome = commitTurn(battle, nextPlan);
    const { state, events } = outcome;
    if (!practice) largestHit.current = worstContact(largestHit.current, battle, outcome);
    setInspected(null);
    const script = compileTurn(events, {
      reducedMotion, finisherCutIn: !!finisherArt, defenseFlow: !practice,
      tech: battle.pilot?.tech,
      exchangeMoves: stageRef.current?.heroArt?.exchangeMoves,
      liveDefense: stageRef.current?.heroArt?.liveDefense,
      doctrineArt: !!stageRef.current?.heroArt?.doctrineUrl,
      masteryMotion: stageRef.current?.heroArt?.masteryMotion,
      cutFighter: stageRef.current?.heroArt?.cutFighter,
      drawnParry: !reducedMotion && battle.player.fighter === 'hero',
      // Preview flag only: ?masterpieceFlow=1. Rule/trigger design is undecided,
      // so ordinary play never supplies flowDefense and stays unchanged.
      masterpieceFlow: params.get('masterpieceFlow') === '1'
        ? stageRef.current?.heroArt?.flowDefense ?? null : null,
    });
    if (!practice && !auto) lastExchange.current = { before: battle, analysis: outcome.analysis, events, script, seed: stageRef.current?.seed };
    setFatigue(null);
    // A resolved expedition outcome is final, even if playback never reaches its result screen.
    if (!practice && state.phase === 'won') onVictory?.(state);
    if (!practice && state.phase === 'lost') onDefeat?.(state);
    setHoveredShot(null);
    setReceived([]);
    setPlaying(true);
    setSelected(null);
    setShownHp({ player: battle.player.hp, enemy: battle.enemy.hp });
    const st = stageRef.current;
    if (st) {
      st.setGateResolution?.(practice ? { index: practice.index, passed: reviewGatePractice(practice.index, outcome).passed } : null);
      const play = st.play(script, { speed });
      if (skip) st.skip();
      await play;
      if (stageRef.current !== st) return;
    }
    setEarnedZones(!practice && !auto && fighter === 'hero' && hasEarnedFullNine(events)
      ? events.filter((e) => e.type === 'shot').map((e) => e.zone) : null);
    setBattle(state);
    dispatch({ type: 'reset' });
    setShownHp(null);
    setCutInPhase(null);
    setLabels([]);
    setContact(null);
    setReceived([]);
    setPlaying(false);
    st?.showState(state, { snap: true });
    if (practice) {
      const report = reviewGatePractice(practice.index, outcome);
      if (report.passed) practice.onAdvance(state);
      else setPracticeReport(report);
    }
    else if (state.phase !== 'plan') setResult(state.phase);
  };

  useEffect(() => {
    if (practice || !auto || !ready || playing) return undefined;
    const timer = setTimeout(() => {
      if (result) onRoute?.(result === 'won', battle);
      else if (battle.turn <= 40) commit(STRATEGIES.greedy(battle), true);
    }, result ? 260 : 110);
    return () => clearTimeout(timer);
  });

  useEffect(() => { stageRef.current?.setSpeed(speed); }, [speed]);
  useEffect(() => { soundRef.current?.setMuted(muted); }, [muted]);

  // Reuse the resolved script. Never draw, sample RNG, spend a card, or
  // commit a second campaign result when reviewing the last exchange.
  const replayLast = async () => {
    const clip = lastExchange.current;
    const st = stageRef.current;
    if (!clip || playing || !ready || !st || st.script || detachDrag.current) return;
    tactics.current?.close();
    setHoveredShot(null);
    setSelected(null);
    setInspected(null);
    setReplay(clip);
    setFatigue(null);
    setPlaying(true);
    setShownHp({ player: clip.before.player.hp, enemy: clip.before.enemy.hp });
    st.showState(clip.before, { snap: true });
    st.setPlan(clip.analysis);
    try {
      await st.play(clip.script, { speed: 1, replaySeed: clip.seed });
    } finally {
      if (stageRef.current === st) {
        st.showState(battle, { snap: true });
        st.setSpeed(speed);
        setShownHp(null);
        setContact(null);
        setReceived([]);
        setCutInPhase(null);
        setLabels([]);
        setPlaying(false);
        setReplay(null);
      }
    }
  };

  const restart = () => {
    lastExchange.current = null;
    setFatigue(null);
    const s = expeditionDeck ? seedInput : (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    const b = makeBattle(s);
    largestHit.current = null;
    setInspected(null);
    setEarnedZones(null);
    setSeed(s); setBattle(b); dispatch({ type: 'reset' }); setResult(null); setShownHp(null);
    setPracticeReport(null);
    setReceived([]);
    stageRef.current?.showState(b, { snap: true });
  };

  const exportLog = () => {
    const blob = new Blob([JSON.stringify({ seed, provisional: PROVISIONAL, result: battle.phase, stats: battle.stats, log: battle.log }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `melee-log-${seed}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // Digits place a card. History is local to planning and never spans a resolved turn.
  useEffect(() => {
    const onKey = (e) => {
      if (practiceReport || detachDrag.current || rootRef.current?.querySelector('dialog[open]')) return;
      if (playing) { if (e.key === ' ' || e.key === 'Escape') stageRef.current?.skip(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /^(z|y)$/i.test(e.key) && planEditable()) {
        if (e.target?.closest?.('input, textarea, [contenteditable]')) return;
        e.preventDefault();
        if (!e.repeat) revise(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo');
        return;
      }
      if (selected && /^[1-9]$/.test(e.key)) placeCover(selected, Number(e.key) - 1);
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) commit(); // a focused button handles its own Enter
      else if (e.key === 'Escape') { setSelected(null); setInspected(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- view model ----------------------------------------------------------------------------------
  const hp = shownHp ?? { player: battle.player.hp, enemy: battle.enemy.hp };
  const used = new Set([...analysis.covers.map((c) => c.source), ...plan.mods]);
  const move = moveOption(battle);
  const fin = finisherOption(battle);
  const planning = ready && !playing && !practiceReport && battle.phase === 'plan';
  const ground = evadeOption(battle);
  // The gate teaches placement. Later fights keep the same instructions in the menu.
  const firstLesson = !practice && !encounterAssets && !chainHints && tutorial;
  const showPlanningTip = firstLesson && planning && !selected && !drag && !inspectSource && plan.covers.length === 0 && battle.turn === 1 && !ground && !analysis.followup && !battle.pilot?.opening;
  const suggestion = useMemo(() => !auto && !practice &&
    (battle.encounter?.openingMove != null || battle.enemy.id === 'BELL-B01') ? trySignature(battle) : null, [battle, auto, practice]);
  const untouched = !plan.focus && !plan.covers.length && !plan.mods.length && !plan.move && !plan.finisher && !plan.evade && !plan.followup;
  const technique = battle.pilot?.technique;
  const techniqueDef = technique ? cardDefOf(battle, technique) : null;
  const techniqueReason = techniqueDef ? followupOption(battle, techniqueDef.kind) : null;
  const opening = FOLLOWUP_OPENINGS[battle.pilot?.opening];
  const tech = battle.pilot?.tech;
  const mastery = tech?.capstone;
  const masterySpent = !!battle.pilot?.masterySpent;
  const masterySource = mastery && (
    (analysis.followup?.kind === tech.signature && analysis.followup.source)
    || (techniqueDef?.kind === tech.signature && technique)
    || battle.hand.find((uid) => battle.cards[uid].kind === tech.signature)
  );
  const hasSignature = mastery && Object.values(battle.cards).some(({ kind }) => kind === tech.signature);
  const masteryBlock = mastery && (masterySpent ? '이 전투에서 사용함'
    : !hasSignature ? '대표 전용기가 덱에 없습니다.'
    : !masterySource ? '대표 전용기를 손패에서 뽑아야 합니다.'
    : followupOption(battle, tech.signature));
  const canReserveMastery = Boolean(mastery && !masteryBlock);
  const followup = analysis.followup;
  const activation = followup?.interruption === 'phase' ? '반격으로 페이즈 전환'
    : followup?.interruption === 'win' ? '반격으로 전투 종료'
    : followup?.possible ? '발동 가능' : '조건 미충족';
  const ward = battle.pilot?.techWard;
  const echo = battle.pilot?.echo;
  const marks = conceptStatus(battle);
  const draftDiscounts = battle.pilot?.draftDiscounts ?? [];
  const displayedCost = (source, def) => {
    if (def.role !== 'mod') return analysis.covers.find((cover) => cover.source === source)?.cost ?? nextCoverCost(analysis, def);
    const placed = analysis.mods.find((mod) => mod.source === source);
    if (placed) return placed.cost;
    if (def.strike) return strikeCost(battle, def, analysis.mods.some(mod => mod.def.strike));
    return analysis.concept.cinder ? def.cost : conceptModCost(battle, def);
  };

  // ---- what a card just did ------------------------------------------------------------------------
  // Every placed or reserved card says so on screen: a guard flies from the hand and pins to the body where it blocks,
  // a toggled card pops its effect over the hero. Diffed from the plan, so tap, drag and keyboard all speak alike.
  const [uses, setUses] = useState([]);
  const usedPlan = useRef(plan), dragged = useRef(false), useId = useRef(0);
  const describeUse = (source) => {
    if (source === 'focus' && reserve) return { name: reserve.name, text: reserve.effect.split('.')[0] };
    if (source === 'advance') return move.allowed ? { name: move.name, text: move.mode === 'chase' ? CARD_DEFS.advance.chaseText : CARD_DEFS.advance.text } : null;
    if (source === 'finisher') return CARD_DEFS.finisher;
    if (source === 'evade') return { ...CARD_DEFS.evade, text: battle.distance === 'close' ? CARD_DEFS.evade.closeText : CARD_DEFS.evade.text };
    if (source === 'mastery') return mastery ? { name: mastery.name, text: '완성기 예약' } : null;
    return battle.cards[source] ? cardDefOf(battle, source) : null;
  };
  useEffect(() => {
    if (drag) { dragged.current = true; return; }
    const prev = usedPlan.current;
    usedPlan.current = plan;
    const fly = !dragged.current;
    dragged.current = false;
    if (playing || auto || battle.phase !== 'plan') return;
    const fresh = planUses(prev, plan, describeUse, analysis);
    const st = stageRef.current;
    if (!fresh.length || !st?.app) {
      if (prev !== plan) setUses([]);
      return;
    }
    // Once placed, replace the preview with the actual coverage and odds.
    setInspected(null);
    const original = analysePlan(battle, prev);
    if (analysis.valid && analysis.connect > original.connect) {
      soundRef.current?.play(analysis.connect > 1 ? 'chord' : 'link');
    }
    const items = fresh.map((use) => {
      const delta = use.zone != null && placementChange(battle, original, analysis, use.source);
      const to = st.toClient(st.zonePoint(use.zone ?? 4));
      const card = rootRef.current?.querySelector(`[data-source="${use.source}"]`)?.getBoundingClientRect();
      const from = fly && card && use.zone != null ? { x: card.left + card.width / 2, y: card.top + card.height / 2 } : null;
      return { ...use, id: ++useId.current, to, from, line: delta?.text ?? useLine(use) };
    });
    setUses((list) => [...list.slice(-2), ...items]);
    const ids = new Set(items.map((u) => u.id));
    setTimeout(() => setUses((list) => list.filter((u) => !ids.has(u.id))), reducedMotion ? 1600 : 2400);
  }, [plan, drag]);
  useEffect(() => { if (playing) setUses([]); }, [playing]);

  const toggleMastery = () => {
    if (!canReserveMastery || !planEditable()) return;
    setInspected(null);
    setSelected(null);
    setPlan((p) => p.mastery ? { ...p, mastery: false }
      : { ...p, followup: masterySource, mastery: true, move: false, finisher: false, evade: false });
    soundRef.current?.play('ui');
  };

  // The inspector and the button read the same render's cost and eligibility, including one-use discounts.
  const strikes = analysis.depth?.strikeCards;
  const strikeOrder = strikes?.length > 1 ? new Map(strikes.map(({ source }, i) => [source, i + 1])) : null;
  const hand = battle.hand.map((uid) => {
    const def = cardDefOf(battle, uid);
    if (def.role === 'followup') {
      const reason = followupOption(battle, def.kind);
      return { source: uid, def, used: plan.followup === uid, toggle: true,
        disabled: !!reason, title: reason, onClick: () => toggleFollowup(uid) };
    }
    const mod = def.role === 'mod';
    const preciseLimit = def.precise && !analysis.covers.some((cover) => cover.source === uid) && analysis.preciseZone != null;
    return { source: uid, def, cost: displayedCost(uid, def), used: used.has(uid), selected: selected === uid,
      strikeOrder: strikeOrder?.get(uid),
      loan: battle.cards[uid].loan, disabled: preciseLimit,
      title: preciseLimit ? '정밀 받기는 한 턴에 한 장만 놓을 수 있습니다.' : def.concept ? def.text : undefined,
      onPointerDown: mod ? undefined : (event) => startDrag(uid, event),
      onClick: mod ? () => toggleMod(uid) : (event) => keyboardCover(uid, event) };
  });
  if (move.allowed && (!practice || practice.index > 0)) hand.push({
    source: 'advance', def: { ...CARD_DEFS.advance, name: move.name, text: move.mode === 'chase' ? CARD_DEFS.advance.chaseText : CARD_DEFS.advance.text },
    used: plan.move, cost: CARD_DEFS.advance.cost - (echo?.mobility ?? 0), toggle: true, onClick: toggleMove, basic: true,
  });
  if (fin.allowed && (!practice || fighter === 'hero')) hand.push({
    source: 'finisher', def: CARD_DEFS.finisher, cost: CARD_DEFS.finisher.cost - (echo?.mobility ?? 0),
    used: plan.finisher, toggle: true, onClick: toggleFinisher, basic: true, danger: true,
  });
  if (ground) hand.push({
    source: 'evade', def: { ...CARD_DEFS.evade, text: battle.distance === 'close' ? CARD_DEFS.evade.closeText : CARD_DEFS.evade.text },
    used: plan.evade || echo?.dodge, cost: echo?.dodge ? 0 : CARD_DEFS.evade.cost, disabled: !!echo?.dodge,
    toggle: true, onClick: toggleEvade, basic: true,
  });
  const inspected = inspectSource && inspectSource === technique
    ? { def: techniqueDef, title: techniqueReason } : hand.find(({ source }) => source === inspectSource);
  const inspect = (source) => {
    setUses([]);
    setInspected(source);
  };
  const verdict = planning && !practice && planVerdict(battle, analysis);
  // Reuse the same resolved forecast for the short rail and its expanded reading.
  // HP payments and one-use costs must not be buried by routine carry-over effects.
  const depth = depthLines(battle, analysis.depth);
  const effects = depth.filter(line => line.tone === 'cost');
  if (analysis.move) {
    const chance = Math.round((analysis.moveChance ?? 0) * 100);
    const bonus = analysis.concept.advance === 'far' ? ' · 두 거리 전진' : analysis.concept.advance === 'mid' ? ' · 다음 기력 +1' : '';
    effects.push({ key: 'move', ready: analysis.moveChance > 0,
      text: analysis.counterStop === 'win' ? '반격 처치 시 전투 종료' : `${move.name} ${chance}%${bonus}` });
  }
  if (followup && (!plan.mastery || analysis.concept.reapDamage > 0)) {
    const reap = analysis.concept.reapDamage;
    const text = [!plan.mastery && `${followup.def.name} · ${activation}`, reap > 0 && '첫 십자 기력 −1',
      reap > 0 && followup.possible && `적중 피해 +${reap}`].filter(Boolean).join(' · ');
    effects.push({ key: 'technique', text, ready: followup.possible });
  }
  effects.push(...depth.filter(line => line.tone !== 'cost'));
  if (opening) effects.push({ key: 'opening', text: opening.text });
  for (const shape of draftDiscounts) effects.push({ key: shape, text: `첫 ${DRAFT_DISCOUNT_NAMES[shape]} 가드 기력 −1` });
  for (const { marker, zone } of marks) {
    const value = marker === '걸쇠 축' && carry.hinge ? carry.hinge : zone == null ? '준비' : ZONES[zone].name;
    effects.push({ key: marker, text: marker + ' ' + value });
  }
  if (ward > 0) effects.push({ key: 'ward', text: `첫 피격 피해 −${ward}` });
  if (echo && echoText(echo)) effects.push({ key: 'echo', text: echoText(echo), ready: true });
  const visibleEffects = practice ? effects : effects.slice(0, 2);
  const openTactics = () => {
    if (!tactics.current) return;
    tactics.current.showModal();
    tactics.current.scrollTop = 0;
  };
  const controls = <>
      <button type="button" title="전투 속도 전환" aria-pressed={speed === 2} onClick={() => {
        const next = speed === 1 ? 2 : 1;
        setSpeed(next);
        rememberCombatSetting({ speed: next });
      }}><span className="tactic-only">속도 </span>×{speed}</button>
      <button type="button" className="melee-audio" aria-pressed={muted} aria-label={muted ? '소리 끔' : '소리'}
        title={muted ? '소리 켜기' : '소리 끄기'}
        onClick={() => { setMuted(!muted); rememberCombatSetting({ muted: !muted }); onMute?.(!muted); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          <path d={muted ? 'M16 9l6 6m0-6-6 6' : 'M16 9q3 3 0 6m3-9q6 6 0 12'} />
        </svg><span className="tactic-only">소리 {muted ? '끔' : '켬'}</span>
      </button>
      {(onExit || (onRoute && !result)) && !playing && <button type="button" onClick={onExit ?? (() => onRoute(false, battle))}>{practice ? '지도 바로 가기' : exitLabel}</button>}
  </>;

  const planner = planning && (
    <div data-capstone={mastery && !masterySpent ? 'ready' : undefined} className={practice ? 'gate-planner' : `melee-plan${ground ? ' has-evade' : ''}`}>
      <div className="melee-plan-reading">
      {showPlanningTip && untouched && <p className="melee-hand-guide"><b>방어 카드</b> 탭 → 자동 배치</p>}
      {firstLesson && battle.turn === 1 && selected && !drag && !inspected && !uses.length && !mastery && analysis.valid &&
        <p className="melee-hand-guide"><b>부위</b> 탭으로 이동 · 카드 탭으로 회수</p>}
      {(effects.length > 0 || mastery) && <div className="melee-followup-forecast">
        <div className="melee-followup-state" role="status">
          {visibleEffects.map(({ key, tone, text, ready }) => <span key={key}
            className={ready ? 'is-possible' : tone ? 'melee-depth-line' : undefined} data-tone={tone}>
            {key === 'exhaust' ? `소모 ${analysis.depth.exhaust.length}장` : text}
          </span>)}
          {effects.length > visibleEffects.length && <button type="button" className="melee-more-effects"
            aria-label="이번 턴 효과 모두 보기" aria-haspopup="dialog" onClick={openTactics} title="이번 턴 효과 모두 보기">+{effects.length - visibleEffects.length}</button>}
        </div>
        {mastery && <button type="button" className="melee-mastery" aria-pressed={!!plan.mastery}
          aria-label={`${mastery.name} · 완성기 · ${masteryBlock ?? capstoneRule(mastery)}`}
          aria-disabled={!canReserveMastery} title={masteryBlock ?? capstoneRule(mastery)} onClick={toggleMastery}>
          {encounterAssets && !practice && !masterySpent && <img className="melee-mastery-face"
            src={fighterPortrait(battle.player.fighter, 'face')} alt="" draggable={false} />}
          <strong>{mastery.name}</strong><small>{masterySpent ? '사용 완료' : masteryBlock ?? (plan.mastery ? activation : '완성기')}</small>
        </button>}
      </div>}
      {uses.length > 0 && typeof document !== 'undefined' && createPortal(<div className="melee-uses" aria-live="polite">
        {uses.map((u) => <div key={u.id} className={`melee-use${u.from ? ' is-fly' : ''}${u.zone == null ? ' is-toggle' : ''}`}
          style={{ left: u.to.x, top: u.to.y, '--dx': `${u.from ? u.from.x - u.to.x : 0}px`, '--dy': `${u.from ? u.from.y - u.to.y : 0}px` }}>
          {u.zone != null && <span className="melee-use-pin" aria-hidden="true">{u === uses.at(-1) && <i className={practice ? undefined : 'is-spark'}>{practice && u.name}</i>}</span>}
          {u === uses.at(-1) && analysis.valid && (practice || (!['advance', 'mastery', plan.followup].includes(u.source) && !CARD_DEFS[battle.cards[u.source]?.kind]?.strike)) &&
            <UseResult root={rootRef} item={u} fighter={battle.player.fighter} />}
        </div>)}
      </div>, document.body)}
      {inspected && !drag && <aside className="melee-card-inspect" aria-label="선택한 카드">
        <strong>{inspected.def.name} · 기력 {inspected.cost ?? inspected.def.cost}</strong> <span>{inspected.title ?? inspected.def.text}</span>
        {selected && inspected.source === selected && !inspected.used && <small>몸 위의 부위에 놓기</small>}
      </aside>}
      </div>
      <div className="melee-hand" role="group" aria-label="손패">
        {hand.map(({ source, def, ...props }) => <Card token={!props.used && carry.token(def)} key={source} source={source} fighter={battle.player.fighter} distance={battle.distance} kind={def.kind} def={def}
          mode={plan.mastery && masterySource === source ? mastery?.mode : null}
          onInspect={practice ? undefined : () => inspect(source)} {...props} />)}
      </div>
      <div className="melee-commit">
        <Energy cost={analysis.cost} energy={battle.energy} />
        {techniqueDef && <TechniqueButton onInspect={practice ? undefined : () => inspect(technique)} fighter={battle.player.fighter} def={techniqueDef}
          mode={plan.mastery && masterySource === technique ? mastery?.mode : null}
          active={plan.followup === technique} reason={techniqueReason} onClick={() => toggleFollowup(technique)} />}
        {battle.fatigue && <DeckPile battle={battle} analysis={analysis} hand={hand} />}
        <button type="button" className="melee-go" disabled={!analysis.valid}
          data-risk={!verdict || !analysis.valid ? undefined : verdict.hurt >= hp.player ? 'lethal' : verdict.hurt ? 'hit' : 'clear'}
          aria-description={verdict ? (verdict.hurt >= hp.player ? '위험 · ' : '') + '받을 피해 · ' + verdict.text : undefined} onClick={() => commit()}>
          {verdict && <DamageTotal verdict={verdict} lethal={verdict.hurt >= hp.player} />}
          결정
        </button>
        {untouched && suggestion ? <button type="button" className="melee-clear melee-suggest"
          title="전용기에 맞춰 배치합니다. 결정 전 카드를 바꿀 수 있습니다."
          onClick={() => { if (planEditable()) { setSelected(null); setInspected(null); setPlan(suggestion.plan); } }}>
          연계 보기{suggestion.hurt > 0 ? ' −' + Math.ceil(suggestion.hurt) : ''}
        </button> : <button type="button" className="melee-clear" title="마지막 변경만 되돌리기"
          aria-keyshortcuts="Control+Z Meta+Z" onClick={() => revise('undo')} disabled={!history.past.length}>
          {practice ? '되돌리기' : <><BattleIcon name="undo" /><span className="battle-caption">되돌리기</span></>}
        </button>}
        {!analysis.valid && <p className="melee-error" role="alert">{analysis.errors[0]}</p>}
      </div>
    </div>
  );

  return (
    <div ref={rootRef} className={`melee-root${practice ? ' is-gate-practice' : ''}${practice?.stage ? ' is-gate-embedded' : ''}${encounterAssets ? ' is-expedition' : ''}${playing ? ' is-playing' : ''}${selected ? ' is-armed' : ''}`} data-fighter={battle.player.fighter} data-enemy={battle.enemy.id} data-battle-phase={battle.phase} data-gate-practice={practice ? practice.index + 1 : undefined}
      onPointerDown={() => soundRef.current?.unlock()}>
      <div className="melee-stage" ref={hostRef} onPointerDown={onBodyDown} />
      <div className="melee-frame-wrap">
        <div className="melee-frame" ref={frameRef} data-aim={aim}>
          <FinisherCutIn art={finisherArt} phase={cutInPhase} speed={replay ? 1 : speed} />
          <TopBar forecast={analysis.valid ? verdict : null} battle={replay?.before ?? battle} hp={hp} practice={practice} analysis={planning || (playing && !practice && !cutInPhase) ? replay?.analysis ?? analysis : null}
            playing={playing} received={received} fatigue={fatigue} aim={aim} aimOrder={displayPlan.aimOrder}
            onPlace={planning && selected && !drag ? zone => { if (planEditable()) placeCover(selected, zone); } : undefined}
            onAim={(zone, index) => setHoveredShot(zone == null ? null : { zone, index })}
            onDetails={practice ? undefined : openTactics} />
          {playing && contact && !cutInPhase && <div key={contact.shot} className={`melee-contact is-${contact.kind}`} data-contact-order={contact.shot + 1}>
            <span>{contact.shot + 1}타 · {contact.ground ? '바닥' : ZONES[contact.zone].name}</span>
            <strong>{contact.finisher ? '일섬' : contact.precise ? '정밀 패링' : CONTACT_LABEL[contact.kind]}</strong>
          </div>}
          {planning && <OverheadIntent battle={battle} analysis={analysis} at={head} keepTipClear={false} />}
          {planning && chainHints?.[battle.turn - 1] && !selected && !drag && !inspectSource && !plan.covers.length && (
            <p className="melee-tip chain-tip"><b>{battle.turn}턴</b>　{battle.turn === 2 && !marks.length
              ? '시동 불발 · 완성 덱에서 다시 연습할 수 있습니다.'
              : chainHints[battle.turn - 1].replace('전진', move.name)}</p>
          )}
          {!practiceReport && (!result || replay) && <div className="melee-tools">
            {planning && reserve && <button type="button" className="melee-reserve"
              title={reserve.effect} aria-pressed={!!plan.focus} disabled={battle.pilot.charge < 2}
              onClick={() => {
                if (!planEditable()) return;
                setPlan(p => ({ ...p, focus: !p.focus }));
                soundRef.current?.play('ui');
              }}>
                {reserve.name} <span className="battle-caption">{plan.focus ? '사용 예정' : battle.pilot.charge + '/2'}</span>
                <span className="battle-charge" aria-hidden="true">
                  {plan.focus ? '✓' : [1, 2].map(n => <i key={n} className={n <= battle.pilot.charge ? 'is-full' : ''} />)}
                </span>
              </button>}
            {planning && axis && <span className="melee-axis" title={axis.text} aria-label={`${axis.name} ${axis.stacks}`}>
              {axis.name} <b>{axis.stacks}</b></span>}
            {playing && <button type="button" onClick={() => stageRef.current?.skip()}>넘기기</button>}
            {planning && !practice
              ? <button type="button" className="melee-menu" data-earned={earnedZones ? 'yes' : undefined}
                  aria-haspopup="dialog" aria-label={earnedZones ? '전투 메뉴 · 9존 검무 원화 보기' : '전투 메뉴'}
                  onClick={openTactics} title="전투 메뉴">{earnedZones ? '검무 ▸' : <BattleIcon name="menu" />}</button>
              : replay ? <span className="replay-note">다시 보기</span> : controls}
          </div>}
          {!ready && <div className="melee-loading">관문으로 가는 중…</div>}
        </div>
      </div>
      {!practice && planning && <div className="melee-frame melee-planner-frame">{planner}</div>}
      {!practice && planning && <dialog ref={tactics} className="melee-tactics" aria-label="전투 정보">
        <header>
          <h2>전투 정보</h2>
          <button type="button" onClick={() => tactics.current.close()}>닫기</button>
        </header>
        <div className="battle-settings" role="group" aria-label="전투 설정">{controls}
          {untouched && suggestion && history.past.length > 0 &&
            <button type="button" onClick={() => revise('undo')}>되돌리기</button>}
          {history.future.length > 0 && <button type="button" onClick={() => revise('redo')}>다시 적용</button>}
          {!untouched && <button type="button" onClick={() => revise('clear')}>배치 초기화</button>}
        </div>
        {lastExchange.current && <div className="battle-settings exchange-review">
          <button type="button" onClick={replayLast}>직전 턴 다시 보기</button>
          {earnedZones && <NineDefenseReplay zones={earnedZones} reducedMotion={reducedMotion} onReturn={() => tactics.current?.close()} />}
        </div>}
        <section className="tactic-order">
          <h3>{battle.turn}턴 · 공격 순서</h3>
          <ol>{volleySlots(battle, analysis).map(({ zone, ground, red, mark, risk, damage, cut }, i) =>
            <li key={i} data-risk={cut ? 'cut' : risk ? 'hit' : 'clear'}>
              <b>{i + 1}타</b> {ground ? '바닥' : ZONES[zone]?.name}
              {red && (battle.encounter ? ' · 관통' : ' · 강타')}
              <strong>{mark}{damage > 0 && ' −' + damage}</strong>
            </li>)}</ol>
          <p>{verdict.text} · 기본 반격 {baseCounter(battle)}</p>
        </section>
        {effects.length > 0 && <section className="battle-effects" aria-label="이번 턴 효과">
          <h3>이번 턴 효과</h3>
          <ul>{effects.map(({ key, text, tone }) => <li key={key} data-tone={tone}>{text}</li>)}</ul>
        </section>}
        {reserve && <details>
          <summary>{reserve.name} · {battle.pilot.charge}/2 {plan.focus && '· 사용 예정'}</summary>
          <div>{reserve.effect} 관통에는 정밀 받기가 필요합니다.</div>
          <div>정밀 없이 방어하면 패링 확률이 카드 중심에서 30%p, 연결 중심에서 40%p, 외곽에서 10%p 오릅니다.</div>
          <small>일반 방어 +1 · {reserve.refill} +2 · 사용한 턴에는 충전되지 않습니다.</small>
        </details>}
        {axis && <details>
          <summary>{axis.name} · {axis.stacks}</summary>
          <div>{axis.text} 카드로 쌓고, 쓰는 카드가 한 번에 모두 쓴다. 전투가 끝나면 사라진다.</div>
        </details>}
        {echo && <p>{mastery.name} · {capstoneText(echo.key).replace('다음 턴', '이번 턴')}</p>}
        <details>
        <summary>손패와 기술 · 기력 {battle.energy - analysis.cost}/{battle.energy}</summary>
        {battle.fatigue && <DeckPile battle={battle} analysis={analysis} detailed />}
        <dl>
          {hand.map(({ source, def, cost, title }) => <div key={source}>
            <dt>{def.name} · 기력 {cost ?? def.cost}</dt><dd>{title ?? def.text}</dd>
          </div>)}
          {techniqueDef && <div><dt>{techniqueDef.name} · 기력 {techniqueDef.cost}</dt><dd>{techniqueReason ?? techniqueDef.text}</dd></div>}
          {mastery && <div><dt>{mastery.name} · 완성기</dt><dd>{masteryBlock ?? capstoneRule(mastery)}</dd></div>}
        </dl>
        </details>
        <details>
          <summary>카드 놓는 법</summary>
          <p>방어 카드를 누르면 추천 부위에 놓입니다. 추천이 없거나 위치를 바꾸려면 몸 위의 부위나 공격 순번을 누르세요. 카드를 다시 누르면 회수합니다.</p>
          <p>직접 끌어 놓을 수도 있습니다. 숫자 키 1~9는 왼쪽 위부터 차례로 아홉 부위에 대응합니다.</p>
        </details>
        {PROVISIONAL && <small>미리보기 · 가안 수치</small>}
      </dialog>}
      {result && !replay && <Result events={lastExchange.current?.events} onReplay={lastExchange.current ? replayLast : null} result={result} battle={battle} worst={largestHit.current} seed={seed}
        onRestart={retry ? restart : null} onExport={exportLog} nextStop={nextStop} onExit={onExit} exitLabel={exitLabel} onRoute={onRoute} routeLabel={typeof resultRouteLabel === 'function' ? resultRouteLabel(result) : resultRouteLabel} />}
      {practice && planning && <GateGuide index={practice.index} fighter={fighter} analysis={analysis} at={guideAt} />}
      {practice && planner}
      {practiceReport && <GatePracticeResult index={practice.index} fighter={fighter} report={practiceReport}
        onNext={() => practice.onAdvance(practiceReport.state)} onRetry={restart} onSkip={onExit} />}
      {markers.map((m) => (
        <button key={m.source} type="button" className="melee-marker"
          style={{ left: m.x, top: m.y }} onClick={() => removeCover(m.source)} aria-label={`${ZONES[m.zone].name}의 ${CARD_DEFS[m.kind].name} 빼기`} />
      ))}
      {labels.map((l) => (
        <span key={l.id} data-at={l.at} className={`melee-label t-${l.tone}`}
          style={l.at === 'mastery' && encounterAssets && !practice ? undefined : { left: l.x, top: l.y }}>{l.text}</span>
      ))}
      {drag && (
        <div className={`melee-ghost${drag.pinned ? ' is-pinned' : ''}`} style={{ left: drag.x, top: drag.y }}>
          {cardDefOf(battle, drag.source).name}
          {drag.zone != null && <b>{spotName(CARD_DEFS[kindOf(drag.source)].shape, drag.zone)}</b>}
          {drag.pinned && <DragVerdict battle={battle} analysis={analysis} change={change} />}
        </div>
      )}
    </div>
  );
}

// Measure after the preview closes, when the mastery button has returned to its resting place.
const RESERVE_NOTE = {
  hero: '첫 일반 방어\n중심 패링 확정',
  liv: '첫 십자 중심\n패링 확정',
  sera: '첫 가로 가드\n기력 −1',
  karna: '모두 강반격\n반격 피해 +6',
  ines: '연결 중심\n패링 +50%p',
};

function UseResult({ root, item, fighter }) {
  const note = item.source === 'focus' && RESERVE_NOTE[fighter];
  const line = useRef(null);
  useLayoutEffect(() => {
    const fit = () => {
      const board = root.current;
      if (!board || !line.current) return;
      const tools = board.querySelector('.melee-tools')?.getBoundingClientRect();
      const w = window.innerWidth, h = window.innerHeight;
      // Keep the confirmation on the rail of the button the player just
      // used. The centre of the hand is also the hero's leading foot.
      const rail = item.zone == null && tools && w > h && board.classList.contains('is-expedition');
      line.current.classList.toggle('is-rail', !!rail);
      if (rail) {
        const width = note ? Math.max(99, Math.min(148, tools.width)) : Math.max(62, Math.min(w * .19 - 10, w * .5 - .76 * h + 28, 172));
        line.current.classList.toggle('is-short', width < 118);
        const above = tools.top > h / 2;
        Object.assign(line.current.style, {
          bottom: above ? `${h - tools.top + 9}px` : 'auto',
          top: above ? 'auto' : `${tools.bottom + 7}px`,
          left: `${width / 2 + (note && w >= 800 ? tools.left : 6)}px`, maxWidth: `${width}px`,
        });
        return;
      }
      const top = board.querySelector('.melee-hand')?.getBoundingClientRect().top ?? window.innerHeight * .8;
      const neighbours = Array.from(board.querySelectorAll('.melee-mastery, .melee-technique, .melee-followup-state, .melee-error'),
        el => el.getBoundingClientRect()).filter(r => r.width && r.height && r.top < top);
      const left = Math.min(window.innerWidth, ...neighbours.map(r => r.left));
      const stack = left < 270 && (left < 145 || window.innerHeight > 690);
      const width = stack ? window.innerWidth : left;
      const edge = stack ? Math.min(top, ...neighbours.map(r => r.top)) : top;
      Object.assign(line.current.style, {
        top: 'auto', bottom: `${window.innerHeight - edge + 6}px`, left: `${width / 2}px`, maxWidth: `${width - 16}px`,
      });
      line.current.classList.toggle('is-short', width < 270);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [root, item, note]);
  return <p className={`melee-use-pop${note ? ' is-focus' : ''}`} ref={line} aria-label={note ? `${item.name} ${item.line}` : undefined}>
    <b>{item.name}</b> <span>{note || item.line}</span>
  </p>;
}

function VolleyNote({ battle, analysis, onDetails }) {
  const shots = liveShots(battle.intent, analysis);
  const next = shots.findIndex((shot, i) => (shot.ground ? analysis.shots[i].evade : analysis.shots[i].guard) < 1);
  const threat = shots[next];
  const verdict = planVerdict(battle, analysis);
  const zone = threat && (threat.ground ? '바닥' : ZONES[shotZone(threat)]?.short);
  const cut = battle.intent.shots.length - shots.length;
  const warning = threat?.red != null ? (battle.encounter ? ' 관통' : ' 강타') : '';
  const number = shots.length === 1 ? '' : `${next + 1}/${shots.length}타 `;
  const line = threat ? `${number}${zone}${warning} · ${verdict.hurt ? verdict.estimate + ' −' + verdict.hurt : '피격 · 피해 0'}`
    : cut ? `방어 · 후속 ${cut}타 차단` : verdict.safe;
  return <span className={`melee-range-note volley-note ${threat ? 'is-open' : 'is-ready'}`} role="status"
    title={`${shots.length}타 · ${verdict.text} · 일반 기본 반격 ${baseCounter(battle)}`}>
    {onDetails ? <button type="button" aria-haspopup="dialog" aria-label={`${line} · 전투 정보`} onClick={onDetails}>
      {line} <span aria-hidden="true">i</span>
    </button> : <>{line} · 기본 반격 {baseCounter(battle)}</>}
  </span>;
}

function TopBar({ battle, hp, forecast, practice, analysis, onDetails, playing, received, fatigue, aim, aimOrder, onPlace, onAim }) {
  const d = DISTANCES.indexOf(battle.distance);
  return (
    <div className="melee-top">
      <Hp side="hero" forecast={forecast} fatigue={fatigue} fighter={battle.player.fighter} name={battle.pilot?.vow ?? fighterFor(battle.player.fighter).name} hp={hp.player} max={battle.player.maxHp} />
      <div className="melee-distance" aria-label={`거리 ${DISTANCE_LABEL[battle.distance]}`}>
        <span className="melee-turn">{practice ? prologueTitle(battle.player.fighter) : `${battle.turn}턴`}</span>
        <ol className={practice ? undefined : 'battle-range'} aria-label="접근 거리">
          {DISTANCES.map((k, i) => (
            <li key={k} aria-current={i === d ? 'step' : undefined} className={i === d ? 'is-now' : i < d ? 'is-past' : ''}>
              <span className={practice || i === d ? undefined : 'battle-caption'}>{DISTANCE_LABEL[k]}</span>
            </li>
          ))}
        </ol>
        {analysis && !practice ? <VolleyStrip key={battle.turn} battle={battle} analysis={analysis} hp={hp}
          playing={playing} received={received} aim={aim} aimOrder={aimOrder} onPlace={onPlace} onAim={onAim} onDetails={onDetails} /> : analysis ? <VolleyNote battle={battle} analysis={analysis} /> : <span className="melee-range-note">
          일반 {landedDamage(battle, false)} · 반격 {baseCounter(battle)}
        </span>}
      </div>
      <Hp side="enemy" name={battle.intent?.adapted ? battle.enemy.name + ' · 수 읽기' : battle.enemy.name} hp={hp.enemy} max={battle.enemy.maxHp} aim={battle.enemy.aim}
        phase={battle.encounter?.tier === 'boss' ? battle.enemy.phase : null} rage={practice ? null : rageCountdown(battle)} />
    </div>
  );
}

/** 격앙 (가안 2026-12-16): the turns left before an expedition enemy adds a shot every turn, then the rage itself. */
function RageClock({ left }) {
  return left === 0
    ? <span className="melee-rage is-on" title="격앙 · 매 턴 빈 부위에 1발 추가">격앙 +1발</span>
    : <span className="melee-rage" title={`${left}턴 뒤 격앙 · 매 턴 빈 부위에 1발 추가`}>격앙까지 {left}턴</span>;
}

function Hp({ side, fighter, name, hp, max, aim, phase, rage = null, forecast, fatigue }) {
  const [ghost, setGhost] = useState(hp);
  useEffect(() => { const t = setTimeout(() => setGhost(hp), 380); return () => clearTimeout(t); }, [hp]);
  const pct = (v) => `${Math.max(0, (v / max) * 100)}%`;
  return (
    <div className={`melee-hp s-${side}${hp / max < 0.3 ? ' is-low' : ''}`} data-fatigue={fatigue?.damage}>
      {fighter && <img className="melee-hp-face" src={fighterPortrait(fighter)} alt="" />}
      <div className="melee-hp-name">
        {fighter ? <>
          <span className="battle-identity">{name}</span>
          <span className="battle-fatigue" role="status" aria-atomic="true">
            {fatigue && <>
              <span className="battle-caption">덱을 다시 섞음 · </span>
              <BattleIcon name="deck" />지침 −{fatigue.damage}
              <span className="battle-caption"> · 남은 체력 {fatigue.playerHp}</span>
            </>}
          </span>
        </> : name}
        {phase && <span className="melee-boss-phase">{phase}상</span>}{aim > 0 && <span className="melee-aim">조준 {'●'.repeat(aim)}{'○'.repeat(ARCHER.aimMax - aim)}</span>}{rage != null && <RageClock left={rage} />}
      </div>
      <div className="melee-hp-bar">
        <i className="ghost" style={{ width: pct(Math.max(hp, ghost)) }} />
        <i className="fill" style={{ width: pct(hp) }} />
        {forecast?.hurt > 0 && <i className="melee-pending-loss" aria-hidden="true"
          style={{ left: pct(hp - forecast.hurt), width: pct(Math.min(hp, forecast.hurt)) }} />}
        <span>{hp} / {max}</span>
      </div>
    </div>
  );
}

function TechniqueButton({ fighter, def, mode, active, reason, onClick, onInspect }) {
  return <button type="button" className={`melee-technique k-${def.kind}${def.plus ? ' is-plus' : ''}`}
    aria-pressed={active} aria-disabled={Boolean(reason)} aria-label={`전용기 ${def.name} · 기력 ${def.cost}${reason ? ` · ${reason}` : ''}`}
    onFocus={onInspect} onPointerDown={onInspect}
    title={reason ?? def.text} onClick={reason ? undefined : onClick}>
    <DoctrineCel fighter={fighter} kind={mode ? def.kind + '-' + mode : def.kind} mastery={!!mode} className="melee-technique-cel" />
    <strong>{def.name}</strong>
    <b>{def.cost}</b>
    {reason && <small>{def.kind === 'shadowStep' ? '장판 전용' : FOLLOWUP_ADVANCE[def.kind] ? '원·중거리 전용' : '밀착 전용'}</small>}
  </button>;
}

function Card({ token, fighter, distance, kind, mode, def, source, onInspect, used, strikeOrder, selected, onPointerDown, onClick, basic, toggle, danger, disabled, title, loan, cost = def.cost }) {
  const art = def.role === 'followup' ? null : cardIllustration(fighter, kind);
  // Show fixed damage at this distance. Conditional strikes keep their risk/axis tags.
  const roles = depthRoles(def);
  const fixedStrike = def.strike && roles.length === 1;
  return (
    <button type="button" disabled={disabled} title={title ?? undefined} className={`melee-card k-${kind}${def.strike ? ' is-strike' : ''}${def.exhaust ? ' is-exhaust' : ''}${used ? ' is-used' : ''}${selected ? ' is-selected' : ''}${basic ? ' is-basic' : ''}${danger ? ' is-danger' : ''}${def.plus ? ' is-plus' : ''}`}
      onFocus={onInspect}
      onPointerDown={(event) => { onInspect?.(); onPointerDown?.(event); }}
      onClick={onClick} aria-pressed={toggle || def.strike ? !!used : onPointerDown ? !!selected : undefined}
      aria-description={strikeOrder ? `베기 순서 ${strikeOrder}번째` : undefined} data-source={source}>
      <span className="melee-cost">{cost}</span>
      {used && (strikeOrder
        ? <span className="melee-card-on is-ordered" aria-hidden="true">{strikeOrder}</span>
        : <span className="melee-card-on" aria-label={toggle ? '예약' : '장착'}>✓</span>)}
      {token ? <span className="melee-carry">{token}</span> : loan && <span className="melee-card-loan">대여</span>}
      <strong>{def.name}</strong>
      {def.depth && (fixedStrike
        ? <span className="melee-card-role"><span className="role-tag"><Glyph name={ROLE_GLYPH.베기} /><span className="battle-caption">베기 </span>{def.strike[distance]}</span></span>
        : <RoleTags className="melee-card-role" roles={roles.slice(0, 2)} />)}
      {art && <img className="melee-card-art" src={art} alt="" draggable={false} />}
      {!art && def.role === 'followup' && <DoctrineCel fighter={fighter} kind={mode ? kind + '-' + mode : kind} mastery={!!mode} className="melee-card-cel" />}
      {kind === 'evade' && <span className="melee-evade-mark" aria-hidden="true" />}
      <CardShape shape={def.shape} extraZone={def.extraZone} />
      <small>{def.text}</small>
    </button>
  );
}

/**
 * The draw pile: how many cards are left, and the 지침 cost when it runs out before the next draw
 * (가안 — the deck is reshuffled at a growing cost, so a long fight wears the run down).
 */
function DeckPile({ battle, analysis, hand, detailed = false }) {
  const left = battle.deck.length;
  const { damage, mayAvoid } = nextDrawPreview(battle, analysis);
  const caution = damage > 0 ? mayAvoid ? `준비 카드 미발동 시 지침 −${damage}` : `다음 턴 지침 −${damage}` : '';
  const gone = battle.exhausted?.length ?? 0;
  if (detailed) return <p>덱 {left}장 남음{gone > 0 && ` · 소모 ${gone}장`}{caution && ' · ' + caution}</p>;
  return (
    <DeckReader battle={battle} hand={hand} caution={caution} className={`melee-pile${damage > 0 ? ' is-tired' : ''}`}
      label={`덱 ${left}장 남음${caution ? `, ${caution}` : ''} · 카드 보기`}>
      <BattleIcon name="deck" /><b>{left}</b>
      {caution && <em>지침{mayAvoid && '?'} −{damage}</em>}
    </DeckReader>
  );
}

function Energy({ cost, energy }) {
  return (
    <div className="melee-energy" aria-label={`기력 ${energy - cost} 남음`}>
      {Array.from({ length: Math.max(energy, cost) }, (_, i) => (
        <i key={i} className={i < cost ? (i < energy ? 'spent' : 'over') : 'free'} />
      ))}
      <span>기력</span>
    </div>
  );
}

function Result({ result, battle, events, worst, seed, onRestart, onExport, nextStop, onRoute, routeLabel, onReplay, onExit, exitLabel }) {
  const actions = useRef(null);
  useEffect(() => {
    actions.current?.querySelector('.melee-go')?.focus({ preventScroll: true });
  }, []);
  const s = battle.stats;
  const recap = useMemo(() => result === 'lost' ? describeDefeat(worst) : null, [result, worst]);
  return (
    <div className={`melee-result r-${result}`} role="dialog" aria-modal="true" aria-label={result === 'won' ? '승리' : '패배'}>
      <h2>{result === 'won' ? (!s.hits ? '무피격 승리' : onRoute ? '전투 승리' : '관문 돌파') : '쓰러졌다'}</h2>
      {result === 'won' && <WinningExchange events={events} />}
      <p className="melee-end-stats">{[s.turns + '턴', s.parries && '패링 ' + s.parries, s.guards && '막기 ' + s.guards,
        s.evades && '회피 ' + s.evades, s.hits && '피격 ' + s.hits, s.finishers && '일섬 ' + s.finishers].filter(Boolean).join(' · ')}</p>
      {recap && <section className="melee-defeat-recap" aria-label="전투 복기">
        <h3>가장 아팠던 한 합</h3>
        <p><strong>{recap.turn}턴 {recap.number}번째 · {recap.zone}</strong> {recap.label} · 체력 −{recap.lost}</p>
        <p>놓은 방어 · {recap.defence}</p>
        <p>{recap.alternative ? <>그때의 다른 선택 · {recap.alternative}</> : <>다음에 필요한 커버 · {recap.needed}</>}</p>
      </section>}
      {result === 'won' && nextStop && <strong className="melee-next-stop">다음 · {nextStop}</strong>}
      <div className="melee-end-actions" ref={actions}>
        {onRestart && (!onRoute || result === 'lost') && <button type="button" className="melee-go" onClick={onRestart}>다시</button>}
        {onRoute && <button type="button" className={result === 'won' || !onRestart ? 'melee-go' : undefined} onClick={() => onRoute(result === 'won', battle)}>{routeLabel ?? (result === 'won' ? '경로 계속' : onRestart ? '지도로 돌아가기' : '원정 결과 보기')}</button>}
        {!onRoute && onExit && <button type="button" className={!onRestart ? 'melee-go' : undefined} onClick={onExit}>{exitLabel}</button>}
        {onReplay && <button type="button" onClick={onReplay}>다시 보기</button>}
        <button className="melee-log" type="button" title={`기록 저장 · 시드 ${seed}`} onClick={onExport}>
          <BattleIcon name="save" /><span className="battle-caption">기록 저장</span>
        </button>
      </div>
    </div>
  );
}
