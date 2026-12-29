# 11. Snapshots

Save the whole dataset in one compact file and load it again.

## The idea

A snapshot stores the data itself, not its history. It is smaller than a log and faster to load, but you lose what changed after it was taken. Redis's format is called RDB, and replication uses it too.

## Layout

```
REDIS0011                  the word REDIS and a four-digit version
FA name value              a note about the file; may repeat
FE number                  the database that follows
FB size size               how many keys, and how many have deadlines
  FC <8 bytes>             a deadline in ms, little-endian, for the next key
  FD <4 bytes>             a deadline in seconds, little-endian
  type key value           repeat for each key
FF                         the end
<8 bytes>                  checksum, little-endian; all zeros means none
```

Type 0 is a string. The finished server also uses 1 for a list (a count, then strings) and 5 for a sorted set (a count, then a string and an 8-byte float for each member).

## Lengths

The top two bits of the first byte tell you how a length is stored:

| First byte | Length |
|---|---|
| `00xxxxxx` | The other 6 bits |
| `01xxxxxx` | Those 6 bits and the next byte |
| `10000000` | The next 4 bytes, big-endian |
| `10000001` | The next 8 bytes, big-endian |
| `11xxxxxx` | Not a length: the string is stored in a special way |

The special ways are 0, 1 and 2 for a little-endian signed integer of 1, 2 or 4 bytes, and 3 for LZF compression. Lengths are big-endian and nearly everything else is little-endian, so watch for that.

### A whole file, byte by byte

This file holds one key, `fruit`, with the value `plum`:

```text
52 45 44 49 53 30 30 31 31    REDIS0011
FE 00                         database 0
FB 01 00                      1 key, 0 with a deadline
00                            type 0: a string
05 66 72 75 69 74             5 bytes: fruit
04 70 6C 75 6D                4 bytes: plum
FF                            the end
00 00 00 00 00 00 00 00       no checksum
```

To look at a real file this way, use `xxd dump.rdb` on Linux and macOS, or `Format-Hex dump.rdb` in PowerShell.

### Reading a length

Write a small reader that remembers its place in the data. Everything else is built from `take` and `length`.

```python
import struct

class Reader:
    def __init__(self, data):
        self.data, self.at = data, 0

    def take(self, count):
        if self.at + count > len(self.data):
            raise ValueError("the file ends too early")
        self.at += count
        return self.data[self.at - count:self.at]

    def length(self):
        """Returns (number, special). When special is true, it is not a length."""
        first = self.take(1)[0]
        top, rest = first >> 6, first & 0b0011_1111
        if top == 0:
            return rest, False
        if top == 1:
            return rest << 8 | self.take(1)[0], False
        if top == 3:
            return rest, True
        if first == 0x80:
            return struct.unpack(">I", self.take(4))[0], False
        if first == 0x81:
            return struct.unpack(">Q", self.take(8))[0], False
        raise ValueError(f"unknown length byte {first:#x}")

    def string(self):
        number, special = self.length()
        if not special:
            return self.take(number)
        if number <= 2:
            return str(int.from_bytes(self.take(1 << number), "little", signed=True)).encode()
        raise NotImplementedError("LZF is next")

assert Reader(b"\x05").length() == (5, False)
assert Reader(b"\x42\xbc").length() == (700, False)
assert Reader(b"\x04plum").string() == b"plum"
assert Reader(b"\xc0\x85").string() == b"-123"
```

With that, loading is a loop: read one byte, and choose what to do by its value. Keep a deadline you have just read in a variable, use it for the next key, then clear it.

## LZF

After the marker come two lengths, packed and unpacked, and then the packed bytes. Read one control byte at a time:

- Below 32: copy the next `control + 1` bytes.
- Otherwise: copy from what you have already written. The top 3 bits are the length; if they are 7, add the next byte to them. Then add 2. The low 5 bits and one more byte say how far back to go, minus one.

Copy one byte at a time, because the copy may read bytes it has only just written. That is how a few bytes unpack to a long run of the same letter.

In code:

```python
def unpack_lzf(data, size):
    out, at = bytearray(), 0
    while at < len(data):
        control = data[at]
        at += 1
        if control < 32:
            out += data[at:at + control + 1]
            at += control + 1
            continue
        length = control >> 5
        if length == 7:
            length += data[at]
            at += 1
        back = ((control & 31) << 8 | data[at]) + 1
        at += 1
        for _ in range(length + 2):
            out.append(out[-back])
    if len(out) != size:
        raise ValueError("wrong size")
    return bytes(out)

# One literal "a", then "copy 19 bytes from 1 byte back".
assert unpack_lzf(b"\x00a\xe0\x0a\x00", 20) == b"a" * 20
```

`back` comes from the file, so it cannot be trusted. Before copying, check that it does not reach back past the start of `out`.

## Build it

- `--dbfilename` names the file inside `--dir`. Load it at startup. A missing file means an empty server.
- `CONFIG GET dir` and `CONFIG GET dbfilename`.
- `SAVE` writes the file and returns `OK`.
- Stop with a clear message if you meet a type you do not know. Its size is unknown too, so you cannot skip it.

Save to a temporary file, sync it, then rename it over the old one. A crash halfway then leaves the old file whole.

Streams have a complicated layout of their own. The finished server avoids it by storing them as `XADD` commands in an `FA` note, which other readers skip. The file remains valid, but another program will not see the streams.

## Check

```
python check.py 11
```

The tests build files by hand, byte by byte. [test_11_snapshots.py](../tests/test_11_snapshots.py) is worth reading when a length goes wrong.

## Test yourself

<details><summary>Log or snapshot: which loses less, and which starts faster?</summary>

The log loses less, about a second at worst with the default setting. The snapshot starts faster, because it loads values and does not have to repeat their history. That is why the append log keeps a snapshot as its base.
</details>

<details><summary>Why rename a temporary file instead of writing over the old one?</summary>

If the program dies halfway through, the old file is still complete. A rename within one folder happens in a single step: at any moment the name points to the whole old file or the whole new one.
</details>

<details><summary>A key in the file expired yesterday. Should you load it?</summary>

Either skip it or load it with its deadline, and let the check on access remove it. A client must not be able to see it either way.
</details>

## Go further

`SAVE` stops everything while it writes. Redis has `BGSAVE`, which forks: the child process has a frozen copy of memory and writes it while the parent carries on. The two share memory until one of them changes it. Try it on Linux or macOS with `os.fork`.

Reference: [rdb.py](../reference/rdb.py). Manual: [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/).
