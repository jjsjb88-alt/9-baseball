import React, { useEffect, useState } from 'react';
import { loadEncounter } from '../art/encounter-assets.js';
import {
  buildExchangeReview, EXCHANGE_LENGTHS, EXCHANGE_REVIEW_DECK, RIPOSTE_REVIEW_DECK, RIPOSTE_REVIEWS,
  NINE_ZONE_REVIEW_DECK, NINE_ZONE_REVIEW_LENGTH, NINE_ZONE_REVIEW_ENERGY, prepareNineZoneReview,
} from '../campaign/exchange-review.js';
import { ZONES } from '../engine/zones.js';
import App from './App.jsx';

export default function ExchangeReview({ length: initialLength, fighter, initialRiposte }) {
  const [length, setLength] = useState(initialLength);
  const [distance, setDistance] = useState('mid');
  const [riposte, setRiposte] = useState(() => fighter === 'ines' ? RIPOSTE_REVIEWS.find(({ id }) => id === initialRiposte) ?? null : null);
  const [nineMode, setNineMode] = useState('complete');
  const [assets, setAssets] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [fight, setFight] = useState(false);
  useEffect(() => {
    let active = true;
    loadEncounter('ASH-E02', 'grave').then((value) => {
      if (active) setAssets(value);
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => { active = false; };
  }, []);

  const nine = fighter === 'hero' && length === NINE_ZONE_REVIEW_LENGTH;
  const complete = nine && nineMode === 'complete';
  const lengths = fighter === 'hero' ? [...EXCHANGE_LENGTHS, NINE_ZONE_REVIEW_LENGTH] : EXCHANGE_LENGTHS;
  if (fight && assets) {
    return <App encounterAssets={{ ...assets, encounter: buildExchangeReview(assets.encounter, length, riposte ?? undefined) }}
      fighter={fighter} startDistance={nine || riposte ? 'close' : distance} seedInput={18}
      expeditionDeck={riposte ? RIPOSTE_REVIEW_DECK : complete ? NINE_ZONE_REVIEW_DECK : EXCHANGE_REVIEW_DECK}
      prepareBattle={complete ? prepareNineZoneReview : undefined} nineReview={nine}
      runMods={riposte ? { techniqueIndex: RIPOSTE_REVIEW_DECK.indexOf('crossRiposte+') } : undefined}
      onExit={() => setFight(false)} exitLabel="검수 선택" />;
  }
  return <main className="melee-campaign campaign-expedition exchange-review">
    <section className="campaign-expedition-panel">
      <p className="campaign-kicker">동작 검수</p>
      <h1>연속 방어</h1>
      {nine ? <p>검은 검사 9존 실전 검수: 적이 머리·어깨·팔·가슴·복부·다리를 각각 한 번씩 총 9발 공격합니다. 실제 카드가 막지 못하면 피해를 받으며, 사전에 재생되는 필살기 영상이 아닙니다.</p>
        : riposte ? <p>정밀 받기는 가슴, 실 잇기는 {ZONES[riposte.thread].name}, 보조 받기는 {ZONES[riposte.assist].name}에 순서대로 놓으세요. 엇칼 반격+를 예약하고 결정하세요.</p>
        : <p>몸통 중앙에 커트 가드, 아래 가운데에 정밀 받기를 놓으면 연속 방어를 시험할 수 있습니다.</p>}
      <div className="campaign-header-actions" role="group" aria-label="연사 길이">
        {lengths.map((count) => <button key={count} type="button" aria-pressed={length === count}
          onClick={() => setLength(count)}>{count}타</button>)}
      </div>
      {nine && <div className="campaign-header-actions" role="group" aria-label="9존 연습 덱 비교">
        <button type="button" aria-pressed={nineMode === 'basic'} onClick={() => setNineMode('basic')}>기본 덱 · 기력 3</button>
        <button type="button" aria-pressed={nineMode === 'complete'} onClick={() => setNineMode('complete')}>검수용 완성 덱 · 기력 {NINE_ZONE_REVIEW_ENERGY}</button>
      </div>}
      {nine && <p>{complete
        ? '위·가운데·아래 줄에 단련 넓은 가드 3장을 각각 놓으세요(총 기력 6). 아홉 발 모두 가드/패링으로 처리하는지 실제 판정으로 확인합니다.'
        : '기본 덱과 기력 3으로는 같은 아홉 발을 전부 안전하게 막기 어렵습니다. 같은 시드·공격 순서로 어느 부위가 뚫리는지 확인하세요.'}
        이 9발 연습과 기력 6은 현행 원정에서 획득했다고 가정하지 않는 검수용 세팅입니다.</p>}
      {fighter === 'ines' && <div className="campaign-header-actions" role="group" aria-label="덱 연습">
        <button type="button" aria-pressed={!riposte} onClick={() => setRiposte(null)}>기본 카드</button>
        {RIPOSTE_REVIEWS.map((option) => <button key={option.id} type="button" aria-pressed={riposte === option}
          onClick={() => setRiposte(option)}>{option.name}</button>)}
      </div>}
      {!riposte && !nine && <div className="campaign-header-actions" role="group" aria-label="전투 거리">
        <button type="button" aria-pressed={distance === 'mid'} onClick={() => setDistance('mid')}>중거리 · 투사체</button>
        <button type="button" aria-pressed={distance === 'close'} onClick={() => setDistance('close')}>밀착 · 반격</button>
      </div>}
      <div className="campaign-header-actions">
        {loadError && <p role="alert">검수 전투를 불러오지 못했습니다.</p>}
        <button type="button" disabled={!assets} onClick={() => setFight(true)}>싸운다</button>
      </div>
    </section>
  </main>;
}
