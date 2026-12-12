import React from 'react';
import approvedAtlas from '../../../assets/melee/final-nine/approved-nine-atlas.webp';
import { ZONES } from '../engine/zones.js';
import './approved-nine-cinematic.css';

// The author's approved full-scene storyboard is an earned cinematic cut.
// It is deliberately not mislabeled as a transparent animation atlas or a
// physics-simulated weapon sprite. All nine actual engine contacts must occur.
export default function ApprovedNineCinematic({ cue }) {
  if (!cue || !Number.isInteger(cue.frame) || cue.frame < 0 || cue.frame > 15) return null;
  const frame = cue.frame;
  const x = (frame % 4) * 100 / 3;
  const y = Math.floor(frame / 4) * 100 / 3;
  const count = Math.max(0, Math.min(9, cue.order ?? 0));
  const zoneName = Number.isInteger(cue.zone) ? ZONES[cue.zone]?.name : null;
  return <div className="melee-approved-nine" data-testid="melee-approved-nine-cinematic"
    data-frame={frame} data-contact-count={count}
    style={{ backgroundImage: `url("${approvedAtlas}")`,
      backgroundPosition: `${x}% ${y}%` }} aria-label="실제 아홉 공격의 방어 판정에 맞춘 검무 연출">
    <div className="melee-approved-nine-meter" aria-hidden="true">
      <span>9ZONE · {count}/9 {zoneName ? `· ${zoneName}` : ''}</span>
      <div className="melee-approved-nine-pips">
        {Array.from({ length: 9 }, (_, index) =>
          <i key={index} className={index < count ? 'caught' : ''}/>)}
      </div>
    </div>
  </div>;
}
