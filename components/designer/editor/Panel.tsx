'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import type { TileShape } from '@/lib/archiveLayout';
import { archiveFilters } from '@/lib/designArchive';
import type { Capability, DesignProject } from '@/lib/designProjects';
import type { DesignData } from '@/lib/designSchema';
import type { PiecePatch, ProjectPatch } from '@/lib/designEditor/types';
import { Checks, Choices, TextButton, TextField } from './fields';
import { capabilitiesOf, isFeatured, stillOf, type Located, type Step } from './model';

const FILTER_OPTIONS = archiveFilters.flatMap((option) =>
  option.value === 'all' ? [] : [{ value: option.value as Capability, label: option.label }]
);

/** Each tile size with its footprint in columns and rows, drawn to scale. */
const SHAPES: Array<{ value: TileShape; label: string; w: number; h: number }> = [
  { value: 'square', label: 'Square', w: 1, h: 1 },
  { value: 'wide', label: 'Wide', w: 2, h: 1 },
  { value: 'large', label: 'Large', w: 2, h: 2 },
  { value: 'landscape', label: 'Landscape', w: 3, h: 2 },
  { value: 'banner', label: 'Banner', w: 4, h: 1 },
  { value: 'strip', label: 'Strip', w: 2, h: 0.5 },
];

const LIGHT_MAT = '#e9e9e6';
const DARK_MAT = '#17191a';

type Fit = 'fill' | 'light' | 'dark';
type Anchor = 'center' | 'center top' | 'center bottom' | 'left center' | 'right center';

const ANCHORS: Array<{ value: Anchor; label: string }> = [
  { value: 'center', label: 'Centre' },
  { value: 'center top', label: 'Top' },
  { value: 'center bottom', label: 'Bottom' },
  { value: 'left center', label: 'Left' },
  { value: 'right center', label: 'Right' },
];

interface PanelProps {
  data: DesignData;
  project: DesignProject | null;
  selected: Located | null;
  /** The size the selected piece asks for, and the one the grid gave it. */
  shape: { wanted: TileShape; shown: TileShape } | null;
  onSelectProject: (id: string | null) => void;
  onSelectPiece: (id: string) => void;
  onPiece: (id: string, patch: PiecePatch, now?: boolean) => void;
  onProject: (id: string, patch: ProjectPatch, now?: boolean) => void;
  /** Save anything still waiting. Called when a field is left. */
  onDone: () => void;
  onShape: (id: string, shape: TileShape) => void;
  onStep: (id: string, step: Step) => void;
  onRemovePiece: (id: string) => void;
  onRemoveProject: (id: string) => void;
  onAddTo: (projectId: string) => void;
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[17px] font-medium tracking-[-0.01em] text-neutral-950">{children}</h2>;
}

function Thumb({ located, size }: { located: Located; size: number }) {
  const { piece } = located;
  return (
    <span
      className="relative block shrink-0 overflow-hidden"
      style={{ width: size, height: size, backgroundColor: piece.mat ?? piece.tone }}
    >
      <Image
        src={stillOf(piece)}
        alt=""
        fill
        sizes={`${size * 2}px`}
        className={piece.mat ? 'object-contain p-[12%]' : 'object-cover'}
        style={!piece.mat && piece.focus ? { objectPosition: piece.focus } : undefined}
      />
    </span>
  );
}

/** A two-step removal: the first press asks, the second does it. */
function Remove({
  label,
  question,
  onConfirm,
  blocked,
}: {
  label: string;
  question: string;
  onConfirm: () => void;
  blocked?: string;
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => setAsking(false), [label, question]);

  if (blocked) return <p className="text-[13px] leading-snug text-neutral-500">{blocked}</p>;
  if (!asking) {
    return (
      <p className="text-[15px]">
        <TextButton danger onClick={() => setAsking(true)}>
          {label}
        </TextButton>
      </p>
    );
  }
  return (
    <div className="border border-red-700 p-3 text-[15px] leading-snug text-neutral-950">
      <p>{question}</p>
      <p className="mt-2 flex gap-5">
        <TextButton danger onClick={onConfirm}>
          Yes, take it off
        </TextButton>
        <TextButton onClick={() => setAsking(false)}>Keep it</TextButton>
      </p>
    </div>
  );
}

