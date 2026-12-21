import { describe, expect, it } from '@jest/globals';
import { Thinker, ThinkerList } from './thinkers';

/** A thinker that logs its name to `log` each time it thinks, then runs `then`. */
class Logger extends Thinker {
  constructor(
    readonly name: string,
    private readonly log: string[],
    private readonly then: () => void = () => {},
  ) {
    super();
  }
  override think(): void {
    this.log.push(this.name);
    this.then();
  }
}

const names = (list: ThinkerList): string[] => [...list].map((t) => (t instanceof Logger ? t.name : '?'));

describe('ThinkerList (P_InitThinkers, P_AddThinker, P_RunThinkers)', () => {
  it('starts empty and runs nothing', () => {
    const list = new ThinkerList();
    expect([...list]).toEqual([]);
    expect(list.size).toBe(0);
    expect(() => list.run()).not.toThrow();
  });

  it('runs every thinker once a run, in the order they were added', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    for (const n of ['a', 'b', 'c']) list.add(new Logger(n, log));
    list.run();
    list.run();
    expect(log).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
    expect(names(list)).toEqual(['a', 'b', 'c']);
    expect(list.size).toBe(3);
  });

  it('a thinker added during a run is at the end, so it runs in the same run', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    let spawned = false;
    list.add(
      new Logger('a', log, () => {
        if (spawned) return;
        spawned = true;
        list.add(new Logger('new', log));
      }),
    );
    list.add(new Logger('b', log));
    list.run();
    expect(log).toEqual(['a', 'b', 'new']);
  });
});

describe('ThinkerList.remove (P_RemoveThinker): deferred', () => {
  it('only marks the thinker: it stays linked until the next run reaches it, which unlinks it without thinking', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    const a = new Logger('a', log);
    const b = new Logger('b', log);
    list.add(a);
    list.add(b);
    list.remove(a);
    expect(a.removed).toBe(true);
    expect(list.size).toBe(1); // live thinkers only
    expect(names(list)).toEqual(['b']); // iteration skips the marked
    list.run();
    expect(log).toEqual(['b']);
    expect(a.next).toBe(b); // VANILLA QUIRK: the unlinked thinker keeps its links
  });

  it('a thinker can remove itself mid-run, and the walk carries on to the next', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    const self: Logger = new Logger('self', log, () => list.remove(self));
    list.add(new Logger('a', log));
    list.add(self);
    list.add(new Logger('c', log));
    list.run();
    list.run();
    expect(log).toEqual(['a', 'self', 'c', 'a', 'c']);
  });

  it('a thinker removed by an earlier one in the same run does not think', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    const victim = new Logger('victim', log);
    list.add(new Logger('killer', log, () => list.remove(victim)));
    list.add(victim);
    list.add(new Logger('after', log));
    list.run();
    expect(log).toEqual(['killer', 'after']);
  });

  it('a thinker removed after it already thought this run is unlinked next run', () => {
    const log: string[] = [];
    const list = new ThinkerList();
    const early = new Logger('early', log);
    list.add(early);
    list.add(new Logger('late', log, () => list.remove(early)));
    list.run();
    list.run();
    expect(log).toEqual(['early', 'late', 'late']);
    expect(names(list)).toEqual(['late']);
  });

  it('clear() empties the list for a new level (P_InitThinkers)', () => {
    const list = new ThinkerList();
    list.add(new Logger('a', []));
    list.clear();
    expect([...list]).toEqual([]);
    expect(list.size).toBe(0);
  });
});
