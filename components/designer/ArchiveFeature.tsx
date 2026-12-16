'use client';

import type { CSSProperties } from 'react';
import type { ArchiveFeature as ArchiveFeatureData } from '@/lib/designArchive';
import { getPortfolioPiece, type PortfolioPiece } from '@/lib/designProjects';
import ArchiveTile, { type OpenPiece } from './ArchiveTile';
import styles from './archive.module.css';

interface ArchiveFeatureProps {
  feature: ArchiveFeatureData;
  onOpen: OpenPiece;
  labelled: boolean;
  className?: string;
  style?: CSSProperties;
}

// How wide each kind of tile is drawn, for the images' `sizes`.
const HERO_SIZES =
  '(min-width: 1760px) 470px, (min-width: 1360px) 27vw, (min-width: 840px) 24vw, (min-width: 560px) 39vw, 100vw';
const FRAME_SIZES =
  '(min-width: 1760px) 225px, (min-width: 1360px) 13vw, (min-width: 840px) 12vw, (min-width: 560px) 19vw, 32vw';

function resolve(ids: string[]): PortfolioPiece[] {
  return ids.flatMap((id) => {
    const entry = getPortfolioPiece(id);
    return entry ? [entry] : [];
  });
}

/**
 * The flagship feature: a full-width section that interrupts the archive and
 * reads as a small site of its own. A title, a link that opens the whole
 * campaign, and one sheet of it: the opening image and the six frames that
 * follow. The stylesheet arranges those three parts for each width so the
 * section stays shorter than a screen.
 */
export default function ArchiveFeature({
  feature,
  onOpen,
  labelled,
  className,
  style,
}: ArchiveFeatureProps) {
  const [hero] = resolve([feature.hero]);
  const frames = resolve(feature.frames);
  if (!hero) return null;

  const titleId = `${feature.id}-title`;

  return (
    <section
      className={[styles.feature, styles.onDark, className].filter(Boolean).join(' ')}
      style={style}
      aria-labelledby={titleId}
    >
      <div className={styles.featureInner}>
        <div className={styles.spread}>
          <header className={styles.featureHead}>
            <h2
              id={titleId}
              className="text-[length:clamp(2rem,4.4cqw,4rem)] font-medium leading-[0.95] tracking-[-0.04em] text-white"
            >
              {feature.client}
            </h2>
            <p className="mt-3 text-[length:clamp(1rem,1.35cqw,1.3rem)] leading-tight tracking-[-0.015em] text-neutral-400">
              {feature.title}
            </p>
          </header>

          <div className={styles.featureBody}>
            <button
              type="button"
              onClick={(event) => onOpen(hero, event.currentTarget)}
              className="text-[15px] text-white underline decoration-neutral-500 decoration-1 underline-offset-[6px] transition-colors hover:decoration-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              See the whole campaign
            </button>
          </div>

          <div className={styles.sheet}>
            <ArchiveTile
              entry={hero}
              sizes={HERO_SIZES}
              onOpen={onOpen}
              label="piece"
              labelled={labelled}
              className={`${styles.square} ${styles.hero}`}
            />
            {frames.map((entry) => (
              <ArchiveTile
                key={entry.piece.id}
                entry={entry}
                sizes={FRAME_SIZES}
                onOpen={onOpen}
                label="piece"
                labelled={labelled}
                className={styles.square}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
