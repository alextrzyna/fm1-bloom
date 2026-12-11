/* SPDX-License-Identifier: MPL-2.0 */
/* The packed reels: dsp/tape.c's unpacker gives the same mu-law bytes as tools/tapepack.py's, read as a voice reads
 * them: forwards, backwards and from anywhere. tape_pack BYTES.bin (tapepack.py --unpack) */
#include <stdio.h>
#include <stdlib.h>
#include "../dsp/tape.c"

int main(int argc, char **argv)
{
    static tblock_t c;
    FILE *f = argc > 1 ? fopen(argv[1], "rb") : NULL;
    uint8_t *want = malloc(TAPE_LEN);
    unsigned long bad = 0, j;
    if (!f || !want || fread(want, 1, TAPE_LEN, f) != TAPE_LEN) {
        printf("FAIL tape_pack: cannot read %u bytes\n", TAPE_LEN);
        return 1;
    }
    c.blk[0] = c.blk[1] = TB_NONE;
    for (j = 0; j + 1u < TAPE_LEN; j++)
        bad += tape_at(&c, (uint32_t)j) != want[j] || tape_at(&c, (uint32_t)j + 1u) != want[j + 1u];
    for (j = TAPE_LEN - 1u; j > 0; j--)
        bad += tape_at(&c, (uint32_t)j) != want[j] || tape_at(&c, (uint32_t)j - 1u) != want[j - 1u];
    for (j = 0; j < 200000ul; j++) {
        const uint32_t r = (uint32_t)((j * 2654435761ul) % TAPE_LEN);
        bad += tape_at(&c, r) != want[r];
    }
    printf("%s the packed reels unpack as packed: %u samples forwards, backwards and anywhere (%lu wrong)\n", bad ? "FAIL" : "ok  ", TAPE_LEN, bad);
    return bad != 0;
}
