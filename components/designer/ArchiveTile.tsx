'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useReducedMotion } from 'framer-motion';
import type { PortfolioPiece } from '@/lib/designProjects';
import styles from './archive.module.css';

/** Called with the piece and the element that was activated. */
export type OpenPiece = (entry: PortfolioPiece, origin: HTMLElement) => void;

interface ArchiveTileProps {
  entry: PortfolioPiece;
  /** `sizes` for the image, matched to how wide the tile is drawn. */
  sizes: string;
  onOpen: OpenPiece;
  /**
   * What the corner label says. `archive` gives client, discipline and
   * project; `piece` names the piece itself, for places where the project is
   * already obvious; `none` leaves it out, for a tile with a caption of its own.
   */
  label?: 'archive' | 'piece' | 'none';
  /** Accessible name, when the label does not already say what the tile opens. */
  name?: string;
  /** Keep the label visible instead of showing it on hover or focus. */
  labelled?: boolean;
  /** Load the image ahead of the rest. For tiles above the fold. */
  priority?: boolean;
  /** Hold video tiles on their poster, e.g. while the project view covers them. */
  motionPaused?: boolean;
  className?: string;
  style?: CSSProperties;
}

export default function ArchiveTile({
  entry,
  sizes,
  onOpen,
  label = 'archive',
  name,
  labelled = false,
  priority = false,
  motionPaused = false,
  className,
  style,
}: ArchiveTileProps) {
  const { piece, project } = entry;
  const still = piece.type === 'video' ? piece.poster : piece.src;
  const tone = piece.mat ?? piece.tone;

  return (
    <button
      type="button"
      className={[styles.tile, className].filter(Boolean).join(' ')}
      style={{ ...style, ['--tone' as string]: tone }}
      data-labelled={labelled || undefined}
      data-piece={piece.id}
      aria-label={name}
      onClick={(event) => onOpen(entry, event.currentTarget)}
    >
      <span className={styles.media}>
        {piece.mat ? (
          <span className={styles.mat}>
            <Image src={still} alt={piece.title} fill sizes={sizes} priority={priority} className={styles.matted} />
          </span>
        ) : (
          <Image
            src={still}
            alt={piece.title}
            fill
            sizes={sizes}
            priority={priority}
            className={styles.cover}
            style={piece.focus ? { objectPosition: piece.focus } : undefined}
          />
        )}
        {piece.type === 'video' && (
          <TileVideo
            src={piece.preview ?? piece.src}
            start={piece.previewStart}
            paused={motionPaused}
          />
        )}
      </span>

      {label !== 'none' && (
        <span className={styles.label}>
          {label === 'archive' ? (
            <>
              <span className={styles.labelLead}>{entry.client}</span>
              <span className={styles.labelRest}>
                {[entry.discipline, project.title].filter(Boolean).join(', ')}
              </span>
            </>
          ) : (
            <span className={styles.labelLead}>{piece.title}</span>
          )}
        </span>
      )}
    </button>
  );
}

/**
 * A muted, looping video for a tile. The file is not requested until the tile
 * is close to the viewport, and it only plays while the tile is on screen.
 * There is no play button: the poster underneath shows until frames arrive.
 */
function TileVideo({ src, start, paused }: { src: string; start?: number; paused: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const reduceMotion = useReducedMotion();
  const [near, setNear] = useState(false);
  const [visible, setVisible] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;

    // Start loading a little before the tile scrolls in.
    const nearObserver = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          nearObserver.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    // Play only once a fair share of the tile is actually visible.
    const visibleObserver = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.25),
      { threshold: [0, 0.25, 0.5] }
    );

    nearObserver.observe(video);
    visibleObserver.observe(video);
    return () => {
      nearObserver.disconnect();
      visibleObserver.disconnect();
    };
  }, []);

  const shouldPlay = near && visible && !paused && !reduceMotion;

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (shouldPlay) {
      // React does not reliably reflect `muted` as an attribute, and browsers
      // refuse to autoplay anything they do not see as muted.
      video.muted = true;
      video.play().catch(() => {
        // Autoplay was refused. The poster stays, which is fine.
      });
    } else {
      video.pause();
    }
  }, [shouldPlay]);

  // Uncover the video once it is showing the frame it should open on.
  const reveal = () => {
    const video = ref.current;
    if (video && !video.seeking && !video.paused) setPlaying(true);
  };

  // People who ask for less motion get the poster and nothing else: the
  // element stays (so server and client markup agree) but never gets a source.
  return (
    <video
      ref={ref}
      className={styles.video}
      src={near && !reduceMotion ? src : undefined}
      preload="none"
      muted
      loop
      playsInline
      disablePictureInPicture
      aria-hidden="true"
      tabIndex={-1}
      data-playing={playing || undefined}
      onLoadedMetadata={(event) => {
        // Open on a later moment of the loop; it still wraps round to the start.
        if (start) event.currentTarget.currentTime = start;
      }}
      onPlaying={reveal}
      onSeeked={reveal}
    />
  );
}
