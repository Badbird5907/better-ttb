import {
  EMPTY_LIBRARY,
  addToAccount,
  changesSince,
  mergeLibraries,
  normalizeLibrary,
  same,
  type Library,
} from "@/lib/sync/library";
import type { SyncRecord } from "@/lib/sync/device";

/** This browser's copy, passed in so tests can stand in several devices. */
export interface Device {
  readLibrary: () => Library;
  writeLibrary: (library: Library, planIds?: ReadonlyMap<string, string>) => void;
  readRecord: () => SyncRecord | null;
  writeRecord: (record: SyncRecord) => void;
}

/** What the account has, or had when a save was refused for being out of date. */
interface CloudLibrary {
  rev: number;
  data: unknown;
}

export interface Cloud {
  /** `data` is null when `rev` is still current, or when nothing is saved. */
  read: (userId: string, rev: number) => Promise<CloudLibrary>;
  write: (
    userId: string,
    rev: number,
    library: Library,
  ) => Promise<CloudLibrary & { saved: boolean }>;
}

const MAX_ROUNDS = 8;

/**
 * Brings this browser and the account to the same version. Each round either
 * finishes or takes in one newer version from the account and goes again.
 *
 * The browser's copy is always written before the record of what was synced. If
 * the page closes in between, the next run redoes the merge and gets the same
 * answer.
 */
export async function syncLibrary(userId: string, device: Device, cloud: Cloud): Promise<void> {
  let checkedCloud = false;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const record = device.readRecord();

    if (record?.userId !== userId) {
      await joinAccount(userId, record, device, cloud);
      checkedCloud = true;
      continue;
    }

    const library = device.readLibrary();

    if (!same(library, record.base)) {
      const { saved, ...result } = await cloud.write(userId, record.rev, library);

      if (saved) {
        device.writeRecord({ userId, rev: result.rev, base: library });
        checkedCloud = true;
      } else {
        takeIn(record, result, device);
      }
      continue;
    }

    if (checkedCloud) {
      return;
    }

    const latest = await cloud.read(userId, record.rev);

    if (latest.rev !== record.rev) {
      takeIn(record, latest, device);
    }
    checkedCloud = true;
  }

  throw new Error("Sync didn't settle");
}

/** First sync for this account in this browser. */
async function joinAccount(
  userId: string,
  previous: SyncRecord | null,
  device: Device,
  cloud: Cloud,
): Promise<void> {
  const { rev, data } = await cloud.read(userId, 0);
  const remote = normalizeLibrary(data);
  // Read after the request, so edits made while it ran are included.
  const library = device.readLibrary();
  // What a different account already saved belongs to that account. Only bring
  // along what never made it there.
  const local = previous ? changesSince(previous.base, library) : library;
  const combined = addToAccount(local, remote);

  device.writeLibrary(combined.library, combined.planIds);
  device.writeRecord({ userId, rev, base: data ? remote : EMPTY_LIBRARY });
}

function takeIn(record: SyncRecord, { rev, data }: CloudLibrary, device: Device): void {
  // Nothing saved any more. Treat it as a new account rather than as everything
  // having been deleted.
  const remote = data ? normalizeLibrary(data) : EMPTY_LIBRARY;
  const base = data ? record.base : EMPTY_LIBRARY;

  device.writeLibrary(mergeLibraries(base, device.readLibrary(), remote));
  device.writeRecord({ userId: record.userId, rev: data ? rev : 0, base: remote });
}
