import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARCHER, CARD_DEFS, DISTANCES, DISTANCE_LABEL, PROVISIONAL, ZONES,
  analysePlan, commitTurn, createBattle, emptyPlan, evadeOption, fighterFor, finisherOption, landedDamage, moveOption, cardDefOf, piercingGuardDamage, relicCounterBonus, seedFrom, shapeCells,
} from '../engine/index.js';
import { conceptModCost, conceptStatus } from '../engine/concept-play.js';
import { DRAFT_DISCOUNT_NAMES } from '../engine/draft-combos.js';
import { nextDrawPreview } from '../engine/battle.js';
import { nextCoverCost } from '../engine/plan.js';
import { capstoneRule } from '../campaign/tech-trees.js';
import { FOLLOWUP_OPENINGS, followupOption } from '../engine/followups.js';
import DoctrineCel from './DoctrineCel.jsx';
import { compileTurn } from '../stage/timeline.js';
import { HERO_NINE_TRANSITIONS } from '../stage/hero-nine-choreography.js';
import { withApprovedNineCinematic } from '../stage/approved-nine-cinematic.js';
import ApprovedNineCinematic from './ApprovedNineCinematic.jsx';
import { createSound } from '../audio.js';

import { STRATEGIES } from '../engine/bots.js';
import { recommendZone } from '../engine/suggest.js';
import { cardIllustration } from '../art/premiere.js';
import { CardShape } from './Premiere.jsx';
import { OverheadIntent } from './OverheadIntent.jsx';
import { LoadRecovery } from './LoadRecovery.jsx';
import { prologueTitle } from '../campaign/gate-fighter-stories.js';
import { createGatePractice, reviewGatePractice } from '../campaign/gate-prologue.js';
import { GateGuide, GatePracticeResult } from './GateGuide.jsx';
import { placeGuide } from './guide-place.js';
import { dragAnchor, pieceAt, placeAt } from './piece-drag.js';
import { describeDefeat, worstContact } from './defeat-recap.js';
import { planVerdict, zoneForecast } from './zone-forecast.js';
import { FinisherCutIn, useFinisherArt } from './FinisherCutIn.jsx';

const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const START = ['far', 'mid', 'close'].includes(params.get('start')) ? params.get('start') : 'far'; // QA hook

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
function DragVerdict({ battle, analysis, shape, zone }) {
  const cells = zoneForecast(battle.intent, analysis);
  const verdict = planVerdict(battle, analysis, cells);
  const under = shapeCells(shape, zone);
  const why = under.some((z) => cells[z].mitigated) ? `가드로 받으면 관통 한 발당 피해 ${piercingGuardDamage(battle)}`
    : under.some((z) => cells[z].ground && !analysis.evade) ? '바닥 공격은 회피로만 피합니다' : null;
  return <><em className={verdict.hurt ? '' : 'is-safe'}>{verdict.text}</em>{why && <small>{why}</small>}</>;
}

export default function App(props) {
  const [failure, setFailure] = useState(null);
  if (failure) return <LoadRecovery title={failure} resume={props.resume} onBack={props.onExit}
    backLabel={props.practice ? '지도 바로 가기' : props.exitLabel} />;
  return <Battle {...props} onStageFailure={setFailure} />;
}

