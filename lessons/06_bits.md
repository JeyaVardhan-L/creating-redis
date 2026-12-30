# 6. A million yes or no answers

Remember who was here today, using a single bit per person.

Nightowl wants to know how many different people visited today. You could keep a list of names, but a million names take up a lot of room when all you want to know about each person is whether they came or not.

Every user already has a number. So imagine a long row of bits that all start at 0, and when user 42 drops by, you set bit 42 to 1. A million users fit into 125 kilobytes this way, which is less than most photos on your phone.

## Finding one bit

Computers hand out memory in bytes, and there are eight bits in a byte. To find a bit, divide its number by 8. The result tells you which byte it's in, and the remainder tells you the place inside that byte.

[Figure: Eight bits to a byte](https://jeyavardhan-l.github.io/creating-redis/bits.html#bitgrid) Click the bits to switch them on and off. Underneath you'll see how the server finds the one you clicked, and what the same bytes look like as text.

Redis counts bits from the left, so bit 0 is the first bit of the first byte, the one that's worth 128. To change one bit without disturbing its neighbours, you use a *mask*, which is a byte where only that bit is 1.

You don't need a new kind of value for any of this. A bitmap is a plain string, and `GET` works on it.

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

Using `|` with the mask switches a bit on and leaves the other seven alone. Using `&` with the mask flipped around switches it off.

> **Trap.** A single `SETBIT` with offset 4,000,000,000 creates a 500 MB value, because the string has to be long enough to reach that bit. Bitmaps are great when your numbers sit close together, and terrible when they don't.

## Step 2: count

To find out how many people came, count the ones. You could loop over the bytes, but Python can treat the whole string as one gigantic number and count its bits in one go, which is much faster.

A range is counted in bytes, unless the client adds `BIT`.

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

That last calculation cuts out a window. It shifts the number to the right until the end of the window lines up with the edge, and then keeps only as many bits as the window is wide.

## Step 3: combine days

Suppose you want to know who came on both days. Put the two bitmaps on top of each other and go through them column by column.

[Figure: Two days, one answer](https://jeyavardhan-l.github.io/creating-redis/bits.html#combine) Switch between AND, OR and XOR and see which question each of them answers. You can click a bit to change it.

If one of the values is shorter, pretend there are zeros after it.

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

You marked users 1, 2 and 4 and ended up with the letter `h`. That's because `h` is stored as 01101000, with bits 1, 2 and 4 switched on.

```
python check.py 6
```

## Say it out loud

**In:** How would you count the daily visitors of a site with ten million users?

**Out:** I'd give every user a number and keep one bitmap per day. A visit sets one bit, ten million bits are 1.25 MB, and counting the ones gives the number of visitors. Combining two days with AND shows who came back. Nobody gets counted twice either, because setting a bit that's already 1 doesn't change anything.

## Test yourself

<details><summary>How much memory does it take to mark only user 80,000,000?</summary>

10 MB, nearly all of it zeros, because the value has to reach that far. If you only have a few scattered users, a plain list of numbers would be smaller.
</details>

<details><summary>Does SETBIT k 7 0 create the key if it's missing?</summary>

Yes. The value grows until it includes bit 7, so you get one byte of zeros.
</details>

<details><summary>What else could you build with SETBIT and GETBIT?</summary>

Have a look at *Bloom filters*. They answer "have I seen this before?" with very little memory. When one says no, you can trust it. When it says yes, it's occasionally wrong.
</details>
