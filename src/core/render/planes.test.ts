import { describe, expect, it } from '@jest/globals';
import { toFixed } from '../math/fixed';
import { MAXVISPLANES, PLANE_EMPTY, Visplanes } from './planes';

describe('Visplanes.findPlane: one plane per (height, flat, light)', () => {
  it('starts a plane empty: no columns, every top[x] unmarked', () => {
    const planes = new Visplanes(320);
    const floor = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    expect(floor).toMatchObject({ height: toFixed(0), picnum: 'FLOOR4_8', lightlevel: 144, minx: 320, maxx: -1 });
    expect(floor.top.every((t) => t === PLANE_EMPTY)).toBe(true);
    expect(floor.top.length).toBe(320);
    expect(floor.bottom.length).toBe(320);
    expect(planes.count).toBe(1);
  });

  it('a second request for the same surface gets the same plane', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    expect(planes.findPlane(toFixed(0), 'FLOOR4_8', 144)).toBe(a);
    expect(planes.count).toBe(1);
  });

  it('any difference (height, flat or light) is a different plane', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    const others = [
      planes.findPlane(toFixed(24), 'FLOOR4_8', 144),
      planes.findPlane(toFixed(0), 'FLAT5', 144),
      planes.findPlane(toFixed(0), 'FLOOR4_8', 160),
    ];
    for (const p of others) expect(p).not.toBe(a);
    expect(planes.count).toBe(4);
    expect(planes.planes().map((p) => p.height >> 16)).toEqual([0, 24, 0, 0]);
  });

  it('VANILLA QUIRK: every sky is one plane, whatever its height and light', () => {
    // The sky is drawn by view angle, not distance (Lesson 28), so height
    // and light don't matter: R_FindPlane zeroes them to merge all skies.
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(128), 'F_SKY1', 255);
    expect(planes.findPlane(toFixed(256), 'F_SKY1', 96)).toBe(a);
    expect(a).toMatchObject({ height: 0, lightlevel: 0 });
  });

  it('clear() forgets every plane, and reuses their storage', () => {
    const planes = new Visplanes(320);
    const a = planes.findPlane(toFixed(0), 'FLOOR4_8', 144);
    a.top[10] = 50;
    planes.clear();
    expect(planes.count).toBe(0);
    const b = planes.findPlane(toFixed(8), 'FLAT5', 100);
    expect(b).toBe(a); // the same object, re-initialised: no allocation per frame
    expect(b).toMatchObject({ height: toFixed(8), picnum: 'FLAT5', lightlevel: 100, minx: 320, maxx: -1 });
    expect(b.top[10]).toBe(PLANE_EMPTY);
  });

  it('counts past the vanilla limit instead of crashing, and says so', () => {
    const planes = new Visplanes(320);
    for (let i = 0; i < MAXVISPLANES; i++) planes.findPlane(toFixed(i), 'FLAT5', 144);
    expect(MAXVISPLANES).toBe(128);
    expect([planes.count, planes.overflow]).toEqual([128, false]);
    // Vanilla: I_Error("R_FindPlane: no more visplanes").
    planes.findPlane(toFixed(1000), 'FLAT5', 144);
    expect([planes.count, planes.overflow]).toEqual([129, true]);
  });
});

describe('Visplanes.checkPlane: may a wall add columns start..stop to this plane?', () => {
  /** A plane with columns `first..last` marked, as a wall would leave it. */
  function marked(planes: Visplanes, first: number, last: number) {
    const p = planes.checkPlane(planes.findPlane(toFixed(0), 'FLAT5', 144), first, last);
    for (let x = first; x <= last; x++) {
      p.top[x] = 100;
      p.bottom[x] = 120;
    }
    return p;
  }

  it('an empty plane just takes the range', () => {
    const planes = new Visplanes(320);
    const p = planes.findPlane(toFixed(0), 'FLAT5', 144);
    expect(planes.checkPlane(p, 40, 80)).toBe(p);
    expect([p.minx, p.maxx]).toEqual([40, 80]);
  });

  it('free columns widen the plane, even across a gap: minx..maxx becomes the union', () => {
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    expect(planes.checkPlane(p, 81, 120)).toBe(p); // right next to it
    expect(planes.checkPlane(p, 0, 10)).toBe(p); // a gap of free columns between: fine
    expect([p.minx, p.maxx, planes.count]).toEqual([0, 120, 1]);
  });

  it('overlapping columns that are still unmarked are free too', () => {
    // Inside minx..maxx but never written (top = 0xff): nothing to clash with.
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    for (let x = 50; x <= 60; x++) p.top[x] = PLANE_EMPTY;
    expect(planes.checkPlane(p, 50, 60)).toBe(p);
    expect(planes.count).toBe(1);
  });

  it('a column already marked splits: a fresh plane for the same surface, covering only start..stop', () => {
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    const q = planes.checkPlane(p, 70, 100);
    expect(q).not.toBe(p);
    expect(q).toMatchObject({ height: p.height, picnum: p.picnum, lightlevel: p.lightlevel, minx: 70, maxx: 100 });
    expect(q.top.every((t) => t === PLANE_EMPTY)).toBe(true);
    expect([p.minx, p.maxx]).toEqual([40, 80]); // the old one is untouched
    expect(planes.count).toBe(2);
  });

  it('VANILLA QUIRK: a split plane is never found again; findPlane returns the first match', () => {
    // Later subsectors with this surface start from the old plane, and
    // split again if they clash with it. One reason busy views overflow.
    const planes = new Visplanes(320);
    const p = marked(planes, 40, 80);
    planes.checkPlane(p, 70, 100);
    expect(planes.findPlane(toFixed(0), 'FLAT5', 144)).toBe(p);
  });
});