function Battle({ encounterAssets, onRoute, onExit, onVictory, onDefeat, onStageFailure, expeditionDeck, runMods, retry = true, fighter = 'hero', playerHp, seedInput, auto = false, practice, prepareBattle, nineReview = false, resultRouteLabel, startDistance = START, exitLabel = '지도', initialMuted = false, onMute }) {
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
  const [plan, setPlan] = useState(emptyPlan);
  const [inspectSource, setInspected] = useState(null);
  const largestHit = useRef(null);
  const [selected, setSelected] = useState(null); // source being placed by tap
  const [drag, setDrag] = useState(null); // { source, x, y, zone }
  const [playing, setPlaying] = useState(false);
  const [shownHp, setShownHp] = useState(null);
  const [labels, setLabels] = useState([]);
  const [cutInPhase, setCutInPhase] = useState(null);
  const [approvedNineCue, setApprovedNineCue] = useState(null);
  const [result, setResult] = useState(null);
  const [practiceReport, setPracticeReport] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(initialMuted);
  const [markers, setMarkers] = useState([]);
  const [head, setHead] = useState(null); // the enemy's head on the 1440x810 board (where its intent floats)
  const [guideAt, setGuideAt] = useState(null); // the gate lesson card, kept clear of both heads and the intent bubble
  const frameRef = useRef(null);
  const [portraitOk, setPortraitOk] = useState(false);
  const [tutorial, setTutorial] = useState(true);
  const labelId = useRef(0);
  const rootRef = useRef(null);
  const detachDrag = useRef(null);
  useEffect(() => () => detachDrag.current?.(), []);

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
  const reducedMotion = useMemo(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const finisherArt = useFinisherArt(battle.player.fighter, !reducedMotion && !auto);

  // ---- stage lifecycle -----------------------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    const borrowed = practice?.stage;
    const sound = practice?.sound ?? createSound({ bgm: !auto });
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
          sound: auto ? null : sound, heroArt: FIGHTER_ART[fighterFor(fighter).id], reducedMotion, debugSockets: params.get('sockets') === '1', encounterAssets,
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
    if (c.type === 'approvedNine') setApprovedNineCue(c.frame == null ? null : { frame: c.frame, order: c.order, zone: c.zone });
    else if (c.type === 'hp') setShownHp({ player: c.player, enemy: c.enemy });
    else if (c.type === 'label') {
      const id = ++labelId.current;
      setLabels((l) => [...l.slice(-5), { id, text: c.text, tone: c.tone, x: c.client.x, y: c.client.y }]);
      setTimeout(() => setLabels((l) => l.filter((x) => x.id !== id)), 900);
    } else if (c.type === 'finisherCutIn') {
      if (c.phase === 'focus') setLabels([]);
      setCutInPhase(c.phase);
    } else if (c.type === 'contextLost') onStageFailure('전투 그래픽 연결이 끊겼습니다');
  };

  // keep the overlay in sync with the plan; the card in hand or under the finger is outlined on the body as one piece
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const src = drag?.source ?? selected;
    const kind = battle.cards[src]?.kind;
    const cover = src ? plan.covers.find((c) => c.source === src) : null;
    st.setPlan(analysis, kind && cover ? { zone: cover.zone, shape: CARD_DEFS[kind].shape, extra: cardDefOf(battle, src)?.extraZone } : null);
    st.setMarksHidden(Boolean(practiceReport));
  }, [analysis, plan, drag, selected, battle, ready, practiceReport]);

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
          const c = st.toClient(st.enemyHead());
          const span = st.enemySpan?.();
          const next = { x: (c.x - r.left) / k, y: (c.y - r.top) / k,
            left: span && (st.toClient(span[0]).x - r.left) / k,
            right: span && (st.toClient(span[1]).x - r.left) / k };
          setHead((prev) => (prev && Math.abs(prev.x - next.x) < 0.5 && Math.abs(prev.y - next.y) < 0.5
            && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.right - next.right) < 0.5 ? prev : next));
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
  const kindOf = (src) => battle.cards[src]?.kind;
  const placeCover = useCallback((source, zone) => {
    setPlan((p) => ({ ...p, covers: placeAt(p.covers, source, zone) }));
    soundRef.current?.play('place');
    setSelected(null);
  }, []);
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
  const keyboardCover = (source, event) => { if (event.detail === 0) tapCard(source); };
  const clearPlan = () => { if (detachDrag.current) return; setPlan(emptyPlan()); setSelected(null); setInspected(null); };

  // A card follows the finger and the plan changes live, so the marks on the body and the 3x3 over the enemy's head
  // show what each spot blocks while the finger is still down. From the hand the card's centre sits under the finger;
  // on the body it is picked up by any of its cells and slides with that cell kept under the finger.
  //   before  the card's cover when the gesture began (null if it was not on the body); the covers as they were then
  //           come back whole if the gesture is cancelled or ends off the body, so the CONNECT order cannot change
  //   anchor, grab  (body) the centre and the pressed cell at the start;  jumped: a held card was pressed elsewhere
  //   held    (body) the card was held in hand before the press
  const follow = (source, e, { fromHand = false, before = null, anchor = null, grab = null, jumped = false, held = false }) => {
    const id = e.pointerId;
    const st = stageRef.current;
    const start = { x: e.clientX, y: e.clientY };
    const startCovers = plan.covers;
    const restore = () => setPlan((p) => ({ ...p, covers: startCovers }));
    let moved = false;
    let at = fromHand ? before?.zone ?? null : jumped ? null : anchor; // the zone the card's centre is on now
    let over = fromHand ? null : grab; // the zone under the finger
    const put = (zone) => {
      if (zone === at) return;
      at = zone;
      setPlan((p) => ({ ...p, covers: placeAt(p.covers, source, zone) }));
      if (zone != null) soundRef.current?.play('ui');
    };
    // the card's name and spot float at the finger while it is carried, and over the hero's head once it is on the
    // body, so the label never hides the marks the finger is trying to read
    const show = (x, y) => {
      const head = at != null && st ? st.toClient(st.heroHead()) : null;
      if (!head) { setDrag({ source, x, y, zone: at }); return; }
      // kept inside the screen's sides; a pinned label that has not moved is not set again on every pointermove
      const hx = Math.min(window.innerWidth - 116, Math.max(116, head.x));
      setDrag((d) => (d?.pinned && d.source === source && d.zone === at && d.x === hx && d.y === head.y ? d : { source, x: hx, y: head.y, zone: at, pinned: true }));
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
      if (!fromHand && !moved && !jumped && !held) { // a tap on a placed card picks it up; the next press moves it
        setSelected(source);
        soundRef.current?.play('ui');
        return;
      }
      setSelected(null);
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
    const rawScript = compileTurn(events, {
      reducedMotion, finisherCutIn: !!finisherArt, defenseFlow: !practice,
      exchangeMoves: nineReview && fighter === 'hero' ? HERO_NINE_TRANSITIONS : stageRef.current?.heroArt?.exchangeMoves,
      doctrineArt: !!stageRef.current?.heroArt?.doctrineUrl,
      masteryMotion: stageRef.current?.heroArt?.masteryMotion,
    });
    const script = nineReview && fighter === 'hero'
      ? withApprovedNineCinematic(rawScript, events, { reducedMotion }) : rawScript;
    setApprovedNineCue(null);
    // A resolved expedition outcome is final, even if playback never reaches its result screen.
    if (!practice && state.phase === 'won') onVictory?.(state);
    if (!practice && state.phase === 'lost') onDefeat?.(state);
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
    setBattle(state);
    setPlan(emptyPlan());
    setShownHp(null);
    setCutInPhase(null);
    setApprovedNineCue(null);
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

  const restart = () => {
    const s = expeditionDeck ? seedInput : (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    const b = makeBattle(s);
    largestHit.current = null;
    setInspected(null);
    setSeed(s); setBattle(b); setPlan(emptyPlan()); setResult(null); setShownHp(null);
    setPracticeReport(null);
    setApprovedNineCue(null);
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

  // keyboard: digits 1-9 place the selected card, Enter commits, Escape clears
  useEffect(() => {
    const onKey = (e) => {
      if (practiceReport || detachDrag.current) return; // a card is being dragged: the gesture owns the plan
      if (playing) { if (e.key === ' ' || e.key === 'Escape') stageRef.current?.skip(); return; }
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
  const showPlanningTip = !practice && planning && tutorial && battle.turn === 1 && !ground && !analysis.followup && !battle.pilot?.opening;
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
  const marks = conceptStatus(battle);
  const draftDiscounts = battle.pilot?.draftDiscounts ?? [];
  const displayedCost = (source, def) => {
    if (def.role !== 'mod') return analysis.covers.find((cover) => cover.source === source)?.cost ?? nextCoverCost(analysis, def);
    const placed = analysis.mods.find((mod) => mod.source === source);
    if (placed) return placed.cost;
    return analysis.concept.cinder ? def.cost : conceptModCost(battle, def);
  };

  const toggleMastery = () => {
    if (!canReserveMastery || !planEditable()) return;
    setPlan((p) => p.mastery ? { ...p, mastery: false }
      : { ...p, followup: masterySource, mastery: true, move: false, finisher: false, evade: false });
    soundRef.current?.play('ui');
  };

  // The inspector and the button read the same render's cost and eligibility, including one-use discounts.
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
      loan: battle.cards[uid].loan, disabled: preciseLimit,
      title: preciseLimit ? '정밀 받기는 한 턴에 한 장만 놓을 수 있습니다.' : def.concept ? def.text : undefined,
      onPointerDown: mod ? undefined : (event) => startDrag(uid, event),
      onClick: mod ? () => toggleMod(uid) : (event) => keyboardCover(uid, event) };
  });
  if (move.allowed && (!practice || practice.index > 0)) hand.push({
    source: 'advance', def: { ...CARD_DEFS.advance, name: move.name, text: move.mode === 'chase' ? CARD_DEFS.advance.chaseText : CARD_DEFS.advance.text },
    used: plan.move, toggle: true, onClick: toggleMove, basic: true,
  });
  if (fin.allowed && (!practice || fighter === 'hero')) hand.push({
    source: 'finisher', def: CARD_DEFS.finisher, used: plan.finisher, toggle: true, onClick: toggleFinisher, basic: true, danger: true,
  });
  if (ground) hand.push({
    source: 'evade', def: { ...CARD_DEFS.evade, text: battle.distance === 'close' ? CARD_DEFS.evade.closeText : CARD_DEFS.evade.text },
    used: plan.evade, toggle: true, onClick: toggleEvade, basic: true,
  });
  const inspected = inspectSource && inspectSource === technique
    ? { def: techniqueDef, title: techniqueReason } : hand.find(({ source }) => source === inspectSource);
  const planner = planning && (
    <div className={practice ? 'gate-planner' : `melee-plan${ground ? ' has-evade' : ''}`}>
      <div className="melee-plan-reading">
      {(analysis.move || followup || opening || ward || mastery || marks.length > 0 || draftDiscounts.length > 0) && <div className="melee-followup-forecast">
        <div className="melee-followup-state" role="status">
          {analysis.move && <span className={analysis.moveChance > 0 ? 'is-possible' : ''}>
            {move.name}{analysis.concept.advance === 'far' ? ' · 두 거리 전진' : analysis.concept.advance === 'mid' ? ' · 다음 기력 +1' : ''} · 무피격 패링 {Math.round((analysis.moveChance ?? 0) * 100)}% (예고 기준)
          </span>}
          {followup && <span className={followup.possible ? 'is-possible' : ''}>
            {followup.def.name} · {activation}
            {analysis.concept.reapDamage > 0 && ' · 첫 십자 기력 −1'}
            {analysis.concept.reapDamage > 0 && followup.possible && ` · 적중 피해 +${analysis.concept.reapDamage}`}
          </span>}
          {opening && <span>{opening.text}</span>}
          {draftDiscounts.map((shape) => <span key={shape}>첫 {DRAFT_DISCOUNT_NAMES[shape]} 가드 기력 −1</span>)}
          {marks.map(({ marker, zone }) => <span className="melee-concept-mark" key={marker}>
            {marker} {zone == null ? '준비' : `· ${ZONES[zone].name}`}
          </span>)}
          {ward > 0 && <span>첫 피격 피해 −{ward}</span>}
        </div>
        {mastery && <button type="button" className="melee-mastery" aria-pressed={!!plan.mastery}
          aria-label={`${mastery.name} · 완성기 · ${masteryBlock ?? capstoneRule(mastery)}`}
          aria-disabled={!canReserveMastery} title={masteryBlock ?? capstoneRule(mastery)} onClick={toggleMastery}>
          <strong>{mastery.name}</strong><small>{masteryBlock ?? (plan.mastery ? '예약됨 · 누르면 해제' : '완성기 예약')}</small>
        </button>}
      </div>}
      {inspected && <aside className="melee-card-inspect" aria-label="선택한 카드">
        <strong>{inspected.def.name} · 기력 {inspected.cost ?? inspected.def.cost}</strong> <span>{inspected.title ?? inspected.def.text}</span>
      </aside>}
      </div>
      <div className="melee-hand" role="group" aria-label="손패">
        {hand.map(({ source, def, ...props }) => <Card key={source} fighter={battle.player.fighter} kind={def.kind} def={def}
          onInspect={practice ? undefined : () => setInspected(source)} {...props} />)}
      </div>
      <div className="melee-commit">
        <Energy cost={analysis.cost} energy={battle.energy} />
        {techniqueDef && <TechniqueButton onInspect={practice ? undefined : () => setInspected(technique)} fighter={battle.player.fighter} def={techniqueDef}
          active={plan.followup === technique} reason={techniqueReason} onClick={() => toggleFollowup(technique)} />}
        {battle.fatigue && <DeckPile battle={battle} analysis={analysis} />}
        <button type="button" className="melee-go" disabled={!analysis.valid} onClick={() => commit()}>
          결정
        </button>
        <button type="button" className="melee-clear" onClick={clearPlan} disabled={!plan.covers.length && !plan.mods.length && !plan.move && !plan.finisher && !plan.evade && !plan.followup}>
          되돌리기
        </button>
        {!analysis.valid && <p className="melee-error" role="alert">{analysis.errors[0]}</p>}
      </div>
    </div>
  );

  return (
    <div ref={rootRef} className={`melee-root${practice ? ' is-gate-practice' : ''}${practice?.stage ? ' is-gate-embedded' : ''}${encounterAssets ? ' is-expedition' : ''}${playing ? ' is-playing' : ''}${nineReview ? ' is-nine-review' : ''}${selected ? ' is-armed' : ''}`} data-fighter={battle.player.fighter} data-enemy={battle.enemy.id} data-battle-phase={battle.phase} data-gate-practice={practice ? practice.index + 1 : undefined}
      onPointerDown={() => soundRef.current?.unlock()}>
      <div className="melee-stage" ref={hostRef} onPointerDown={onBodyDown} />
      {nineReview && <ApprovedNineCinematic cue={approvedNineCue} />}
      <div className="melee-frame-wrap">
        <div className="melee-frame" ref={frameRef}>
          <FinisherCutIn art={finisherArt} phase={cutInPhase} speed={speed} />
          <TopBar battle={battle} hp={hp} practice={practice} />
          {planning && <OverheadIntent battle={battle} analysis={analysis} at={head} keepTipClear={showPlanningTip} />}
          {showPlanningTip && (
            <p className="melee-tip">머리 위 9칸 = <b>노리는 곳</b> (흐린 색 약공격 · <b className="is-red-word">진한 빨강</b> 강공격 · 빗금 바닥)<br />카드를 누르면 가장 위험한 곳을 막고, 몸 위에서 끌면 옮깁니다.</p>
          )}
          {!practiceReport && <div className="melee-tools">
            {playing && <button type="button" onClick={() => stageRef.current?.skip()}>넘기기</button>}
            <button type="button" aria-pressed={speed === 2} onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}>×{speed}</button>
            <button type="button" aria-pressed={muted} onClick={() => { setMuted(!muted); onMute?.(!muted); }}>{muted ? '소리 끔' : '소리'}</button>
            {(onExit || (onRoute && !result)) && !playing && <button type="button" onClick={onExit ?? (() => onRoute(false, battle))}>{practice ? '지도 바로 가기' : exitLabel}</button>}
          </div>}
          {!practice && PROVISIONAL && <span className="melee-badge">미리보기 · 가안 수치</span>}
          {!ready && <div className="melee-loading">관문으로 가는 중…</div>}
        </div>
      </div>
      {!practice && planning && <div className="melee-frame melee-planner-frame">{planner}</div>}
      {result && <Result result={result} battle={battle} worst={largestHit.current} seed={seed}
        onRestart={retry ? restart : null} onExport={exportLog} onRoute={onRoute} routeLabel={resultRouteLabel} />}
      {practice && planning && <GateGuide index={practice.index} fighter={fighter} analysis={analysis} at={guideAt} />}
      {practice && planner}
      {practiceReport && <GatePracticeResult index={practice.index} fighter={fighter} report={practiceReport}
        onNext={() => practice.onAdvance(practiceReport.state)} onRetry={restart} onSkip={onExit} />}
      {markers.map((m) => (
        <button key={m.source} type="button" className="melee-marker"
          style={{ left: m.x, top: m.y }} onClick={() => removeCover(m.source)} aria-label={`${ZONES[m.zone].name}의 ${CARD_DEFS[m.kind].name} 빼기`} />
      ))}
      {labels.map((l) => (
        <span key={l.id} className={`melee-label t-${l.tone}`} style={{ left: l.x, top: l.y }}>{l.text}</span>
      ))}
      {drag && (
        <div className={`melee-ghost${drag.pinned ? ' is-pinned' : ''}`} style={{ left: drag.x, top: drag.y }}>
          {cardDefOf(battle, drag.source).name}
          {drag.zone != null && <b>{spotName(CARD_DEFS[kindOf(drag.source)].shape, drag.zone)}</b>}
          {drag.pinned && <DragVerdict battle={battle} analysis={analysis} shape={CARD_DEFS[kindOf(drag.source)].shape} zone={drag.zone} />}
        </div>
      )}
      {!practice && !portraitOk && <div className="melee-rotate"><p>가로로 돌리면 더 크게 보입니다.</p><button type="button" onClick={() => setPortraitOk(true)}>그대로 보기</button></div>}
    </div>
  );
}

function TopBar({ battle, hp, practice }) {
  const d = DISTANCES.indexOf(battle.distance);
  return (
    <div className="melee-top">
      <Hp side="hero" name={fighterFor(battle.player.fighter).name} hp={hp.player} max={battle.player.maxHp} />
      <div className="melee-distance" aria-label={`거리 ${DISTANCE_LABEL[battle.distance]}`}>
        <span className="melee-turn">{practice ? prologueTitle(battle.player.fighter) : `${battle.turn}턴`}</span>
        <ol>
          {DISTANCES.map((k, i) => (
            <li key={k} className={i === d ? 'is-now' : i < d ? 'is-past' : ''}>{DISTANCE_LABEL[k]}</li>
          ))}
        </ol>
        <span className="melee-range-note">
          맞으면 {landedDamage(battle, false)} · 반격 {ARCHER.counter[battle.distance] + relicCounterBonus(battle)}
        </span>
      </div>
      <Hp side="enemy" name={battle.enemy.name} hp={hp.enemy} max={battle.enemy.maxHp} aim={battle.enemy.aim}
        phase={battle.encounter?.tier === 'boss' ? battle.enemy.phase : null} />
    </div>
  );
}

function Hp({ side, name, hp, max, aim, phase }) {
  const [ghost, setGhost] = useState(hp);
  useEffect(() => { const t = setTimeout(() => setGhost(hp), 380); return () => clearTimeout(t); }, [hp]);
  const pct = (v) => `${Math.max(0, (v / max) * 100)}%`;
  return (
    <div className={`melee-hp s-${side}${hp / max < 0.3 ? ' is-low' : ''}`}>
      <div className="melee-hp-name">{name}{phase && <span className="melee-boss-phase">{phase}상</span>}{aim > 0 && <span className="melee-aim">조준 {'●'.repeat(aim)}{'○'.repeat(ARCHER.aimMax - aim)}</span>}</div>
      <div className="melee-hp-bar">
        <i className="ghost" style={{ width: pct(Math.max(hp, ghost)) }} />
        <i className="fill" style={{ width: pct(hp) }} />
        <span>{hp} / {max}</span>
      </div>
    </div>
  );
}

function TechniqueButton({ fighter, def, active, reason, onClick, onInspect }) {
  const icon = cardIllustration(fighter, def.kind);
  return <button type="button" className={`melee-technique k-${def.kind}${def.plus ? ' is-plus' : ''}`}
    aria-pressed={active} aria-disabled={Boolean(reason)} aria-label={`전용기 ${def.name} · 기력 ${def.cost}${reason ? ` · ${reason}` : ''}`}
    onFocus={onInspect} onPointerDown={onInspect}
    title={reason ?? def.text} onClick={reason ? undefined : onClick}>
    {icon ? <img src={icon} alt="" draggable={false} /> : <DoctrineCel fighter={fighter} kind={def.kind} className="melee-technique-cel" />}
    <strong>{def.name}</strong>
    <b>{def.cost}</b>
    <small>{reason ?? '장착 전용기'}</small>
  </button>;
}

function Card({ fighter, kind, def, onInspect, used, selected, onPointerDown, onClick, basic, toggle, danger, disabled, title, loan, cost = def.cost }) {
  const art = cardIllustration(fighter, kind);
  return (
    <button type="button" disabled={disabled} title={title ?? undefined} className={`melee-card k-${kind}${used ? ' is-used' : ''}${selected ? ' is-selected' : ''}${basic ? ' is-basic' : ''}${danger ? ' is-danger' : ''}${def.plus ? ' is-plus' : ''}`}
      onFocus={onInspect}
      onPointerDown={(event) => { onInspect?.(); onPointerDown?.(event); }}
      onClick={onClick} aria-pressed={toggle ? !!used : onPointerDown ? !!selected : undefined}>
      <span className="melee-cost">{cost}</span>
      {loan && <span className="melee-card-loan">대여</span>}
      <strong>{def.name}</strong>
      {art && <img className="melee-card-art" src={art} alt="" draggable={false} />}
      {!art && def.role === 'followup' && <DoctrineCel fighter={fighter} kind={kind} className="melee-card-cel" />}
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
function DeckPile({ battle, analysis }) {
  const left = battle.deck.length;
  const { damage, mayAvoid } = nextDrawPreview(battle, analysis);
  const caution = damage > 0 ? mayAvoid ? `준비 카드 미발동 시 지침 −${damage}` : `다음 턴 지침 −${damage}` : '';
  return (
    <div className={`melee-pile${damage > 0 ? ' is-tired' : ''}`} aria-label={`덱 ${left}장 남음${caution ? `, ${caution}` : ''}`}>
      <b>{left}</b><span>덱</span>
      {caution && <em>{caution}</em>}
    </div>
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

function Result({ result, battle, worst, seed, onRestart, onExport, onRoute, routeLabel }) {
  const s = battle.stats;
  const recap = useMemo(() => result === 'lost' ? describeDefeat(worst) : null, [result, worst]);
  return (
    <div className={`melee-result r-${result}`} role="dialog" aria-label={result === 'won' ? '승리' : '패배'}>
      <h2>{result === 'won' ? (onRoute ? '전투에서 살아남았다' : '관문 돌파') : '쓰러졌다'}</h2>
      <p>{s.turns}턴 · 패링 {s.parries} · 막기 {s.guards} · 피격 {s.hits} · 일섬 {s.finishers}</p>
      {recap && <section className="melee-defeat-recap" aria-label="전투 복기">
        <h3>가장 아팠던 한 합</h3>
        <p><strong>{recap.turn}턴 {recap.number}번째 · {recap.zone}</strong> {recap.label} · 체력 −{recap.lost}</p>
        <p>놓은 방어 · {recap.defence}</p>
        <p>{recap.alternative ? <>그때의 다른 선택 · {recap.alternative}</> : <>다음에 필요한 커버 · {recap.needed}</>}</p>
      </section>}
      <p className="melee-seed">seed {seed}</p>
      <div>
        {onRestart && (!onRoute || result === 'lost') && <button type="button" className="melee-go" onClick={onRestart}>다시</button>}
        {onRoute && <button type="button" className={result === 'won' ? 'melee-go' : undefined} onClick={() => onRoute(result === 'won', battle)}>{routeLabel ?? (result === 'won' ? '경로 계속' : onRestart ? '지도로 돌아가기' : '원정 결과 보기')}</button>}
        <button type="button" onClick={onExport}>기록 저장</button>
      </div>
    </div>
  );
}

