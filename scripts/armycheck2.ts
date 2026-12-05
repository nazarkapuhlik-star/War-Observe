import { Terrain } from '../src/battle/terrain';
import { Army } from '../src/battle/army';

for (const seed of [1, 2, 3]) {
  const terrain = new Terrain({ seed, variant: seed % 5 });
  const army = new Army({ countA: 1000, countB: 1000, terrain, seed: seed * 7 });
  const report: string[] = [];
  for (let phase = 0; phase < 6; phase++) {
    for (let i = 0; i < 600; i++) army.update(1 / 60, phase * 10 + i / 60);
    // center of mass per team + state distribution
    let ax = 0, az = 0, nA = 0, bx = 0, bz = 0, nB = 0, fighting = 0, advancing = 0, deathByTeamA = 0;
    for (const u of army.units) {
      if (u.team === 0) { ax += u.x; az += u.z; nA++; if (u.state === 'fight') fighting++; if (u.state === 'advance') advancing++; }
      else { bx += u.x; bz += u.z; nB++; }
    }
    report.push(`p${phase} A=${nA}(fight${Math.round(fighting/nA*100)}% adv${Math.round(advancing/nA*100)}%) B=${nB} dz=${((bz/Math.max(1,nB)) - (az/Math.max(1,nA))).toFixed(1)}`);
  }
  console.log('seed', seed, '\n  ' + report.join('\n  '));
}
