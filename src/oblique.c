/*
 * oblique.c — Zero-dependency, O(1) fortune deck reader, strfile builder,
 *             validator, and microbenchmark for cwmoriarty/oblique.
 *
 * Build:  cc -O3 -std=c11 -Wall -Wextra -o oblique src/oblique.c
 * Usage:
 *   oblique [deck]                  Draw one random card (O(1) .dat seek)
 *   oblique --list [deck]           Print all cards in deck
 *   oblique --build <deck ...>      Generate strfile v2 .dat indexes
 *   oblique --check <deck ...>      Validate decks & byte-exact .dat sync
 *   oblique --bench [deck] [N]      Benchmark N indexed draws in memory
 */

#if !defined(__APPLE__) && !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include <ctype.h>
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#if defined(__APPLE__) || defined(__FreeBSD__) || defined(__OpenBSD__) || defined(__NetBSD__)
#define HAVE_ARC4RANDOM 1
#else
#include <fcntl.h>
#include <unistd.h>
#endif

static uint32_t read_be32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8)  | (uint32_t)p[3];
}

static void write_be32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)((v >> 24) & 0xff);
    p[1] = (uint8_t)((v >> 16) & 0xff);
    p[2] = (uint8_t)((v >> 8)  & 0xff);
    p[3] = (uint8_t)(v & 0xff);
}

static uint32_t rand_uniform(uint32_t upper) {
    if (upper <= 1) return 0;
#ifdef HAVE_ARC4RANDOM
    return arc4random_uniform(upper);
#else
    uint32_t r = 0;
    uint32_t limit = UINT32_MAX - (UINT32_MAX % upper);
    int fd = open("/dev/urandom", O_RDONLY);
    if (fd >= 0) {
        do {
            if (read(fd, &r, sizeof(r)) != (ssize_t)sizeof(r)) {
                r = (uint32_t)rand();
                break;
            }
        } while (r >= limit);
        close(fd);
        return r % upper;
    }
    srand((unsigned)time(NULL));
    return (uint32_t)rand() % upper;
#endif
}

static uint8_t *read_entire_file(const char *path, size_t *out_len) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long sz = ftell(f);
    if (sz < 0) { fclose(f); return NULL; }
    rewind(f);
    uint8_t *buf = (uint8_t *)malloc((size_t)sz + 1);
    if (!buf) { fclose(f); return NULL; }
    size_t n = fread(buf, 1, (size_t)sz, f);
    fclose(f);
    if (n != (size_t)sz) { free(buf); return NULL; }
    buf[n] = '\0';
    *out_len = n;
    return buf;
}

typedef struct {
    uint32_t *offsets;
    uint32_t *lengths;
    uint32_t count;
    uint32_t longlen;
    uint32_t shortlen;
    uint32_t eof_pos;
} DeckIndex;

static void free_index(DeckIndex *idx) {
    free(idx->offsets);
    free(idx->lengths);
    memset(idx, 0, sizeof(*idx));
}

static int parse_deck_bytes(const uint8_t *data, size_t len, DeckIndex *out) {
    memset(out, 0, sizeof(*out));
    size_t cap = 128;
    out->offsets = (uint32_t *)malloc((cap + 1) * sizeof(uint32_t));
    out->lengths = (uint32_t *)malloc(cap * sizeof(uint32_t));
    if (!out->offsets || !out->lengths) { free_index(out); return -1; }

    size_t pos = 0;
    size_t cur_start = 0;
    size_t cur_len = 0;
    out->shortlen = UINT32_MAX;

    while (pos < len) {
        size_t line_start = pos;
        while (pos < len && data[pos] != '\n') pos++;
        if (pos < len && data[pos] == '\n') pos++;
        size_t line_len = pos - line_start;

        size_t trim = line_len;
        while (trim > 0 && (data[line_start + trim - 1] == '\n' ||
                            data[line_start + trim - 1] == '\r')) {
            trim--;
        }

        if (trim == 1 && data[line_start] == '%') {
            if (cur_len > 0 || out->count > 0 || line_start > 0) {
                if (out->count >= cap) {
                    cap *= 2;
                    out->offsets = (uint32_t *)realloc(out->offsets, (cap + 1) * sizeof(uint32_t));
                    out->lengths = (uint32_t *)realloc(out->lengths, cap * sizeof(uint32_t));
                    if (!out->offsets || !out->lengths) { free_index(out); return -1; }
                }
                out->offsets[out->count] = (uint32_t)cur_start;
                out->lengths[out->count] = (uint32_t)cur_len;
                if ((uint32_t)cur_len > out->longlen) out->longlen = (uint32_t)cur_len;
                if ((uint32_t)cur_len < out->shortlen) out->shortlen = (uint32_t)cur_len;
                out->count++;
            }
            cur_start = pos;
            cur_len = 0;
        } else {
            cur_len += line_len;
        }
    }

    if (cur_len > 0) {
        if (out->count >= cap) {
            cap *= 2;
            out->offsets = (uint32_t *)realloc(out->offsets, (cap + 1) * sizeof(uint32_t));
            out->lengths = (uint32_t *)realloc(out->lengths, cap * sizeof(uint32_t));
            if (!out->offsets || !out->lengths) { free_index(out); return -1; }
        }
        out->offsets[out->count] = (uint32_t)cur_start;
        out->lengths[out->count] = (uint32_t)cur_len;
        if ((uint32_t)cur_len > out->longlen) out->longlen = (uint32_t)cur_len;
        if ((uint32_t)cur_len < out->shortlen) out->shortlen = (uint32_t)cur_len;
        out->count++;
    }

    if (out->count == 0) out->shortlen = 0;
    out->offsets[out->count] = (uint32_t)pos;
    out->eof_pos = (uint32_t)pos;
    return 0;
}

