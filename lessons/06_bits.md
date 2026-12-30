# 6. A million yes or no answers

Use single bits to remember who was here, in very little memory.

Nightowl wants to know how many different people visited today. Storing a list of names works, but a million names take a lot of room for a question with only two answers per person: was here, or was not.

Every user already has a number. So take a long row of bits, all 0, and when user 42 visits, set bit 42 to 1. A million users fit in 125 kilobytes.

## Finding one bit

Memory is handed out in bytes, and a byte has eight bits. So two small sums lead you to the right one: divide by 8 to find the byte, and the rest tells you the place inside it.

[Figure: Eight bits to a byte](https://jeyavardhan-l.github.io/creating-redis/bits.html#bitgrid) Click bits to switch them. The sums below show how the server finds the one you clicked, and the last line shows the same bytes as text.

Redis counts bits from the left. Bit 0 is the first bit of the first byte, the one that is worth 128. To touch just one bit, you use a *mask*: a byte in which only that bit is 1.

There is no new kind of value here. A bitmap is an ordinary string, and `GET` works on it.

## Step 1: set and read

```python new bits.py
"""Strings, used as long rows of bits. Bit 0 is the leftmost."""
from commands import MANY, command
from resp import ReplyError
from values import SYNTAX, positions, whole_number

BAD_OFFSET = "ERR bit offset is not an integer or out of range"


def read_offset(text):
    offset = whole_number(text, BAD_OFFSET)
    if not 0 <= offset < 2**32:
        raise ReplyError(BAD_OFFSET)
    return offset


@command("SETBIT", 3, writes=True)
def setbit(server, session, key, offset, bit):
    offset = read_offset(offset)
    if bit not in (b"0", b"1"):
        raise ReplyError("ERR bit is not an integer or out of range")
    data = bytearray(server.store.get(key, bytes) or b"")
    index, mask = offset // 8, 128 >> offset % 8
    if index >= len(data):
        data.extend(bytes(index + 1 - len(data)))   # grow with zeros
    old = 1 if data[index] & mask else 0
    if bit == b"1":
        data[index] |= mask
    else:
        data[index] &= ~mask
    server.store.put(key, bytes(data), keep_deadline=True)
    return old


@command("GETBIT", 2)
def getbit(server, session, key, offset):
    offset = read_offset(offset)
    data = server.store.get(key, bytes) or b""
    if offset // 8 >= len(data):
        return 0                    # past the end, everything is 0
    return 1 if data[offset // 8] & (128 >> offset % 8) else 0
```

`|` with the mask switches a bit on and leaves the other seven alone. `&` with the reversed mask switches it off.

> **Trap.** One `SETBIT` with offset 4,000,000,000 creates a value of 500 MB, because the string has to reach that far. Bitmaps suit numbers that are close together.

## Step 2: count

How many people came today? Count the ones. Python can treat the whole string as a single huge number and count its bits in one go, which is far quicker than a loop.

The range counts bytes, unless the client adds `BIT`.

```python add bits.py
@command("BITCOUNT", 1, 4)
def bitcount(server, session, key, *options):
    if len(options) == 1:
        raise ReplyError(SYNTAX)
    unit = options[2].upper() if len(options) == 3 else b"BYTE"
    if unit not in (b"BYTE", b"BIT"):
        raise ReplyError(SYNTAX)
    data = server.store.get(key, bytes) or b""
    number, size = int.from_bytes(data), len(data) * 8
    if options:
        scale = 8 if unit == b"BYTE" else 1
        low, high = positions(whole_number(options[0]),
                              whole_number(options[1]), size // scale)
        low, high = low * scale, high * scale
        number = number >> (size - high) & (2**(high - low) - 1)
    return number.bit_count()
```

The last sum cuts out a window: move the number right until the window's end is at the edge, then keep only as many bits as the window is wide.

## Step 3: combine days

"Who came on both days?" is a question about two bitmaps. Put one above the other and look at each column.

[Figure: Two days, one answer](https://jeyavardhan-l.github.io/creating-redis/bits.html#combine) Switch between AND, OR and XOR, and read the question that each one answers. Click a bit to change it.

If one value is shorter, act as if zeros followed it.

```python add bits.py
@command("BITOP", 3, MANY, writes=True)
def bitop(server, session, operation, target, *sources):
    operation = operation.upper()
    if operation not in (b"AND", b"OR", b"XOR", b"NOT"):
        raise ReplyError(SYNTAX)
    if operation == b"NOT" and len(sources) != 1:
        raise ReplyError("ERR BITOP NOT must be called with "
                         "a single source key.")
    values = [server.store.get(key, bytes) or b"" for key in sources]
    size = max(len(value) for value in values)
    if size == 0:
        server.store.delete(target)
        return 0
    first, *others = [int.from_bytes(v.ljust(size, b"\0")) for v in values]
    if operation == b"NOT":
        first ^= 2**(size * 8) - 1
    for other in others:
        if operation == b"AND":
            first &= other
        elif operation == b"OR":
            first |= other
        else:
            first ^= other
    server.store.put(target, first.to_bytes(size))
    return size
```

```python imports main.py
import bits
```

## See it work

```
python talk.py
6379> SETBIT monday 1 1
(number) 0
6379> SETBIT monday 2 1
(number) 0
6379> SETBIT monday 4 1
(number) 0
6379> BITCOUNT monday
(number) 3
6379> GET monday
"h"
```

The letter `h` is 01101000 in bits. Bits 1, 2 and 4 are set, and that is all a letter is.

```
python check.py 6
```

## Say it out loud

**In:** How would you count the daily visitors of a site with ten million users?

**Out:** Give every user a number and keep one bitmap per day. A visit sets one bit. Ten million bits are 1.25 MB, and counting the ones gives the number of visitors. Combining two days with AND shows who came back, and nobody is counted twice, because a bit that is already 1 stays 1.

## Test yourself

<details><summary>How much memory does it take to mark only user 80,000,000?</summary>

10 MB. The value has to reach that far, and everything before it is zeros. For a few scattered users, a list of numbers would be smaller.
</details>

<details><summary>SETBIT k 7 0 on a missing key: does it create the key?</summary>

Yes. The value grows to include bit 7, so you get one byte of zeros.
</details>

<details><summary>What could you build with SETBIT and GETBIT?</summary>

A *Bloom filter*. It answers "have I seen this before?" with very little memory. It is sometimes wrong when it says yes, and never when it says no.
</details>
