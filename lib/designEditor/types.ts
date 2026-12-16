import type { ArchiveEntry } from '../designArchive';
import type { Capability } from '../designProjects';
import type { DesignData } from '../designSchema';

/**
 * What the edit page and the routes behind it say to each other. Types only:
 * nothing here runs, so both sides can import it.
 */

export interface NewProjectFields {
  title: string;
  client: string;
  discipline?: string;
  year?: number;
  capabilities?: Capability[];
}

/** What comes with an uploaded file. */
export interface UploadDetails {
  /** The file's name on the disk it came from. */
  name: string;
  title?: string;
  /**
   * The size the browser draws the file at, when the browser could read it.
   * It settles one thing only: a photo that is stored on its side.
   */
  shown?: { width: number; height: number };
  /** An existing project to add to. */
  projectId?: string;
  /** Or the project to start with this file. */
  newProject?: NewProjectFields;
}

export interface UploadResult {
  data: DesignData;
  /** Goes up with every saved change. See store.ts. */
  revision: number;
  projectId: string;
  pieceId: string;
  /** Anything done to the file that the person should know about. */
  notes: string[];
}

/** `null` clears a value, so the piece goes back to what its project says. */
export interface PiecePatch {
  title?: string;
  discipline?: string | null;
  capabilities?: Capability[] | null;
  mat?: string | null;
  focus?: string | null;
  previewStart?: number | null;
}

export interface ProjectPatch {
  title?: string;
  client?: string;
  discipline?: string;
  description?: string;
  year?: number | null;
  capabilities?: Capability[];
  role?: string | null;
  tools?: string[];
}

export type EditOp =
  | { op: 'arrange'; archive: ArchiveEntry[] }
  | { op: 'updatePiece'; id: string; patch: PiecePatch }
  | { op: 'updateProject'; id: string; patch: ProjectPatch }
  | { op: 'removePiece'; id: string }
  | { op: 'removeProject'; id: string };

export interface OpResult {
  data: DesignData;
  /** Goes up with every saved change. See store.ts. */
  revision: number;
  /** Where files went, when the change moved any. */
  moved?: string[];
}
