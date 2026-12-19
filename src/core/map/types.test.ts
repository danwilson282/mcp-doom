import { describe, expect, it } from '@jest/globals';
import {
  ML_BLOCKING,
  ML_BLOCKMONSTERS,
  ML_DONTDRAW,
  ML_DONTPEGBOTTOM,
  ML_DONTPEGTOP,
  ML_MAPPED,
  ML_SECRET,
  ML_SOUNDBLOCK,
  ML_TWOSIDED,
  SlopeType,
} from './types';

describe('map constants', () => {
  it('line flags have the doomdata.h bit values', () => {
    expect([
      ML_BLOCKING,
      ML_BLOCKMONSTERS,
      ML_TWOSIDED,
      ML_DONTPEGTOP,
      ML_DONTPEGBOTTOM,
      ML_SECRET,
      ML_SOUNDBLOCK,
      ML_DONTDRAW,
      ML_MAPPED,
    ]).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256]);
  });

  it('slope types follow slopetype_t order (r_defs.h)', () => {
    expect([SlopeType.HORIZONTAL, SlopeType.VERTICAL, SlopeType.POSITIVE, SlopeType.NEGATIVE]).toEqual([0, 1, 2, 3]);
  });
});
