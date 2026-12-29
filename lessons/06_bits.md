# 6. Bits

Treat a string as a long row of yes/no answers.

## The idea

Suppose you want to know which users visited today. Give each user a number and set that bit in today's value. Ten million users fit in 1.25 MB. "How many visited?" is a count of set bits. "Who came on both days?" is an AND of two values.

There is no new type. These commands read and write the same strings as `GET` and `SET`.

Bit 0 is the leftmost bit of the first byte, the one worth 128. For bit number `n`, the byte is `n // 8` and the mask is `128 >> (n % 8)`. The letter `h` is 01101000, so in the string `h` bits 1, 2 and 4 are set.

## Build it

| Command | Reply |
|---|---|
| `SETBIT key n 0\|1` | The old bit. Grows the value with zeros if needed |
| `GETBIT key n` | The bit. 0 past the end or with no key |
| `BITCOUNT key [start stop [BYTE\|BIT]]` | Set bits, optionally in part of the value |
| `BITOP AND\|OR\|XOR target key...` | The length of the result, stored in `target` |
| `BITOP NOT target key` | The same, with one source |

Offsets go from 0 to 2^32 - 1, which makes the largest value 512 MB. `BITCOUNT` ranges count bytes unless you say `BIT`, include both ends and allow negatives, so reuse your range function from lesson 3.

When `BITOP` gets values of different lengths, treat the short ones as if zeros followed. The result is as long as the longest. If every source is missing, remove the target.

## Counting quickly

Checking bits one at a time is slow. Two better ways:

- A table with the count for each of the 256 possible bytes.
- The processor's own instruction, which counts 64 bits at once. Python reaches it through `int.bit_count()`.

## Where people trip

- Numbering bits from the right. `GET` after `SETBIT` shows the mistake at once.
- Forgetting that one `SETBIT` at offset 4,000,000,000 reserves 500 MB.

## Check

```
python check.py 6
```

## Go further

Use bits to build a Bloom filter: a set that uses very little memory and is sometimes wrong when it says "yes", but never when it says "no". You can do it from a client with `SETBIT` and `GETBIT`.

Reference: [bits.py](../reference/commands/bits.py). Manual: [Bitmaps](https://redis.io/docs/latest/develop/data-types/bitmaps/).