function PieceSection({
  located,
  shape,
  onPiece,
  onDone,
  onShape,
  onStep,
  onRemovePiece,
}: Pick<PanelProps, 'shape' | 'onPiece' | 'onDone' | 'onShape' | 'onStep' | 'onRemovePiece'> & {
  located: Located;
}) {
  const { piece, project } = located;
  const inFeature = isFeatured(piece.id);

  const fit: Fit | null = !piece.mat ? 'fill' : piece.mat === LIGHT_MAT ? 'light' : piece.mat === DARK_MAT ? 'dark' : null;
  const anchor = (ANCHORS.find((item) => item.value === (piece.focus ?? 'center'))?.value ?? null) as Anchor | null;

  return (
    <section aria-labelledby="edit-piece" className="space-y-4">
      <div className="flex items-start gap-3">
        <Thumb located={located} size={72} />
        <div className="min-w-0">
          <Heading>
            <span id="edit-piece">Piece</span>
          </Heading>
          <p className="mt-0.5 text-[13px] leading-snug text-neutral-500">
            {piece.type === 'video' ? 'Video' : 'Image'}, {piece.width} x {piece.height}
            {piece.type === 'video' && piece.hasAudio ? ', has sound' : ''}
            <span className="block break-all">{piece.src}</span>
          </p>
        </div>
      </div>

      <TextField
        label="Title"
        value={piece.title}
        required
        onChange={(title) => onPiece(piece.id, { title })}
        onDone={onDone}
        hint="Shown under the piece in the project view, and read out as its description."
      />

      {inFeature ? (
        <p className="text-[13px] leading-snug text-neutral-500">
          This piece is part of the {project.client} feature, so it has no tile of its own in the
          grid.
        </p>
      ) : (
        shape && (
          <>
            <Choices
              label="Size in the grid"
              value={shape.wanted}
              onChange={(next) => onShape(piece.id, next)}
              options={SHAPES.map((item) => ({
                value: item.value,
                label: item.label,
                mark: (
                  <span
                    aria-hidden="true"
                    className="block border border-current"
                    style={{ width: item.w * 11, height: item.h * 11 }}
                  />
                ),
              }))}
              hint={
                shape.shown !== shape.wanted
                  ? `Drawn as ${SHAPES.find((item) => item.value === shape.shown)?.label.toLowerCase()} at this number of columns, to close a gap in the grid.`
                  : 'Columns wide by rows tall. Narrow screens fit the wider sizes to the columns they have.'
              }
            />

            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[15px]">
              <span className="w-full text-[13px] leading-snug text-neutral-500">Place in the order</span>
              <TextButton onClick={() => onStep(piece.id, 'start')}>To the start</TextButton>
              <TextButton onClick={() => onStep(piece.id, 'earlier')}>Earlier</TextButton>
              <TextButton onClick={() => onStep(piece.id, 'later')}>Later</TextButton>
              <TextButton onClick={() => onStep(piece.id, 'end')}>To the end</TextButton>
            </div>
          </>
        )
      )}

      <Choices<Fit>
        label="How it fills its tile"
        value={fit}
        onChange={(next) =>
          onPiece(piece.id, { mat: next === 'fill' ? null : next === 'light' ? LIGHT_MAT : DARK_MAT }, true)
        }
        options={[
          { value: 'fill', label: 'Cropped to fill' },
          { value: 'light', label: 'Whole, on light' },
          { value: 'dark', label: 'Whole, on dark' },
        ]}
      />

      {!piece.mat && (
        <Choices<Anchor>
          label="Crop from"
          value={anchor}
          onChange={(next) => onPiece(piece.id, { focus: next === 'center' ? null : next }, true)}
          options={ANCHORS}
        />
      )}

      <Checks
        label="Shown under"
        options={FILTER_OPTIONS}
        value={capabilitiesOf(located)}
        onChange={(capabilities) => onPiece(piece.id, { capabilities }, true)}
        hint={piece.capabilities ? 'Set for this piece on its own.' : 'The same as its project.'}
      />

      <TextField
        label="Kind of work"
        value={piece.discipline ?? ''}
        placeholder={project.discipline}
        onChange={(discipline) => onPiece(piece.id, { discipline: discipline.trim() ? discipline : null })}
        onDone={onDone}
        hint="Only if this piece is a different kind of work from its project."
      />

      {piece.type === 'video' && (
        <TextField
          label="Tile starts playing at (seconds)"
          value={piece.previewStart ? String(piece.previewStart) : ''}
          placeholder="0"
          check={(value) =>
            value.trim() === '' || (/^\d+(\.\d+)?$/.test(value.trim()) && Number(value) < 36000)
              ? null
              : 'A number of seconds, such as 2.5.'
          }
          onChange={(value) => onPiece(piece.id, { previewStart: value.trim() ? Number(value) : null })}
          onDone={onDone}
          hint="For a video whose first moments say little at tile size."
        />
      )}

      <Remove
        label="Take this piece off the site"
        question={
          project.pieces.length === 1
            ? `Take "${piece.title}" off the site? It is the only piece in ${project.title}, so the project goes with it. The file moves to the removed-designs folder, which is never published.`
            : `Take "${piece.title}" off the site? Its file moves to the removed-designs folder, which is never published.`
        }
        onConfirm={() => onRemovePiece(piece.id)}
        blocked={
          inFeature
            ? 'It cannot be taken off here, because the feature is built from it in code.'
            : undefined
        }
      />
    </section>
  );
}

