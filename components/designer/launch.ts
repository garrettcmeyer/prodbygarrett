import type { DesignPiece } from '@/lib/designProjects';

/**
 * The opening transition of the project view: the thumbnail that was clicked
 * grows into the piece the view opens on.
 *
 * It is done with one stand-in image rather than a layout animation. The
 * stand-in is drawn at the size and place the piece will have in the view,
 * then transformed and clipped back so that its first frame sits exactly over
 * the thumbnail. Undoing the transform and the clip is the whole animation,
 * so it never distorts and never touches the layout of either page.
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Launch {
  pieceId: string;
  /** The thumbnail itself, hidden while its stand-in is in the air. */
  img: HTMLImageElement;
  /** The file the thumbnail is already showing, so nothing has to load. */
  src: string;
  /** Where the whole image sits on screen, including what the tile crops away. */
  image: Box;
  /** The part of it that can actually be seen. */
  visible: Box;
}

export interface Flight {
  /** Where the piece lands: the stand-in is laid out here. */
  frame: { left: number; top: number; width: number; height: number };
  /** Offset and scale that put the stand-in back over the thumbnail. */
  x: number;
  y: number;
  scale: number;
  /** clip-path that hides what the thumbnail did not show. */
  clipPath: string;
}

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right - x > 1 && bottom - y > 1 ? { x, y, width: right - x, height: bottom - y } : null;
}

/** The part of the window that page content shows through: below the fixed nav. */
function stage(): Box {
  const nav = document.querySelector('nav');
  const bar = nav?.getBoundingClientRect();
  const top =
    nav && bar && bar.top <= 0 && getComputedStyle(nav).position === 'fixed'
      ? Math.max(0, bar.bottom)
      : 0;
  return { x: 0, y: top, width: window.innerWidth, height: window.innerHeight - top };
}

/**
 * Read the starting point from the element that opened the view. Returns null
 * whenever there is no loaded thumbnail to grow from (a video tile, a text
 * link, an image still on its way), in which case the view simply fades in.
 */
export function measureLaunch(origin: HTMLElement, piece: DesignPiece): Launch | null {
  if (piece.type !== 'image') return null;
  const img = origin.querySelector('img');
  if (!img || !img.complete || img.naturalWidth === 0 || !img.currentSrc) return null;

  const box = img.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return null;

  // Work out where the browser drew the image inside its box.
  const style = getComputedStyle(img);
  const aspect = piece.width / piece.height;
  const wider = aspect > box.width / box.height;
  const matchWidth = style.objectFit === 'contain' ? wider : !wider;
  const width = matchWidth ? box.width : box.height * aspect;
  const height = width / aspect;
  const [px, py] = style.objectPosition
    .split(' ')
    .map((value) => (value.endsWith('%') ? parseFloat(value) / 100 : 0.5));
  const image: Box = {
    x: box.left + (box.width - width) * (px ?? 0.5),
    y: box.top + (box.height - height) * (py ?? 0.5),
    width,
    height,
  };

  const shown = intersect(image, { x: box.left, y: box.top, width: box.width, height: box.height });
  const visible = shown && intersect(shown, stage());
  if (!visible) return null;

  return { pieceId: piece.id, img, src: img.currentSrc, image, visible };
}

/** How to get from the thumbnail to `frame`, the place the piece lands. */
export function planFlight(launch: Launch, frame: DOMRect): Flight | null {
  if (frame.width < 1 || frame.height < 1) return null;
  const { image, visible } = launch;
  const percent = (part: number, whole: number) =>
    `${Math.max(0, (part / whole) * 100).toFixed(3)}%`;

  return {
    frame: { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
    x: image.x - frame.left,
    y: image.y - frame.top,
    scale: image.width / frame.width,
    clipPath: `inset(${[
      percent(visible.y - image.y, image.height),
      percent(image.x + image.width - (visible.x + visible.width), image.width),
      percent(image.y + image.height - (visible.y + visible.height), image.height),
      percent(visible.x - image.x, image.width),
    ].join(' ')})`,
  };
}
