/**
 * core/audio: sound and music *decoders*. The data side of s_sound.c / sounds.c.
 *
 * Owns: decoding DMX sound lumps (DS*) into plain data, and the sound events
 * the sim leaves for the platform. Will own: MUS music, and the channel and
 * positional logic that turns events into "play X at volume V, separation
 * S". Actual playback (WebAudio) lives in platform/.
 *
 * Built in: Lessons 53a–56.
 */

export { decodeDmx, type DmxSound, loadSound } from './dmx';
export { SFX_NAMES, type SfxName, type SoundEvent, type SoundOrigin, startSound } from './sounds';