function ProjectSection({
  data,
  project,
  selectedId,
  onProject,
  onDone,
  onSelectPiece,
  onRemoveProject,
  onAddTo,
}: Pick<PanelProps, 'data' | 'onProject' | 'onDone' | 'onSelectPiece' | 'onRemoveProject' | 'onAddTo'> & {
  project: DesignProject;
  selectedId: string | null;
}) {
  const clients = Array.from(new Set(data.projects.map((item) => item.client))).sort();
  const kinds = Array.from(new Set(data.projects.map((item) => item.discipline).filter(Boolean))).sort();
  const usesFeature = project.pieces.some((piece) => isFeatured(piece.id));

  return (
    <section aria-labelledby="edit-project" className="space-y-4">
      <Heading>
        <span id="edit-project">Project</span>
      </Heading>

      <TextField
        label="Title"
        value={project.title}
        required
        onChange={(title) => onProject(project.id, { title })}
        onDone={onDone}
      />
      <TextField
        label="Client"
        value={project.client}
        required
        suggestions={clients}
        onChange={(client) => onProject(project.id, { client })}
        onDone={onDone}
        hint="The first line of a tile's label."
      />
      <TextField
        label="Kind of work"
        value={project.discipline}
        suggestions={kinds}
        placeholder="Social design, Cover art…"
        onChange={(discipline) => onProject(project.id, { discipline })}
        onDone={onDone}
      />
      <TextField
        label="Year"
        value={project.year ? String(project.year) : ''}
        check={(value) =>
          value.trim() === '' || (/^\d{4}$/.test(value.trim()) && Number(value) >= 1900 && Number(value) <= 2100)
            ? null
            : 'A four-digit year.'
        }
        onChange={(value) => onProject(project.id, { year: value.trim() ? Number(value) : null })}
        onDone={onDone}
      />
      <Checks
        label="Shown under"
        options={FILTER_OPTIONS}
        value={project.capabilities}
        onChange={(capabilities) => onProject(project.id, { capabilities }, true)}
        hint="Which filters bring this project up. It is always under All."
      />
      <TextField
        label="Description"
        value={project.description}
        multiline
        onChange={(description) => onProject(project.id, { description })}
        onDone={onDone}
      />
      <TextField
        label="Role"
        value={project.role ?? ''}
        onChange={(role) => onProject(project.id, { role: role.trim() ? role : null })}
        onDone={onDone}
      />
      <TextField
        label="Tools"
        value={(project.tools ?? []).join(', ')}
        placeholder="Separated by commas"
        onChange={(value) =>
          onProject(project.id, {
            tools: value
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
          })
        }
        onDone={onDone}
      />

      <div>
        <p className="flex items-baseline justify-between gap-4 text-[13px] leading-snug text-neutral-500">
          <span>
            {project.pieces.length === 1 ? '1 piece' : `${project.pieces.length} pieces`}, in the order the
            project shows them
          </span>
          <span className="shrink-0 text-[15px]">
            <TextButton strong onClick={() => onAddTo(project.id)}>
              Add files
            </TextButton>
          </span>
        </p>
        <ul className="mt-2 space-y-1">
          {project.pieces.map((piece) => {
            const on = piece.id === selectedId;
            return (
              <li key={piece.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onSelectPiece(piece.id)}
                  className={`flex w-full items-center gap-2.5 text-left text-[15px] leading-snug focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950 ${
                    on ? 'text-neutral-950' : 'text-neutral-500 hover:text-neutral-950'
                  }`}
                >
                  <Thumb located={{ piece, project }} size={40} />
                  <span className={`min-w-0 ${on ? 'underline decoration-1 underline-offset-[5px]' : ''}`}>
                    {piece.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <Remove
        label="Take the whole project off the site"
        question={`Take ${project.title} and ${
          project.pieces.length === 1
            ? 'its piece'
            : project.pieces.length === 2
              ? 'both of its pieces'
              : `all ${project.pieces.length} of its pieces`
        } off the site? The files move to the removed-designs folder, which is never published.`}
        onConfirm={() => onRemoveProject(project.id)}
        blocked={
          usesFeature
            ? 'This project cannot be taken off here, because the feature is built from its pieces in code.'
            : undefined
        }
      />
    </section>
  );
}

/**
 * Everything that is said about the work, beside the grid. With nothing
 * chosen it lists the projects; with a tile chosen it shows that piece and
 * then the project it belongs to.
 */
export default function Panel(props: PanelProps) {
  const { data, project, selected, onSelectProject } = props;

  if (!project) {
    return (
      <div>
        <Heading>Projects</Heading>
        <p className="mt-1 text-[13px] leading-snug text-neutral-500">
          Choose a tile, or a project here, to change what is said about it.
        </p>
        <ul className="mt-4 border-t border-neutral-200">
          {data.projects.map((item) => (
            <li key={item.id} className="border-b border-neutral-200">
              <button
                type="button"
                onClick={() => onSelectProject(item.id)}
                className="flex w-full items-center gap-3 py-2.5 text-left text-[15px] leading-snug text-neutral-950 hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-neutral-950"
              >
                <Thumb located={{ piece: item.pieces[0], project: item }} size={40} />
                <span className="min-w-0">
                  {item.title}
                  <span className="block text-[13px] text-neutral-500">
                    {item.client}, {item.pieces.length === 1 ? '1 piece' : `${item.pieces.length} pieces`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <p className="text-[15px]">
        <TextButton onClick={() => onSelectProject(null)}>All projects</TextButton>
      </p>
      {selected && (
        <PieceSection
          key={selected.piece.id}
          located={selected}
          shape={props.shape}
          onPiece={props.onPiece}
          onDone={props.onDone}
          onShape={props.onShape}
          onStep={props.onStep}
          onRemovePiece={props.onRemovePiece}
        />
      )}
      {selected && <hr className="border-neutral-200" />}
      <ProjectSection
        key={project.id}
        data={data}
        project={project}
        selectedId={selected?.piece.id ?? null}
        onProject={props.onProject}
        onDone={props.onDone}
        onSelectPiece={props.onSelectPiece}
        onRemoveProject={props.onRemoveProject}
        onAddTo={props.onAddTo}
      />
    </div>
  );
}
