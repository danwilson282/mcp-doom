import { describe, expect, it } from '@jest/globals';
import { Random, type RandomState } from './random';

/**
 * Lesson 07's observable outcome: the first 16 P_Random values, then a
 * snapshot, 16 more, a restore, and the same 16 again. Cosmetic M_Random
 * rolls in between show they don't disturb the sim stream.
 */

function row(label: string, values: number[]): string {
  return `${label.padEnd(18)} ${values.map((v) => String(v).padStart(3)).join(' ')}`;
}

function stateText({ prndindex, rndindex }: RandomState): string {
  return `prndindex ${prndindex}, rndindex ${rndindex}`;
}

function sixteen(rng: Random): number[] {
  return Array.from({ length: 16 }, () => rng.pRandom());
}

function table(): string {
  const rng = new Random();
  rng.clear();
  const lines = [row('P_Random 1-16', sixteen(rng))];

  // A burst of cosmetic rolls (a screen melt, say) between sim rolls.
  for (let i = 0; i < 100; i++) rng.mRandom();

  const snap = rng.state;
  lines.push(`snapshot           ${stateText(snap)}`);
  lines.push(row('P_Random 17-32', sixteen(rng)));
  lines.push(`after              ${stateText(rng.state)}`);

  rng.state = snap;
  lines.push(`restored           ${stateText(rng.state)}`);
  lines.push(row('P_Random 17-32', sixteen(rng)));
  return lines.join('\n');
}

describe('P_Random snapshot and replay (observable outcome)', () => {
  it('prints 16 values, snapshots, and replays the next 16 exactly', () => {
    const out = table();
    console.log(`Lesson 07: the deterministic RNG table\n${out}`);

    expect(out).toBe(
      [
        'P_Random 1-16        8 109 220 222 241 149 107  75 248 254 140  16  66  74  21 211',
        'snapshot           prndindex 16, rndindex 100',
        'P_Random 17-32      47  80 242 154  27 205 128 161  89  77  36  95 110  85  48 212',
        'after              prndindex 32, rndindex 100',
        'restored           prndindex 16, rndindex 100',
        'P_Random 17-32      47  80 242 154  27 205 128 161  89  77  36  95 110  85  48 212',
      ].join('\n'),
    );
  });
});
