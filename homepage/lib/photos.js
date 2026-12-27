// Photos added from the screen, kept as data/photos/<random name>.jpg and
// served at /photos/. The browser shrinks them to a JPEG before sending.

import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function savePhoto(store, dataUrl, fail) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  const bytes = m && Buffer.from(m[1], 'base64');
  if (bytes?.toString('hex', 0, 3) !== 'ffd8ff') fail(400, 'The photo must be a JPEG');
  const dir = path.join(store.dir, 'photos');
  const name = `${randomUUID()}.jpg`;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), bytes);
  return name;
}

export async function deletePhoto(store, name) {
  if (name) await rm(path.join(store.dir, 'photos', name), { force: true });
}
