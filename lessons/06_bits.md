# 6. Bits

Treat a string as a long row of yes/no answers.

## The idea

Suppose you want to know which users visited today. Give each user a number and set that bit in today's value. Ten million users fit in 1.25 MB. "How many visited?" is a count of set bits. "Who came on both days?" is an AND of two values.

There is no new type. These commands read and write the same strings as `GET` and `SET`.

Bit 0 is the leftmost bit of the first byte, the one worth 128. For bit number `n`, the byte is `n // 8` and the mask is `128 >> (n % 8)`. The letter `h` is 01101000, so in the string `h` bits 1, 2 and 4 are set.

## Finding one bit

Where is bit 10?

```text
bit number   0 1 2 3 4 5 6 7   8 9 10 11 12 13 14 15
byte         ------- 0 -----   ---------- 1 --------
                                   ^
10 // 8 = 1      the second byte
10 %  8 = 2      the third bit from the left
128 >> 2 = 32    the mask, 00100000
```

To read the bit, use `byte & 32`. To set it, `byte | 32`. To clear it, `byte & ~32`.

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

## Step by step

**Set and read.** Python's `bytes` cannot be changed in place, so work on a `bytearray` and store the result.

```python
def set_bit(value, number, bit):
    """Returns the new value and the bit that was there before."""
    data = bytearray(value)
    index, mask = number // 8, 128 >> number % 8
    if index >= len(data):
        data.extend(bytes(index + 1 - len(data)))
    old = 1 if data[index] & mask else 0
    data[index] = data[index] | mask if bit else data[index] & ~mask
    return bytes(data), old

value = b""
for number in (1, 2, 4):
    value, old = set_bit(value, number, 1)
    assert old == 0
assert value == b"h"
assert set_bit(b"h", 1, 0) == (b"(", 1)
assert set_bit(b"", 23, 1) == (b"\x00\x00\x01", 0)
```

**Combine.** Make the values equally long first, by adding zeros on the right.

```python
def combine(values, operation):
    size = max(map(len, values))
    result, *rest = [v.ljust(size, b"\0") for v in values]
    for other in rest:
        result = bytes(operation(a, b) for a, b in zip(result, other))
    return result

assert combine([b"\xf0\xff", b"\x3c"], lambda a, b: a & b) == b"\x30\x00"
assert combine([b"\xf0\xff", b"\x3c"], lambda a, b: a | b) == b"\xfc\xff"
```

This handles one byte at a time. The finished server turns each value into one large integer and combines those in a single step, which is much faster in Python.

**Count part of a value.** With `BYTE`, slice and count. With `BIT`, the range can begin and end inside a byte, so the bits outside it have to be removed first.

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

## Test yourself

<details><summary>How much memory does it take to mark only user 80,000,000?</summary>

10 MB. The value has to reach that far, and everything before it is zeros. Bitmaps suit numbers that are close together. For a few scattered ones, use another structure.
</details>

<details><summary>SETBIT k 7 0 on a missing key: does it create the key?</summary>

Yes. The value grows to include bit 7, so you get one zero byte.
</details>

<details><summary>Why does BITOP AND treat a short value as if zeros followed?</summary>

Reading a bit past the end gives 0. The combined result should agree with combining the bits one by one, so the missing part counts as zeros.
</details>

## Go further

Use bits to build a Bloom filter: a set that uses very little memory and is sometimes wrong when it says "yes", but never when it says "no". You can do it from a client with `SETBIT` and `GETBIT`.

Reference: [bits.py](../reference/commands/bits.py). Manual: [Bitmaps](https://redis.io/docs/latest/develop/data-types/bitmaps/).
