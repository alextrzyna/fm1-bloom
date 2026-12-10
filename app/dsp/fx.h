/* SPDX-License-Identifier: MPL-2.0 */
/* The effects: mono in, stereo out. A chorus; FRACTURE, a delay whose two taps wander between random times and can
 * throw repeats at other pitches (after Time Fracture in TryX FX, the same author's plugin, written again here in C);
 * and a room of eight delay lines that can be frozen. */
#pragma once
#include <stdint.h>

#define FX_ROOM 20480u             /* floats: the room's lines */
#define FX_ECHO 32768u             /* int16: the delay, 0.74 s */
#define FX_CHO 2048u               /* floats: the chorus */

typedef struct {
    uint8_t chorus, echo, time, fract, regen, space, size;   /* 0..99 each */
} fx_set_t;

void fx_init(float *room, int16_t *echo, float *cho);
void fx_set(const fx_set_t *s);
/* the output: a compressor (2:1 over a threshold, both channels as one; in at once, out in a fifth of a second), so one
 * note is as it was and a full band stays whole; then a soft ceiling. l, r -> lr interleaved, times gain */
/* cl, cr: what is added after the tape (clean), or 0 */
void fx_out(float *l, float *r, const float *cl, const float *cr, int32_t *lr, uint32_t n, float gain);
void fx_tape(uint32_t amount);     /* 0..99: the whole output as from a worn tape (wow, flutter, drift, less top, hiss) */
float fx_level(void);              /* the output's level now, about 0..1: for the screen */
void fx_freeze(int on);            /* the room holds what is in it, and takes no more */
/* in: through everything. dry: beside the chorus and the delay. send: what else goes into the room */
/* esend: what else goes into the delay (heard whatever the delay's own amount), or 0 */
void fx_render(const float *in, const float *dry, const float *dryr, const float *send, const float *esend, float *l, float *r, uint32_t n);
