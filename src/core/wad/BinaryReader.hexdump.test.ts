import { describe, expect, it } from '@jest/globals';
import { BinaryWriter } from '../../../test/helpers/BinaryWriter';
import { BinaryReader } from './BinaryReader';

/**
 * Lesson 02's observable outcome: an annotated hex dump. Each row shows a
 * byte range and what BinaryReader decoded from it. 2- and 4-byte fields are
 * decoded both signed and unsigned, so you can see the same bytes give
 * different numbers.
 */

type Field = 'int16' | 'int32' | 'name8';

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

function annotatedDump(buffer: ArrayBuffer, layout: Field[]): string {
  const r = new BinaryReader(buffer);
  const all = new Uint8Array(buffer);
  const rows = ['offset  bytes                    decoded'];
  for (const field of layout) {
    const at = r.offset;
    let decoded: string;
    if (field === 'int16') {
      const signed = r.i16();
      r.seek(at);
      decoded = `i16 ${String(signed).padStart(6)}   u16 ${String(r.u16()).padStart(5)}`;
    } else if (field === 'int32') {
      const signed = r.i32();
      r.seek(at);
      decoded = `i32 ${String(signed).padStart(11)}   u32 ${String(r.u32()).padStart(10)}`;
    } else {
      decoded = `name8 ${JSON.stringify(r.name8())}`;
    }
    const bytes = hex(all.subarray(at, r.offset));
    rows.push(`${at.toString(16).padStart(4, '0')}    ${bytes.padEnd(23)}  ${decoded}`);
  }
  return rows.join('\n');
}

describe('annotated hex dump (observable outcome)', () => {
  it('shows each byte range next to its decoded value', () => {
    const fixture = new BinaryWriter()
      .i16(-1) //            FF FF: i16 -1, u16 65535
      .u16(0x8000) //        00 80: the sign bit alone
      .i16(-1024) //         a typical negative map coordinate
      .i32(10752) //         PLAYPAL's size
      .u32(0xffffffff) //    all ones: i32 -1
      .name8('PLAYPAL') //   7 chars + one \0
      .name8('TEXTURE1') //  exactly 8 chars, no terminator
      .toArrayBuffer();

    const dump = annotatedDump(fixture, ['int16', 'int16', 'int16', 'int32', 'int32', 'name8', 'name8']);
    console.log(`Lesson 02 fixture (${fixture.byteLength} bytes):\n${dump}`);

    expect(dump).toBe(
      [
        'offset  bytes                    decoded',
        '0000    FF FF                    i16     -1   u16 65535',
        '0002    00 80                    i16 -32768   u16 32768',
        '0004    00 FC                    i16  -1024   u16 64512',
        '0006    00 2A 00 00              i32       10752   u32      10752',
        '000a    FF FF FF FF              i32          -1   u32 4294967295',
        '000e    50 4C 41 59 50 41 4C 00  name8 "PLAYPAL"',
        '0016    54 45 58 54 55 52 45 31  name8 "TEXTURE1"',
      ].join('\n'),
    );
  });
});
