// Melee rebirth preview entry. This route has its own root and styles.
import React, { lazy, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { fighterFor, seedFrom } from './engine/index.js';
import { Roster, Title } from './ui/Premiere.jsx';
import { LoadBoundary } from './ui/LoadRecovery.jsx';
import { EXCHANGE_LENGTHS } from './campaign/exchange-review.js';
import { TECHNIQUE_DRILLS } from './campaign/technique-drills.js';
import { readGatePrologue, saveGatePrologue } from './campaign/gate-prologue.js';
import { readRoute } from './campaign/route.js';
import { readDeckRun } from './campaign/deck-run.js';
import { afterPrologue } from './campaign/entry-route.js';
import './ui/melee.css';
import './ui/campaign.css';

const App = lazy(() => import('./ui/App.jsx'));
const Campaign = lazy(() => import('./ui/Campaign.jsx'));
const Expedition = lazy(() => import('./ui/Expedition.jsx'));
const GateTutorial = lazy(() => import('./ui/GateTutorial.jsx'));
const ExchangeReview = lazy(() => import('./ui/ExchangeReview.jsx'));
const TechniqueDrill = lazy(() => import('./ui/TechniqueDrill.jsx'));
const TitlePlayback = lazy(() => import('./ui/TitlePlayback.jsx'));

const params = new URLSearchParams(window.location.search);
const auto = params.get('autoplay') === '1';
const reviewLength = params.get('exchange') === '9' && params.get('fighter') === 'hero' ? 9
  : EXCHANGE_LENGTHS.find((length) => String(length) === params.get('exchange'));
const ashComparison = params.get('exchange') === 'ash';
const requestedFight = params.get('fight');
const requestedTechnique = params.get('technique');
const duel = ['duel', 'start', 'sockets'].some((key) => params.has(key));
const initialScreen = ashComparison || Object.hasOwn(TECHNIQUE_DRILLS, requestedTechnique) ? 'technique-drill'
  : reviewLength ? 'exchange-review' : params.has('run') ? 'expedition' : requestedFight || params.has('map') ? 'map' : duel ? 'duel' : params.has('tutorial') ? 'tutorial-preview' : 'title';

function seed() {
  const value = params.get('seed');
  if (value) return /^\d+$/.test(value) ? Number(value) >>> 0 : seedFrom(value);
  return (Date.now() ^ (Math.random() * 1e9)) >>> 0;
}

function Entry() {
  const [screen, setScreen] = useState(initialScreen);
  const [fighter, setFighter] = useState(() => fighterFor(params.get('fighter')).id);
  const [initialFight, setInitialFight] = useState(requestedFight);
  const [runSeed, setRunSeed] = useState(seed);
  const [chooseDeck, setChooseDeck] = useState(params.get('run') === 'new');
  const [mapReplay, setMapReplay] = useState(false);
  function leave(next) {
    setInitialFight(null);
    setScreen(next);
  }
  function enterDeckRun() {
    const url = new URL(window.location.href);
    if (url.searchParams.get('run') !== 'new') return;
    url.searchParams.set('run', '1');
    url.searchParams.set('fighter', fighter);
    window.history.replaceState(window.history.state, '', url);
  }
  if (screen === 'title') return <Title onStart={() => setScreen('roster')}>
    <LoadBoundary fallback={<p className="premiere-preview-message" role="status">전투 시연을 불러오지 못했습니다.</p>}>
      <Suspense fallback={<p className="premiere-preview-message" role="status">전투 시연을 불러오는 중…</p>}><TitlePlayback /></Suspense>
    </LoadBoundary>
  </Title>;
  // the deck expedition is the main road: a saved run continues, otherwise a new one opens on the deck choice
  function startExpedition(fresh = !readDeckRun(fighter)) {
    if (!fresh) enterDeckRun();
    setRunSeed(seed());
    setChooseDeck(fresh);
    leave('expedition');
  }
  if (screen === 'roster') {
    const status = readGatePrologue(undefined, fighter);
    const canContinue = Boolean(status) || (fighter === 'hero' && Object.keys(readRoute().victories).length > 0);
    return <Roster fighter={fighterFor(fighter)} onSelect={setFighter} onBack={() => setScreen('title')}
      canContinue={canContinue} savedRun={Boolean(readDeckRun(fighter))} onMap={() => leave('map')}
      onExpedition={() => {
        // skipping the prologue from here counts as a skip, so the roster offers the expedition next time
        if (!status) saveGatePrologue('skipped', undefined, fighter);
        startExpedition();
      }} onPrologue={() => leave('tutorial')} />;
  }
  if (screen === 'tutorial' || screen === 'tutorial-preview') return <GateTutorial fighter={fighter} replay={screen === 'tutorial-preview'}
    exitLabel={screen === 'tutorial' ? '건너뛰고 원정' : '지도'}
    onMap={(status) => (afterPrologue(status, screen) === 'expedition' ? startExpedition() : leave('map'))} />;
  if (screen === 'exchange-review') return <ExchangeReview length={reviewLength} fighter={fighterFor(params.get('fighter') ?? 'ines').id} initialRiposte={params.get('riposte')} />;
  if (screen === 'technique-drill') return <TechniqueDrill ash={ashComparison} kind={requestedTechnique} lane={params.get('branch')} />;
  if (screen === 'duel') return <App fighter={fighter} auto={auto} onExit={() => leave('map')} />;
  if (screen === 'expedition') return <Expedition fighter={fighter} seed={runSeed} auto={auto} chooseDeck={chooseDeck}
    onEnter={enterDeckRun} onMap={() => leave('roster')} />;
  return <>
    <div hidden={mapReplay}>
      <Campaign fighter={fighter} initialFight={initialFight} auto={auto}
        onDuel={() => leave('duel')} onRoster={() => leave('roster')} onTutorial={() => setMapReplay(true)}
        onExpedition={startExpedition} />
    </div>
    {mapReplay && <GateTutorial fighter={fighter} onMap={() => setMapReplay(false)} />}
  </>;
}

createRoot(document.getElementById('melee-root')).render(
  <LoadBoundary><Suspense fallback={null}><Entry /></Suspense></LoadBoundary>,
);
