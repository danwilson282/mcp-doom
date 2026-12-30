// The WebMCP page: the game, its rules and its journal, all in one web page
// with no server behind it. The user picks a WAD file and a level; the
// browser's own agent plays, through the tools in webmcp.ts.
//
// What the user sees is the control room (control/room.ts), with this page's
// own host and the browser's storage behind it (local.ts). So it has the live
// view, the replays, their videos and the leaderboard. This file adds the
// WAD, which the control room gets from its server, and the tools.
import { WAIT_SECONDS } from '../../../agent/config/limits';
import { openHost } from '../../../agent/openHost';
import { listMaps, Wad } from '../../../core/wad';
import markup from '../control/index.html?raw';
import { find, openRoom } from '../control/room';
import { openDatabase } from './database';
import { fetchHosted, listHosted } from './hostedWads';
import { localBackend } from './local';
import { BrowserRunStore } from './runStore';
import { loadWad, type SavedWad, saveWad } from './savedWad';
import { offerTools } from './webmcp';

const connect = find('connect', HTMLElement);
const local = find('local', HTMLElement);
const pick = find('pick', HTMLElement);
const wadName = find('wad', HTMLElement);
const trouble = find('trouble', HTMLElement);
const hosted = find('hosted', HTMLElement);
const own = find('own', HTMLElement);
const file = find('file', HTMLInputElement);
const toolsText = find('tools', HTMLElement);

// The control room's page, around ours.
const room = new DOMParser().parseFromString(markup, 'text/html');
document.head.prepend(...room.querySelectorAll('style')); // first, so that ours has the last word
document.body.prepend(...room.querySelectorAll('body > :not(script)'));
const panel = find('panel', HTMLElement);
const heading = panel.querySelector('h1')!;
heading.textContent = document.title;
heading.after(connect); // the panel can be longer than the window, and a new visitor needs this first
panel.classList.add('lobby');
panel.append(local);
const playLink = find('play', HTMLAnchorElement);
playLink.href = './play.html';
playLink.hidden = true; // until the WAD has been kept, which is where that page gets it

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const database = openDatabase();
const store = new BrowserRunStore(database);
/** Whether there's a WAD open. The room is for one WAD. */
let opened = false;
/** A WAD takes a moment to load, and a button can be clicked twice. */
let busy = true;

/** Waits for the user to decide, but not so long that an agent gives up on us. */
const hold = (decided: Promise<void>): Promise<void> => Promise.race([decided, new Promise<void>((resolve) => setTimeout(resolve, WAIT_SECONDS * 1000))]);

/** A WAD's maps. Throws if it isn't a WAD, or has none. */
function mapsIn(bytes: ArrayBuffer): readonly string[] {
  const maps = listMaps(Wad.fromBuffer(bytes));
  if (maps.length === 0) throw new Error('it has no maps in it');
  return maps;
}

/** Opens the room on a WAD, and offers the browser's agent the tools to play it. */
async function openWad({ name, bytes }: SavedWad): Promise<void> {
  const maps = mapsIn(bytes);
  const host = openHost({ wad: bytes, store, hold, where: () => 'on this page', onTrouble: (message) => (trouble.textContent = message) });
  openRoom(localBackend({ host, store, wad: bytes, maps }));
  host.watch(() => (pick.hidden = host.state === 'playing')); // another WAD would end the game
  opened = true;
  panel.classList.remove('lobby');
  wadName.textContent = `Using ${name}.`;
  if (!document.modelContext) return;
  try {
    await offerTools(document.modelContext, host);
    toolsText.textContent = 'The tools are ready. Ask your browser’s agent to play the game on this page.';
  } catch (err) {
    toolsText.textContent = `The browser turned our tools down: ${reason(err)}`;
  }
}

/** Opens a WAD the user has picked, and keeps it for next time. */
async function pickWad(name: string, read: () => Promise<SavedWad>): Promise<void> {
  if (busy) return;
  busy = true;
  trouble.textContent = '';
  const before = wadName.textContent;
  wadName.textContent = `Loading ${name}`;
  try {
    const wad = await read();
    mapsIn(wad.bytes); // before it replaces one that works
    if (opened) {
      // The room is for one WAD, so start the page again. It opens on the last one kept.
      await saveWad(await database, wad);
      location.reload();
      return;
    }
    await openWad(wad);
    // Asks the browser not to clear the runs out when it's short of space. It may say no.
    void navigator.storage?.persist?.().catch(() => false);
    // Saving takes a moment, and the user can start playing meanwhile.
    void database.then((open) => saveWad(open, wad)).then(() => (playLink.hidden = false)).catch((err: unknown) => (trouble.textContent = `The WAD wasn’t saved, so you’ll have to pick it again next time: ${reason(err)}`));
  } catch (err) {
    wadName.textContent = before;
    trouble.textContent = `Couldn’t open ${name}: ${reason(err)}`;
  } finally {
    busy = false;
  }
}

file.addEventListener('change', () => {
  const chosen = file.files?.[0];
  if (chosen) void pickWad(chosen.name, async () => ({ name: chosen.name, bytes: await chosen.arrayBuffer() }));
});

/** A button for each WAD the site offers. Most sites have none. */
void listHosted().then((wads) => {
  hosted.replaceChildren(
    ...wads.map(({ name, size }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Use ${name} (${(size / 1e6).toFixed(1)} MB)`;
      button.addEventListener('click', () => void pickWad(name, () => fetchHosted(name)));
      return button;
    }),
  );
  if (wads.length > 0) own.textContent = 'Or your own WAD file';
});

if (!document.modelContext) {
  find('toolsTitle', HTMLElement).hidden = true;
  connect.prepend(toolsText); // it's why they need the instructions
  toolsText.textContent = `This browser doesn’t have WebMCP, so an agent can’t play here.${isSecureContext ? ' In Chrome 149 or later, turn on chrome://flags/#enable-webmcp-testing.' : ' It needs a page that came over HTTPS.'}`;
} else {
  toolsText.textContent = 'They’ll be ready once you’ve picked a WAD file.';
}

/** The WAD from last time, if there was one. */
const lastTime = (async () => {
  const saved = await loadWad(await database);
  if (!saved) return;
  await openWad(saved);
  playLink.hidden = false;
})();
document.modelContext?.waitForToolsUntil?.(lastTime);
try {
  await lastTime;
} catch (err) {
  trouble.textContent = `Couldn’t open the WAD from last time: ${reason(err)}`;
} finally {
  busy = false;
  if (!opened) wadName.textContent = 'Pick a WAD file';
}