static uint8_t *serialize_dat(const DeckIndex *idx, size_t *out_size) {
    size_t sz = 24 + (size_t)(idx->count + 1) * 4;
    uint8_t *buf = (uint8_t *)calloc(1, sz);
    if (!buf) return NULL;
    write_be32(buf + 0,  2u);              /* version */
    write_be32(buf + 4,  idx->count);      /* numstr */
    write_be32(buf + 8,  idx->longlen);    /* longlen */
    write_be32(buf + 12, idx->shortlen);   /* shortlen */
    write_be32(buf + 16, 0u);              /* flags */
    buf[20] = '%';                         /* delim */
    for (uint32_t i = 0; i <= idx->count; i++) {
        write_be32(buf + 24 + (size_t)i * 4, idx->offsets[i]);
    }
    *out_size = sz;
    return buf;
}

/* FNV-1a 64-bit hash of case-folded, trimmed entry for O(1) duplicate detection */
static uint64_t hash_entry_ci(const uint8_t *p, size_t len) {
    while (len > 0 && isspace((unsigned char)*p)) { p++; len--; }
    while (len > 0 && isspace((unsigned char)p[len - 1])) { len--; }
    uint64_t h = 14695981039346656037ULL;
    for (size_t i = 0; i < len; i++) {
        h ^= (uint64_t)(unsigned char)tolower((unsigned char)p[i]);
        h *= 1099511628211ULL;
    }
    return h;
}

static int entries_equal_ci(const uint8_t *a, size_t alen, const uint8_t *b, size_t blen) {
    while (alen > 0 && isspace((unsigned char)*a)) { a++; alen--; }
    while (alen > 0 && isspace((unsigned char)a[alen - 1])) { alen--; }
    while (blen > 0 && isspace((unsigned char)*b)) { b++; blen--; }
    while (blen > 0 && isspace((unsigned char)b[blen - 1])) { blen--; }
    if (alen != blen) return 0;
    for (size_t i = 0; i < alen; i++) {
        if (tolower((unsigned char)a[i]) != tolower((unsigned char)b[i])) return 0;
    }
    return 1;
}

static int cmd_draw(const char *deck) {
    char dat_path[4096];
    snprintf(dat_path, sizeof(dat_path), "%s.dat", deck);

    FILE *df = fopen(dat_path, "rb");
    if (df) {
        uint8_t hdr[24];
        if (fread(hdr, 1, 24, df) == 24) {
            uint32_t numstr = read_be32(hdr + 4);
            if (numstr > 0) {
                uint32_t pick = rand_uniform(numstr);
                uint8_t pair[8];
                if (fseek(df, (long)(24 + (size_t)pick * 4), SEEK_SET) == 0 &&
                    fread(pair, 1, 8, df) == 8) {
                    uint32_t start = read_be32(pair);
                    uint32_t next  = read_be32(pair + 4);
                    fclose(df);

                    FILE *tf = fopen(deck, "rb");
                    if (!tf) {
                        fprintf(stderr, "oblique: cannot open %s: %s\n", deck, strerror(errno));
                        return 1;
                    }
                    if (fseek(tf, (long)start, SEEK_SET) == 0 && next > start) {
                        size_t chunk = (size_t)(next - start);
                        char *buf = (char *)malloc(chunk + 1);
                        if (!buf) { fclose(tf); return 1; }
                        size_t got = fread(buf, 1, chunk, tf);
                        fclose(tf);
                        /* Strip trailing delimiter line "%\n" */
                        while (got > 0 && (buf[got - 1] == '\n' || buf[got - 1] == '\r')) got--;
                        if (got > 0 && buf[got - 1] == '%') {
                            got--;
                            while (got > 0 && (buf[got - 1] == '\n' || buf[got - 1] == '\r')) got--;
                        }
                        fwrite(buf, 1, got, stdout);
                        putchar('\n');
                        free(buf);
                        return 0;
                    }
                    fclose(tf);
                }
            }
        }
        fclose(df);
    }

    /* Fallback if .dat is absent: parse plain text deck directly */
    size_t len = 0;
    uint8_t *data = read_entire_file(deck, &len);
    if (!data) {
        fprintf(stderr, "oblique: cannot open %s: %s\n", deck, strerror(errno));
        return 1;
    }
    DeckIndex idx;
    if (parse_deck_bytes(data, len, &idx) != 0 || idx.count == 0) {
        fprintf(stderr, "oblique: empty or invalid deck %s\n", deck);
        free(data);
        free_index(&idx);
        return 1;
    }
    uint32_t pick = rand_uniform(idx.count);
    size_t n = idx.lengths[pick];
    const uint8_t *s = data + idx.offsets[pick];
    while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) n--;
    fwrite(s, 1, n, stdout);
    putchar('\n');
    free_index(&idx);
    free(data);
    return 0;
}

