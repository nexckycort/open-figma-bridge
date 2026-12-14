import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const TOKEN_PATTERN = /^[a-f0-9]{48}$/;

export function stateDir(): string {
  return process.env.FIGMA_BRIDGE_STATE_DIR || join(homedir(), '.open-figma-bridge');
}

export function tokenPath(dir = stateDir()): string {
  return join(dir, 'token');
}

async function tighten(path: string, mode: number) {
  // mkdir/writeFile only apply `mode` on creation; enforce it on every start (no-op on Windows).
  try {
    await chmod(path, mode);
  } catch {}
}

async function readToken(path: string): Promise<string | null> {
  try {
    const token = (await readFile(path, 'utf8')).trim();
    return TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** Returns the persistent pairing token, creating it on first use. */
export async function loadToken(dir = stateDir()): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await tighten(dir, 0o700);
  const path = tokenPath(dir);
  let token = await readToken(path);
  if (!token) {
    const fresh = randomBytes(24).toString('hex');
    try {
      // `wx` makes concurrent first starts agree on a single token.
      await writeFile(path, fresh + '\n', { mode: 0o600, flag: 'wx' });
      token = fresh;
    } catch (e: any) {
      if (e?.code !== 'EEXIST') throw e;
      token = await readToken(path);
      if (!token) {
        await writeFile(path, fresh + '\n', { mode: 0o600 });
        token = fresh;
      }
    }
  }
  await tighten(path, 0o600);
  return token;
}
