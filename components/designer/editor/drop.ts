/** Reading what was dropped on the page: loose files, or folders of them. */

/** True when a drag carries files from the computer, not text or a link. */
export function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

function fileOf(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => entry.file(resolve, () => resolve(null)));
}

/** A folder hands its contents over a batch at a time, until a batch is empty. */
function childrenOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const all: FileSystemEntry[] = [];
  return new Promise((resolve) => {
    const next = () =>
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) return resolve(all);
          all.push(...batch);
          next();
        },
        () => resolve(all)
      );
    next();
  });
}

async function walk(entry: FileSystemEntry, into: File[], depth: number): Promise<void> {
  if (entry.name.startsWith('.')) return;
  if (entry.isFile) {
    const file = await fileOf(entry as FileSystemFileEntry);
    if (file) into.push(file);
  } else if (entry.isDirectory && depth < 6) {
    for (const child of await childrenOf(entry as FileSystemDirectoryEntry)) {
      await walk(child, into, depth + 1);
    }
  }
}

/**
 * Every file in a drop, including those inside dropped folders. The entries
 * have to be taken from the event before anything is awaited, because the
 * browser empties the drop as soon as its handler returns.
 */
export function collectDropped(transfer: DataTransfer): Promise<File[]> {
  const loose = Array.from(transfer.files);
  const entries = Array.from(transfer.items ?? []).flatMap((item) => {
    const entry = item.kind === 'file' && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
    return entry ? [entry] : [];
  });
  if (!entries.some((entry) => entry.isDirectory)) return Promise.resolve(loose);

  const found: File[] = [];
  return entries
    .reduce((before, entry) => before.then(() => walk(entry, found, 0)), Promise.resolve())
    .then(() => found);
}