static int cmd_list(const char *deck) {
    size_t len = 0;
    uint8_t *data = read_entire_file(deck, &len);
    if (!data) {
        fprintf(stderr, "oblique: cannot open %s: %s\n", deck, strerror(errno));
        return 1;
    }
    DeckIndex idx;
    if (parse_deck_bytes(data, len, &idx) != 0) { free(data); return 1; }
    for (uint32_t i = 0; i < idx.count; i++) {
        size_t n = idx.lengths[i];
        const uint8_t *s = data + idx.offsets[i];
        while (n > 0 && (s[n - 1] == '\n' || s[n - 1] == '\r')) n--;
        printf("%03u  ", i + 1);
        fwrite(s, 1, n, stdout);
        putchar('\n');
    }
    free_index(&idx);
    free(data);
    return 0;
}

static int cmd_build_or_check(int check_only, int argc, char **argv) {
    int errors = 0;
    for (int i = 0; i < argc; i++) {
        const char *deck = argv[i];
        size_t len = 0;
        uint8_t *data = read_entire_file(deck, &len);
        if (!data) {
            fprintf(stderr, "ERROR: cannot read %s: %s\n", deck, strerror(errno));
            errors++;
            continue;
        }
        DeckIndex idx;
        if (parse_deck_bytes(data, len, &idx) != 0) {
            fprintf(stderr, "ERROR: failed to parse %s\n", deck);
            free(data);
            errors++;
            continue;
        }
        size_t dat_sz = 0;
        uint8_t *dat = serialize_dat(&idx, &dat_sz);
        if (!dat) { free_index(&idx); free(data); return 1; }

        char dat_path[4096];
        snprintf(dat_path, sizeof(dat_path), "%s.dat", deck);

        if (!check_only) {
            FILE *out = fopen(dat_path, "wb");
            if (!out || fwrite(dat, 1, dat_sz, out) != dat_sz) {
                fprintf(stderr, "ERROR: cannot write %s\n", dat_path);
                errors++;
            } else {
                printf("built %-12s (%3u strategies, %4zuB .dat)\n", deck, idx.count, dat_sz);
            }
            if (out) fclose(out);
        } else {
            if (memchr(data, '\r', len) != NULL) {
                fprintf(stderr, "ERROR: %s contains CRLF line endings\n", deck);
                errors++;
            }
            if (len < 3 || data[len - 3] != '\n' || data[len - 2] != '%' || data[len - 1] != '\n') {
                fprintf(stderr, "ERROR: %s must end with '\\n%%\\n'\n", deck);
                errors++;
            }
            /* Open-addressed hash table for O(N) duplicate detection */
            size_t tcap = 1;
            while (tcap < (size_t)idx.count * 2 + 8) tcap <<= 1;
            uint64_t *hashes = (uint64_t *)calloc(tcap, sizeof(uint64_t));
            int32_t *slots = (int32_t *)malloc(tcap * sizeof(int32_t));
            memset(slots, -1, tcap * sizeof(int32_t));

            for (uint32_t k = 0; k < idx.count; k++) {
                const uint8_t *s = data + idx.offsets[k];
                size_t slen = idx.lengths[k];
                size_t nonws = 0;
                for (size_t j = 0; j < slen; j++) {
                    if (!isspace((unsigned char)s[j])) { nonws = 1; break; }
                }
                if (!nonws) {
                    fprintf(stderr, "ERROR: %s empty fortune at #%u\n", deck, k + 1);
                    errors++;
                    continue;
                }
                uint64_t h = hash_entry_ci(s, slen);
                size_t slot = (size_t)h & (tcap - 1);
                while (slots[slot] != -1) {
                    int prev = slots[slot];
                    if (hashes[slot] == h &&
                        entries_equal_ci(s, slen, data + idx.offsets[prev], idx.lengths[prev])) {
                        fprintf(stderr, "ERROR: %s duplicate entry #%u (matches #%d)\n",
                                deck, k + 1, prev + 1);
                        errors++;
                        break;
                    }
                    slot = (slot + 1) & (tcap - 1);
                }
                if (slots[slot] == -1) {
                    slots[slot] = (int32_t)k;
                    hashes[slot] = h;
                }
            }
            free(hashes);
            free(slots);

            size_t disk_sz = 0;
            uint8_t *disk_dat = read_entire_file(dat_path, &disk_sz);
            if (!disk_dat) {
                fprintf(stderr, "ERROR: missing %s\n", dat_path);
                errors++;
            } else {
                if (disk_sz != dat_sz || memcmp(disk_dat, dat, dat_sz) != 0) {
                    fprintf(stderr, "ERROR: %s is out of sync with %s\n", dat_path, deck);
                    errors++;
                }
                free(disk_dat);
            }
            if (idx.shortlen < 2) {
                fprintf(stderr, "ERROR: %s suspiciously short entry (shortlen=%u)\n",
                        deck, idx.shortlen);
                errors++;
            }
        }

        free(dat);
        free_index(&idx);
        free(data);
    }

    if (check_only && errors == 0) {
        printf("OK: validated %d fortune decks and .dat indexes.\n", argc);
    }
    return errors == 0 ? 0 : 1;
}

