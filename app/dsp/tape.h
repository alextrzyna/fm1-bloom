/* SPDX-License-Identifier: MPL-2.0 */
/* TAPE: reels of recorded sound kept in the firmware (8-bit mu-law at a third of the output's rate, the band of a worn
 * cassette), cut into slices. A deck plays them: deck 0 a slice a key (as recorded, or all at one speed), deck 1 one
 * slice at the pitch of the key (60: as recorded). Forwards or backwards, held or to the slice's end. */
#pragma once
#include <stdint.h>
#include "res.h"

#define TAPE_DECKS 3u               /* 0: slices (MIDI channel 5)  1: one slice at the key's pitch (channel 6)  2: the panel's, slices */
enum { TP_REEL, TP_SLICE, TP_SPEED, TP_REVERSE, TP_TONE, TP_LEVEL, TP_PAN, TP_ROOM, TP_ECHO, TP_ONESHOT, TP_CLEAN, TP_N };   /* CLEAN: past the tape's wow and hiss, not through them */

/* The reels: the six films kept in the firmware, then the eight slots of the person's own bank (docs/REELS-FORMAT.md),
 * which the Reels page lays in spare flash. A slot with no reel is "EMPTY", has no slices, and a note on it sounds
 * nothing. */
#define TAPE_FILMS 6u
#define TAPE_SLOTS 8u
/* the bank's bytes as the flash holds them: a pointer to n bytes in a row from a logical offset, or 0 (outside the
 * bank, or across the end of a run) */
typedef const uint8_t *(*tape_at_fn)(uint32_t logical, uint32_t n);

void tape_init(void);
/* takes the bank read through at, if every rule of the format holds (its CRC too: every block is decoded once, and the
 * work is bounded by the bank's size): the reels it holds, 0 for no bank (at 0: the bank dropped; a bank whose slots
 * are all empty is no bank here too, though reelbank.check and the page take it). Stops every voice first. From the main loop, with
 * tape_render not running meanwhile (the caller mutes). room: the bank's room in bytes (reelmap.h REEL_ROOM) */
int tape_bank_set(tape_at_fn at, uint32_t room);
uint32_t tape_reels(void);                           /* 14: the films and the slots */
const char *tape_reel_name(uint32_t reel);
uint32_t tape_slices(uint32_t reel);
/* a deck's settings, 0..127 each. SPEED: 64 as recorded, a semitone a step. TONE: 127 open. LEVEL: 100 as recorded */
void tape_set(uint32_t deck, uint32_t what, uint32_t v);
uint32_t tape_get(uint32_t deck, uint32_t what);     /* a deck's setting, as tape_set put it */
void tape_note_on(uint32_t deck, uint32_t note, uint32_t vel);   /* decks 0 and 2: note 36 (the panel's: 53, its first key) the first slice */
void tape_note_off(uint32_t deck, uint32_t note);
void tape_all_off(void);
uint32_t tape_active(void);
float tape_level(uint32_t deck);                     /* for a screen: how loud the deck is now, about 0..1 */
void tape_render(res_bus_t *bus, uint32_t n);        /* added: b, d the two sides; c the room's; e the delay's */
