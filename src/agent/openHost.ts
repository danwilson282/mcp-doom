// Opens a host for a WAD's games. It puts together everything in this folder
// that a game needs, so that whoever connects an agent (the MCP server, a web
// page) only has to bring a WAD and somewhere to keep the runs.
import type { Skill } from '../core/game';
import { type AgentName, NOBODY } from './agentName';
import { HeadlessGame } from './HeadlessGame';
import { Host, type HostOptions, type Table } from './host';
import { Journal } from './journal';
import { loadoutFor } from './loadout';
import { drawnEveryTic, mapPicture, screenshot } from './pictures';
import { makeRecording, wadHash } from './recording';
import { Run } from './run';
import { JournalSaver, type RunStore } from './runStore';
import type { Results } from './score';
import { viewText } from './view/view';

export interface Opening extends Pick<HostOptions, 'where' | 'hold'> {
  readonly wad: ArrayBuffer;
  readonly store: RunStore;
  /** Told when the run can't be saved. The game goes on: the next save tries again. */
  readonly onTrouble?: (message: string) => void;
}

/** A host for this WAD's games, each kept in `store`: its journal, and a recording of every attempt. */
export function openHost({ wad, store, onTrouble = () => {}, ...options }: Opening): Host {
  const hash = wadHash(wad);
  const open = async (map: string, skill: Skill): Promise<Table> => {
    const loadout = loadoutFor(map, skill);
    const headless = new HeadlessGame({ wad, map, skill, loadout });
    const run = new Run(drawnEveryTic(headless));
    const journal = new Journal(run, headless.looks);
    const id = await store.create({ map, skill, loadout });
    const saver = new JournalSaver(journal, store, id);
    const saveAll = async (results: Results | null, agent: AgentName): Promise<void> => {
      await saver.save();
      await store.saveRecording(id, makeRecording({ wad: hash, snapshot: headless.snapshot(), attempt: run.attempts.at(-1)!, events: journal.events }));
      await store.saveAgent(id, agent);
      if (results) await store.saveResults(id, results);
    };
    /** One save at a time: an agent can call two tools at once. */
    let last = Promise.resolve();
    const save = (results: Results | null, agent: AgentName): Promise<void> => (last = last.then(() => saveAll(results, agent)).catch((err: unknown) => onTrouble(`the run wasn't saved: ${String(err)}`)));
    await save(null, NOBODY); // `Host` says who, if it knows
    return {
      run,
      journal,
      look: (detail) => viewText(headless.observe(), headless.looks, detail),
      screenshot: (size) => screenshot(headless, size),
      mapPicture: () => mapPicture(headless.game, headless.screen().palette),
      snapshot: () => headless.snapshot(),
      map,
      skill,
      save,
    };
  };
  return new Host({ ...options, open });
}
