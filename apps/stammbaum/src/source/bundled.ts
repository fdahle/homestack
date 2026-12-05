// `@family` is data/ when the private family is there, sample/ otherwise — see vite.config.ts.
import familyMarkdown from '@family/family.md?raw';
import type { Edit } from '../parser/write';
import type { HistoryEntry, HistoryVersion, PeopleLinks, ShareInfo, ShareOptions } from '../../server/api';
import type { FamilySource, Saved } from './types';

// Bundled at build time so the offline single-file build needs no network.
// Phones name their pictures IMG_1234.JPG, so the upper-case spellings count too.
const photos = import.meta.glob(
  '@family/photos/*.{jpg,jpeg,png,webp,gif,avif,svg,JPG,JPEG,PNG,WEBP,GIF,AVIF,SVG}',
  {
    eager: true,
    query: '?url',
    import: 'default',
  },
) as Record<string, string>;

/** The family as it was when this file was built — to read, not to change. */
export async function loadSource(): Promise<FamilySource> {
  return {
    markdown: familyMarkdown,
    photos: new Map(Object.entries(photos).map(([path, url]) => [path.split('/').pop()!.toLowerCase(), url])),
    thumbs: new Map(),
    version: __FAMILY_COMMIT__ || 'bundled',
    stamp: { commit: __FAMILY_COMMIT__ },
    editable: false,
  };
}

export async function fetchChanges(): Promise<FamilySource | undefined> {
  return undefined;
}

export async function saveEdits(_edits: Edit[], _message: string): Promise<Saved> {
  throw new Error('this copy of the family cannot be changed');
}

export async function uploadThumb(_photo: string, _image: Blob): Promise<void> {
  throw new Error('this copy of the family cannot be changed');
}

export async function uploadPhoto(_image: Blob, _name: string): Promise<string> {
  throw new Error('this copy of the family cannot be changed');
}

// No server behind this copy, so no other apps to switch to
export async function loadApps(): Promise<Array<{ id: string; url: string }>> {
  return [];
}

// No server behind this copy, so no share links either (the settings only offer them to editors).
export const shareUrl = (share: ShareInfo) => share.path;

export async function listShares(): Promise<ShareInfo[]> {
  return [];
}

export async function createShare(_label: string, _options: ShareOptions = {}): Promise<ShareInfo> {
  throw new Error('this copy of the family has no server');
}

export async function deleteShare(_id: string): Promise<void> {
  throw new Error('this copy of the family has no server');
}

// No history, calendar or Contacts either: a snapshot of the day it was built.
export async function loadHistory(): Promise<{ versions: HistoryVersion[]; log: HistoryEntry[] }> {
  return { versions: [], log: [] };
}

export async function loadVersion(_name: string): Promise<string> {
  throw new Error('this copy of the family has no history');
}

export async function restoreVersion(_name: string): Promise<FamilySource> {
  throw new Error('this copy of the family cannot be changed');
}

export async function replaceFamily(_markdown: string, _message: string): Promise<FamilySource> {
  throw new Error('this copy of the family cannot be changed');
}

export async function calendarUrl(_renew = false): Promise<string> {
  throw new Error('this copy of the family has no server');
}

export async function loadPeople(): Promise<PeopleLinks> {
  return { url: null, people: [] };
}
