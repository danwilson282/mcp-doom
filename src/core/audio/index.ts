/**
 * core/audio: sound and music *decoders*. The data side of s_sound.c / sounds.c.
 *
 * Will own: decoding DMX sound lumps (DS*) and MUS music into plain data, and
 * the channel or positional logic that turns sim sound events into "play X at
 * volume V, separation S". Actual playback (WebAudio) lives in platform/.
 *
 * Built in: Lessons 53–56.
 */

export {};
