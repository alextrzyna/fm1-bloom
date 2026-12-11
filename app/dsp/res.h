/* SPDX-License-Identifier: MPL-2.0 */
/* Nonlinear resonators: three instruments that linear modal and string engines cannot make.
 *
 *   STRING  a waveguide string whose tension rises with its own vibration (the pitch of a hard pluck starts sharp
 *           and settles: Tolonen, Valimaki, Karjalainen 2000), with a passive nonlinear filter at the bridge that keeps it buzzing
 *   GONG    three dispersive delay loops joined at a lossless junction, each ending in a passive nonlinear filter
 *           (Pierce and Van Duyne 1997): energy moves up into the high modes after the stroke, so the sound blooms
 *   BOWL    a banded waveguide (Essl and Cook 1999): one travelling-wave loop a mode, so a bow can hold a bar, a
 *           bowl or a glass in oscillation, pressed harder with the key's pressure; split modes beat like a bowl's
 */
#pragma once
#include <stdint.h>

/* #define BLOOM_PROF 1 */          /* a measuring build: the render's parts timed (app.c, CC 118) */
#define RES_NV 8u                  /* voices */
#define RES_POOL 3072u             /* floats of delay memory a voice */
#define RES_TOTAL ((RES_NV + 1u) * RES_POOL)   /* res_init's pool: the voices' and the body's */
#define RES_PATCH 28u              /* a patch: 17 parameters, 1 spare, a 10-character name */
#define RES_NAME 18u

enum { RES_STRING, RES_GONG, RES_BOWL, RES_DRUM, RES_KIT, RES_TAPE, RES_MODELS };   /* (TAPE: dsp/tape.c's, the app's to play) */
#define RES_PARTS 5u                /* part 0 is the panel's; 1..3 more patches (MIDI channels 2..4); 4 the kit */
#define RES_KITPART 4u
enum {
    R_MODEL,                       /* RES_* */
    R_DECAY,                       /* 0..99: how long it rings */
    R_BRIGHT,                      /* 0..99: how slowly the high partials die */
    R_HARD,                        /* 0..99: the pluck's or mallet's hardness */
    R_A,                           /* STRING: tension   GONG: bloom      BOWL: bow (0: struck only)   DRUM: pitch fall */
    R_B,                           /* STRING: buzz      GONG: inharmonic BOWL: beating                DRUM: noise */
    R_C,                           /* STRING: stiffness GONG: size       BOWL: material (bar, bowl, glass, plate) */
    R_D,                           /* STRING: body      GONG: bow       BOWL: the bow's attack */
    R_SPACE, R_SIZE, R_ECHO, R_TIME, R_FRACT, R_REGEN, R_CHORUS,   /* the effects (the app's: dsp/fx.h) */
    R_LEVEL,                       /* the app's: the patch's loudness, 0.4 dB a step about 60 */
    R_OCT,                         /* the app's: the keys' octave for this patch, 0..4 (2: as written) */
    R_PARAMS
};

void res_init(float *pool);                          /* RES_TOTAL floats */
void res_patch(const uint8_t *patch);                /* RES_PATCH bytes, copied */
const uint8_t *res_kit_patch(uint32_t slot);         /* drum 0..11 of the kit, as a patch (RES_PATCH bytes) */
/* A note with a sound and a place of its own (a sequencer step's locks): the whole patch it plays, and its pan,
 * room and echo as res_part_pan / _send / _echo take them (below 0: the part's). The part's own are not touched. */
