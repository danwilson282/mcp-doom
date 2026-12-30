// WADs that the site itself offers, beside the user's own. The build puts
// them there, with a list (tools/hosted-wads.ts).
import type { SavedWad } from './savedWad';

export interface HostedWad {
  readonly name: string;
  /** In bytes. */
  readonly size: number;
}

/** `fetch`, as far as we use it. Paths are from the page. */
type Fetch = (path: string) => Promise<Response>;

const isHosted = (value: unknown): value is HostedWad => typeof value === 'object' && value !== null && 'name' in value && typeof value.name === 'string' && 'size' in value && typeof value.size === 'number';

/** What the site offers. Most offer none, and that's not an error; some hosts answer with their front page instead of a 404. */
export async function listHosted(get: Fetch = (path) => fetch(path)): Promise<readonly HostedWad[]> {
  try {
    const list: unknown = await (await get('wads/index.json')).json();
    return Array.isArray(list) ? list.filter(isHosted) : [];
  } catch {
    return [];
  }
}

export async function fetchHosted(name: string, get: Fetch = (path) => fetch(path)): Promise<SavedWad> {
  const answer = await get(`wads/${encodeURIComponent(name)}`);
  if (!answer.ok) throw new Error(`the site answered ${answer.status}`);
  return { name, bytes: await answer.arrayBuffer() };
}
