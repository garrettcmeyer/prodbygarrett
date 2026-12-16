import { decodeWave } from '@/lib/musicSchema';

/**
 * Drawing a cut's shape as a row of bars.
 *
 * The data holds the level of each moment as a share of the loudest one. A
 * finished song is loud nearly all the way through, so drawn as it is every
 * bar would be almost the same height; the curve below spreads the levels out
 * so the quieter beats read as quieter.
 */

/** The share of each step that is bar. The rest is the gap beside it. */
const BAR = 0.6;

function heightOf(level: number): number {
  return 6 + 94 * Math.pow(level, 2.4);
}

/** The levels brought down to `count` steps, each the average of the ones it covers. */
function resample(levels: number[], count: number): number[] {
  if (levels.length === 0) return new Array(count).fill(0);
  const out: number[] = [];
  for (let step = 0; step < count; step++) {
    const from = Math.floor((step * levels.length) / count);
    const to = Math.max(from + 1, Math.floor(((step + 1) * levels.length) / count));
    let sum = 0;
    for (let at = from; at < to; at++) sum += levels[Math.min(at, levels.length - 1)];
    out.push(sum / (to - from));
  }
  return out;
}

const tidy = (value: number) => String(Math.round(value * 100) / 100);

/**
 * The outline of `bars` bars for an SVG whose view box is `bars` wide and 100
 * tall, each bar centred on the middle line.
 */
export function barsPath(wave: string, bars: number): string {
  return resample(decodeWave(wave), bars)
    .map((level, index) => {
      const height = heightOf(level);
      return `M${tidy(index + (1 - BAR) / 2)} ${tidy((100 - height) / 2)}h${BAR}v${tidy(height)}h-${BAR}z`;
    })
    .join('');
}