typedef struct {
    uint8_t sound[RES_PATCH];
    int16_t pan, space, echo;
} res_lock_t;
void res_part_note_on_with(uint32_t part, uint32_t note, uint32_t vel, const res_lock_t *lk);   /* lk 0: res_part_note_on */
const uint8_t *res_part_patch_now(uint32_t part);    /* the part's patch (RES_PATCH bytes) */
void res_patch_byte(uint32_t at, uint8_t v);
void res_sanitize(uint8_t *patch);
void res_note_on(uint32_t note, uint32_t vel);
void res_note_off(uint32_t note);
void res_pressure(uint32_t note, float amount);      /* 0..1 on a held note (128: every held note) */
void res_all_off(void);
uint32_t res_active(void);
void res_render(float *out, uint32_t n);             /* one core: mono, written; about +-1; n <= 256 */

/* the parts: each its own patch; a note of the kit part, or of a part whose model is RES_KIT, is one of twelve drums */
void res_part_patch(uint32_t part, const uint8_t *patch);
void res_part_note_on(uint32_t part, uint32_t note, uint32_t vel);
void res_part_note_off(uint32_t part, uint32_t note);
void res_part_pressure(uint32_t part, uint32_t note, float amount);
void res_part_sustain(uint32_t part, int on);             /* the sustain pedal: notes let go under it ring until it is */
void res_part_bend(uint32_t part, float semitones);       /* pitch bend, on sounding notes too (not the kit's) */
/* ducking: the kit's kick pushes the parts down for a moment (a pumping mix). Depth 0..127 a part (38, about 3 dB, is
 * how parts 2..4 start; the panel's part starts at none); the time to come back is the same for all. */
void res_part_duck(uint32_t part, uint32_t depth);
void res_duck_time(uint32_t v);                          /* 0..127: half back every 15 ms .. 340 ms (34: 35 ms, as it starts) */
void res_part_send(uint32_t prt, int v);                  /* a part's own way into the room, 0..127 (the kit: 64 as its sounds ask); -1 the patch's */
void res_part_spread(uint32_t prt, uint32_t v);          /* a part's notes set apart across the field by pitch, 0..127 (parts 1..3) */
void res_part_echo(uint32_t prt, uint32_t v);            /* how much of a part goes into the delay, 0..127 (parts 1..3) */
/* a part's colour, 0..127 each: a filter and a crusher on every note of the part (the kit's too).
 * CUT: the filter's corner, 60 Hz .. 16 kHz (127 with MODE low: no filter). RES: its resonance. MODE: below 43 low-pass,
 * below 86 band-pass, else high-pass. CRUSH: the sample rate brought down, to a twelfth at 127. */
enum { RES_COL_CUT, RES_COL_RES, RES_COL_MODE, RES_COL_CRUSH, RES_COL_DRIVE, RES_COL_N };   /* (drive: an overdriven amplifier, before the filter) */
void res_part_colour(uint32_t part, uint32_t what, uint32_t v);
void res_part_clean(uint32_t part, int on);              /* the part's dry sound past the tape (dsp/fx.h fx_tape), not through it (parts 1.. and the kit) */
void res_part_reset(uint32_t part);                      /* colour and clean as they start */
void res_part_pan(uint32_t part, uint32_t v);          /* MIDI pan, 0..127 (parts 1.. and the kit; the panel's stays in the middle) */
void res_part_volume(uint32_t part, uint32_t v);       /* MIDI volume, 0..127: 100 is the patch's own level */

/* two cores: res_begin, then each half's voices into its own buses (at once), then the sum into the first.
 * a: the panel's part, for every effect. b: the other parts, dry. c: what they send to the room. */
typedef struct {
    float a[256], b[256], c[256], d[256], e[256];   /* (b, d: the other parts' left and right) */
    float x[256], y[256];                           /* left and right of the parts kept clear of the tape (res_part_clean) */
} res_bus_t;
/* for a screen: how loud a part is now (its loudest voice or drum this block, about 0..1), and its patch's model */
float res_part_level(uint32_t part);
uint32_t res_part_model(uint32_t part);
void res_begin(void);
void res_render_half(res_bus_t *bus, uint32_t n, uint32_t half);
void res_finish(res_bus_t *bus, const res_bus_t *other, uint32_t n);
