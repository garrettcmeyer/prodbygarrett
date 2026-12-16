/**
 * The one player behind every preview on the music page.
 *
 * There is a single audio element, so starting a second preview stops the
 * first: two can never play over each other. Each row asks this for what is
 * playing, and is told the position many times a second while its own track
 * plays, without the page re-rendering for it.
 */

export interface PlayerTrack {
  /** Unique on the page: the release and the track. */
  key: string;
  src: string;
  title: string;
  artist: string;
  /** The cover, for the phone's lock screen and the like. */
  artwork?: string;
}

export interface PlayerState {
  /** The track that is loaded, playing or paused. */
  key: string | null;
  playing: boolean;
  /** The track whose file would not play, until something else is tried. */
  failed: string | null;
}

/** Called with the position and the length, both in seconds, and whether sound is coming out. */
type Watcher = (seconds: number, total: number, playing: boolean) => void;

const IDLE: PlayerState = { key: null, playing: false, failed: null };

class PreviewPlayer {
  private audio: HTMLAudioElement | null = null;
  private current: PlayerTrack | null = null;
  private state: PlayerState = IDLE;
  private listeners = new Set<() => void>();
  private watchers = new Map<string, Set<Watcher>>();
  private frame: number | null = null;
  /** Where to start once a newly loaded file says how long it is. */
  private startAt = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): PlayerState => this.state;
  getServerState = (): PlayerState => IDLE;

  /** Follow one track's position. The watcher is told where things stand straight away. */
  watch(key: string, watcher: Watcher): () => void {
    let set = this.watchers.get(key);
    if (!set) {
      set = new Set();
      this.watchers.set(key, set);
    }
    set.add(watcher);
    if (this.current?.key === key && this.audio) watcher(this.audio.currentTime, this.total(), !this.audio.paused);
    return () => {
      set.delete(watcher);
    };
  }

  /** Play this track, or pause it if it is the one playing. */
  toggle(track: PlayerTrack): void {
    const audio = this.element();
    if (this.current?.key !== track.key || this.state.failed) {
      this.load(track, 0);
    } else if (audio.paused) {
      this.start();
    } else {
      audio.pause();
    }
  }

  /** Play this track from a point in it, given in seconds. */
  seek(track: PlayerTrack, seconds: number): void {
    const audio = this.element();
    if (this.current?.key !== track.key || this.state.failed) {
      this.load(track, Math.max(0, seconds));
      return;
    }
    const total = this.total();
    audio.currentTime = Math.max(0, total > 0 ? Math.min(seconds, total - 0.05) : seconds);
    this.tell();
    if (audio.paused) this.start();
  }

  /** Stop whatever is playing. Called when the page is left. */
  stop(): void {
    this.audio?.pause();
  }

  private element(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const audio = new Audio();
    audio.preload = 'auto';

    audio.addEventListener('loadedmetadata', () => {
      if (this.startAt > 0) audio.currentTime = Math.min(this.startAt, Math.max(0, audio.duration - 0.05));
      this.startAt = 0;
      this.tell();
    });
    audio.addEventListener('play', () => {
      this.set({ playing: true });
      this.follow();
    });
    audio.addEventListener('pause', () => {
      this.set({ playing: false });
      this.rest();
    });
    audio.addEventListener('ended', () => {
      // Back to the start, ready to be played again.
      audio.currentTime = 0;
      this.set({ playing: false });
      this.rest();
    });
    audio.addEventListener('error', () => {
      if (!this.current) return;
      this.set({ playing: false, failed: this.current.key });
      this.rest();
    });

    this.audio = audio;
    return audio;
  }

  private load(track: PlayerTrack, from: number): void {
    const audio = this.element();
    const previous = this.current;
    this.current = track;
    this.startAt = from;
    this.state = { key: track.key, playing: false, failed: null };
    audio.src = track.src;
    this.publish();
    // The row that was playing goes back to its start.
    if (previous && previous.key !== track.key) this.notify(previous.key, 0, 0, false);
    this.start();
  }

  private start(): void {
    const audio = this.element();
    const track = this.current;
    if (track && typeof navigator !== 'undefined' && 'mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: track.artwork ? [{ src: track.artwork }] : [],
      });
    }
    audio.play().catch((error: unknown) => {
      // A newer play or pause took over, or the browser wants a tap first.
      // Neither means the file is bad; a bad file reports itself above.
      const name = (error as { name?: string } | null)?.name;
      if (name !== 'AbortError' && name !== 'NotAllowedError' && this.current === track && track) {
        this.set({ playing: false, failed: track.key });
      }
    });
  }

  private total(): number {
    const duration = this.audio?.duration ?? 0;
    return Number.isFinite(duration) ? duration : 0;
  }

  private set(change: Partial<PlayerState>): void {
    const next = { ...this.state, ...change };
    if (next.key === this.state.key && next.playing === this.state.playing && next.failed === this.state.failed) return;
    this.state = next;
    this.publish();
  }

  private publish(): void {
    this.listeners.forEach((listener) => listener());
  }

  private notify(key: string, seconds: number, total: number, playing: boolean): void {
    this.watchers.get(key)?.forEach((watcher) => watcher(seconds, total, playing));
  }

  private tell(): void {
    if (!this.current || !this.audio) return;
    this.notify(this.current.key, this.audio.currentTime, this.total(), !this.audio.paused);
  }

  /** Report the position on every frame while something plays. */
  private follow(): void {
    if (this.frame !== null) return;
    const step = () => {
      this.tell();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private rest(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.tell();
  }
}

/** Shared by everything on the page. */
export const player = new PreviewPlayer();