static int cmd_bench(const char *deck, long iters) {
    size_t len = 0;
    uint8_t *data = read_entire_file(deck, &len);
    if (!data) {
        fprintf(stderr, "oblique: cannot open %s: %s\n", deck, strerror(errno));
        return 1;
    }
    DeckIndex idx;
    if (parse_deck_bytes(data, len, &idx) != 0 || idx.count == 0) {
        free(data);
        return 1;
    }
    struct timespec t0, t1;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    uint64_t state = 0x9e3779b97f4a7c15ULL;
    volatile uint64_t sink = 0;
    for (long i = 0; i < iters; i++) {
        /* xorshift64* for deterministic in-memory draw microbenchmark */
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        uint32_t pick = (uint32_t)(((state * 2685821657736338717ULL) >> 32) % idx.count);
        sink += data[idx.offsets[pick]] + idx.lengths[pick];
    }
    clock_gettime(CLOCK_MONOTONIC, &t1);
    double secs = (double)(t1.tv_sec - t0.tv_sec) + (double)(t1.tv_nsec - t0.tv_nsec) * 1e-9;
    double ns_per_draw = (secs * 1e9) / (double)iters;
    double m_per_sec = ((double)iters / secs) / 1e6;
    printf("deck=%s cards=%u iters=%ld elapsed=%.3fms (%.1f ns/draw, %.1fM draws/sec, checksum=%llu)\n",
           deck, idx.count, iters, secs * 1000.0, ns_per_draw, m_per_sec, (unsigned long long)sink);
    free_index(&idx);
    free(data);
    return 0;
}

int main(int argc, char **argv) {
    if (argc >= 2 && strcmp(argv[1], "--help") == 0) {
        puts("Usage:\n"
             "  oblique [deck]                Draw one random card (default: field-deck)\n"
             "  oblique --list [deck]         List all cards in deck\n"
             "  oblique --build <deck ...>    Compile strfile v2 .dat indexes\n"
             "  oblique --check <deck ...>    Validate decks and .dat sync\n"
             "  oblique --bench [deck] [N]    Benchmark N indexed draws");
        return 0;
    }
    if (argc >= 3 && strcmp(argv[1], "--build") == 0) {
        return cmd_build_or_check(0, argc - 2, argv + 2);
    }
    if (argc >= 3 && strcmp(argv[1], "--check") == 0) {
        return cmd_build_or_check(1, argc - 2, argv + 2);
    }
    if (argc >= 2 && strcmp(argv[1], "--list") == 0) {
        return cmd_list(argc >= 3 ? argv[2] : "field-deck");
    }
    if (argc >= 2 && strcmp(argv[1], "--bench") == 0) {
        const char *deck = argc >= 3 ? argv[2] : "field-deck";
        long iters = argc >= 4 ? atol(argv[3]) : 1000000L;
        return cmd_bench(deck, iters > 0 ? iters : 1000000L);
    }
    return cmd_draw(argc >= 2 ? argv[1] : "field-deck");
}
