/* SPDX-License-Identifier: MPL-2.0 */
/* The Reels page's preview: dsp/tape.c itself, compiled for the browser (tools/build_reels.sh), so what the page plays
 * is what the FM-1 plays. The page hands it a bank made by web/reels/bank.js; TAPE reads it through the same runs the
 * flash has (reelmap.h), checks it by its own rules, and plays a slot on deck 0 as the panel's keys and MIDI channel 5
 * do. Out: mono, the two dry sides (b + d) / 2, float, at the output's rate (44,117.6 Hz), in blocks of 256 as the
 * FM-1 renders. The room's and the delay's sends are left out: the preview is the tape, not the effects after it.
 *
 *   pv_scratch(n)        a place for n bytes the page writes into (a bank) or reads from (a render); 0 if too many
 *   pv_bank(ptr, len)    the bank at ptr taken: the reels TAPE found in it (0: not a bank it would play)
 *   pv_reset()           every voice off, deck 0's settings as the FM-1 starts them
 *   pv_set(what, v)      a deck 0 setting (tape.h TP_..., 0..127)
 *   pv_on(reel, note, vel)   slot `reel` (0..7) played: note 36 its first slice, a semitone a slice
 *   pv_off(note)
 *   pv_render(ptr, frames)   frames of sound at ptr
 *   pv_active()          the voices sounding */
#include <stdint.h>
#include "tape.h"
#include "../reelmap.h"

#define PV_BLOCK 256u
#define PV_SCRATCH (REEL_ROOM > 4u * 65536u ? REEL_ROOM : 4u * 65536u)

static uint8_t img[REEL_ROOM];     /* the bank as the flash holds it in logical order: erased (0xFF) past its end */
static uint8_t scratch[PV_SCRATCH] __attribute__((aligned(16)));
static int ready;

/* a run of the bank's bytes, as the flash serves them: none across a run's end or past the room */
static const uint8_t *pv_at(uint32_t at, uint32_t n)
{
    uint32_t off, left;
    if (n == 0u || reel_flash(at, &off, &left) || n > left)
        return 0;
    return img + at;
}

static void pv_ready(void)
{
    if (!ready) {
        tape_init();
        ready = 1;
    }
}

__attribute__((export_name("pv_scratch"))) uint8_t *pv_scratch(uint32_t n) { return n <= PV_SCRATCH ? scratch : 0; }

__attribute__((export_name("pv_bank"))) int pv_bank(const uint8_t *p, uint32_t len)
{
    uint32_t i;
    pv_ready();
    if (len > REEL_ROOM)
        return tape_bank_set(0, 0);
    for (i = 0; i < REEL_ROOM; i++)
        img[i] = i < len ? p[i] : 0xFFu;
    return tape_bank_set(pv_at, REEL_ROOM);
}

__attribute__((export_name("pv_reset"))) void pv_reset(void)
{
    tape_init();
    ready = 1;
}

__attribute__((export_name("pv_set"))) void pv_set(uint32_t what, uint32_t v)
{
    pv_ready();
    if (what != TP_REEL)                                  /* (the reel is pv_on's) */
        tape_set(0, what, v);
}

__attribute__((export_name("pv_on"))) void pv_on(uint32_t reel, uint32_t note, uint32_t vel)
{
    pv_ready();
    if (reel >= TAPE_SLOTS)
        return;
    tape_set(0, TP_REEL, TAPE_FILMS + reel);
    tape_note_on(0, note, vel);
}

__attribute__((export_name("pv_off"))) void pv_off(uint32_t note)
{
    pv_ready();
    tape_note_off(0, note);
}

__attribute__((export_name("pv_active"))) uint32_t pv_active(void) { return tape_active(); }

__attribute__((export_name("pv_render"))) void pv_render(float *out, uint32_t frames)
{
    static res_bus_t bus;
    uint32_t x, i;
    pv_ready();
    for (x = 0; x < frames; x += PV_BLOCK) {
        const uint32_t n = frames - x < PV_BLOCK ? frames - x : PV_BLOCK;
        __builtin_memset(&bus, 0, sizeof bus);            /* the bus cleared, as the FM-1 starts each block */
        tape_render(&bus, n);
        for (i = 0; i < n; i++)
            out[x + i] = 0.5f * (bus.b[i] + bus.d[i]);
    }
}
