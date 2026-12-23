/**
 * core/audio: sound and music *decoders*. The data side of s_sound.c / sounds.c.
 *
 * Owns: decoding DMX sound lumps (DS*) into plain data, the sound events the
 * sim leaves for the platform, and the channel and positional logic that
 * turns them into "play X at volume V, separation S". It also reads the
 * music, MUS or MIDI, into timed notes, and the instruments to play it on. Actual playback (WebAudio) lives in platform/.
 *
 * Built in: Lessons 53a–56.
 */

export { adjustSoundParams, type Channel, type Listener, MAX_VOLUME, NORM_SEP, NUM_CHANNELS, SoundChannels, type SoundOutput, type SoundParams } from './channels';
export { decodeDmx, type DmxSound, loadSound } from './dmx';
export { FIRST_DRUM, type GenMidi, type Instrument, type OperatorSettings, parseGenMidi, type VoiceSettings } from './genmidi';
export { levelMusic, loadSong, type MusicAction, type MusicEvent, PERCUSSION, type Song } from './music';
export { SFX_NAMES, SFX_PRIORITY, type SfxName, type SoundEvent, type SoundOrigin, startSound } from './sounds';
