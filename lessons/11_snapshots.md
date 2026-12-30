# 11. A photograph of everything

Save all your data in one compact file, and read it back in.

If the log from chapter 10 is a diary, then finding out what's in stock today means reading it from the first page. A *snapshot* is more like a photograph. It shows you how things are right now, though not how they got that way. It's smaller and it loads faster, but anything that happens after you've taken it isn't in the picture.

Redis calls its snapshot format RDB. You'll need it again in the next chapter, because it's also how a second server gets its first copy of the data.

## A file, byte by byte

This isn't a text file. Every byte has a job, and each one tells you what to expect next.

[Figure: A whole snapshot](https://jeyavardhan-l.github.io/creating-redis/snapshots.html#rdbfile) This file holds a single key, fruit, with the value plum. Click any part to find out what it's for.

| Byte | What follows |
|---|---|
| `FA` | A note about the file: a name and a value |
| `FE` | The number of the database |
| `FB` | Two sizes: how many keys, and how many of them have deadlines |
| `FC` | A deadline in milliseconds, 8 bytes, for the next key |
| `FD` | A deadline in seconds, 4 bytes, for the next key |
| `00`, `01`, `05` | A key with a string, a list or a sorted set |
| `FF` | The end, then 8 bytes of checksum |

## Lengths that grow only when needed

Most strings are short, so spending eight bytes on every length would be a waste. Redis uses the first two bits of a length to say how many bytes the length itself takes up.

[Figure: How a length is stored](https://jeyavardhan-l.github.io/creating-redis/snapshots.html#lengths) Move the slider and watch it jump from one byte to two, and then to five.

There's a fourth pattern, `11`, and it doesn't stand for a length at all. It means the string that follows is packed in a special way, either as a small number or compressed.

> **Trap.** Lengths are stored with the largest byte first, while nearly everything else in the file has the smallest byte first. In Python's `struct` module, that's `>` for the first kind and `<` for the second.

## Step 1: a reader that remembers its place

```python new rdb.py
"""Snapshots, in the RDB file format."""
import os
import struct
from collections import deque
from pathlib import Path

from commands import command
from resp import OK, encode_command, take_command
from sorted_sets import SortedSet
from streams import Stream, show_id

STRING, LIST, SORTED_SET = 0, 1, 5
NOTE, SIZES, EXPIRE_MS, EXPIRE_S, DATABASE, END = range(0xFA, 0x100)


class Reader:
    def __init__(self, data):
        self.data, self.at = data, 0

    def take(self, count):
        if self.at + count > len(self.data):
            raise ValueError("the snapshot ends too early")
        self.at += count
        return self.data[self.at - count:self.at]

    def number(self, layout):
        """One number, in the notation of Python's struct module."""
        return struct.unpack(layout, self.take(struct.calcsize(layout)))[0]

    def length(self):
        """(number, False), or (kind, True) for a specially packed string."""
        first = self.take(1)[0]
        pattern, rest = first >> 6, first & 0b111111
        if pattern == 0b00:
            return rest, False
        if pattern == 0b01:
            return rest << 8 | self.take(1)[0], False
        if pattern == 0b11:
            return rest, True
        return self.number(">Q" if first == 0x81 else ">I"), False

    def string(self):
        size, special = self.length()
        if not special:
            return self.take(size)
        if size < 3:                # a small number, in 1, 2 or 4 bytes
            return b"%d" % self.number(("<b", "<h", "<i")[size])
        if size == 3:
            packed, full = self.length()[0], self.length()[0]
            return unpack_lzf(self.take(packed), full)
        raise ValueError("unknown kind of string")
```

The rest of the loading code is built out of these four little functions.

## Step 2: unpack compressed strings

Redis squeezes long strings with a simple method called LZF. The packed data is a row of instructions, and there are only two kinds. One says "here are some new bytes, copy them". The other says "go back this far in what you've already written, and repeat that many bytes".

```python add rdb.py
def unpack_lzf(data, size):
    out, at = bytearray(), 0
    while at < len(data):
        control = data[at]
        at += 1
        if control < 32:            # new bytes follow
            out += data[at:at + control + 1]
            at += control + 1
            continue
        count = control >> 5        # repeat something from before
        if count == 7:
            count += data[at]
            at += 1
        back = ((control & 31) << 8 | data[at]) + 1
        at += 1
        if back > len(out):
            raise ValueError("bad compressed string")
        for _ in range(count + 2):
            out.append(out[-back])
    if len(out) != size:
        raise ValueError("bad compressed string")
    return bytes(out)
```

The loop at the end copies one byte at a time on purpose, because the bytes you're repeating may include ones that were written just a moment ago. That's how five bytes can turn into a long run of the same letter:

```python try
from rdb import Reader, unpack_lzf

assert Reader(b"\x05").length() == (5, False)
assert Reader(b"\x42\xbc").length() == (700, False)
assert Reader(b"\x04plum").string() == b"plum"
assert Reader(b"\xc0\x85").string() == b"-123"
# one new "a", then: go back 1 byte and repeat 19 times
assert unpack_lzf(b"\x00a\xe0\x0a\x00", 20) == b"a" * 20
```

## Step 3: load

Loading is one loop that reads a byte and lets it decide what to do. The only thing to remember is that a deadline comes before its key, so you have to hang on to it until the key shows up.

```python add rdb.py
STREAMS = b"kvlab-streams"          # our own note, explained in step 4


def load(data, server, session):
    reader, store = Reader(data), server.store
    if reader.take(5) != b"REDIS":
        raise ValueError("this is not a snapshot")
    reader.take(4)                  # the version
    deadline = None
    while (kind := reader.take(1)[0]) != END:
        if kind == NOTE:
            name, value = reader.string(), reader.string()
            if name == STREAMS:
                run_commands(value, server, session)
        elif kind == DATABASE:
            reader.length()
        elif kind == SIZES:
            reader.length(), reader.length()
        elif kind == EXPIRE_MS:
            deadline = reader.number("<Q")
        elif kind == EXPIRE_S:
            deadline = reader.number("<I") * 1000
        else:
            key = reader.string()
            store.put(key, read_value(reader, kind))
            if deadline is not None:
                store.set_deadline(key, deadline)
            deadline = None


def read_value(reader, kind):
    if kind == STRING:
        return reader.string()
    if kind == LIST:
        return deque(reader.string() for _ in range(reader.length()[0]))
    if kind == SORTED_SET:
        names = SortedSet()
        for _ in range(reader.length()[0]):
            name = reader.string()
            names.add(name, reader.number("<d"))
        return names
    raise ValueError(f"cannot read values of kind {kind}")


def run_commands(data, server, session):
    at = 0
    while (found := take_command(data, at)) is not None:
        words, at = found
        server.dispatch(session, words)
```

If you meet a kind you don't know, stop. You can't skip over it, because you have no idea how long it is.

## Step 4: save

Writing is the same thing backwards, and it's shorter, since you get to pick the simplest form every time.

I've taken a shortcut with streams. Their layout in RDB is complicated, so this server writes them as `XADD` commands and tucks those into a note. Programs skip notes they don't recognise, so it's still a valid RDB file. Just be aware that no other program will see your streams.

```python add rdb.py
def pack_length(number):
    if number < 2**6:
        return bytes([number])
    if number < 2**14:
        return struct.pack(">H", 0b01 << 14 | number)
    if number < 2**32:
        return b"\x80" + struct.pack(">I", number)
    return b"\x81" + struct.pack(">Q", number)


def pack_string(data):
    return pack_length(len(data)) + data


def pack_value(value):
    if isinstance(value, bytes):
        return STRING, pack_string(value)
    size = pack_length(len(value))
    if isinstance(value, deque):
        return LIST, size + b"".join(map(pack_string, value))
    return SORTED_SET, size + b"".join(
        pack_string(name) + struct.pack("<d", score)
        for score, name in value.order)


def stream_commands(store, key):
    stream = store.data[key]
    for entry_id, fields in zip(stream.ids, stream.fields):
        yield encode_command([b"XADD", key, show_id(entry_id), *fields])
    if key in store.deadlines:
        yield encode_command([b"PEXPIREAT", key, store.deadlines[key]])


def dump(store):
    """The whole store, as the bytes of a snapshot."""
    out, streams = [b"REDIS0011"], []
    for key in store.live_keys():
        if isinstance(store.data[key], Stream):
            streams += stream_commands(store, key)
            continue
        if len(out) == 1:
            out.append(bytes([DATABASE, 0]))
        if key in store.deadlines:
            out.append(bytes([EXPIRE_MS])
                       + struct.pack("<Q", store.deadlines[key]))
        kind, body = pack_value(store.data[key])
        out.append(bytes([kind]) + pack_string(key) + body)
    if streams:
        out.append(bytes([NOTE]) + pack_string(STREAMS)
                   + pack_string(b"".join(streams)))
    return b"".join(out) + bytes([END]) + bytes(8)
```

The eight zero bytes at the end mean "no checksum", and Redis is fine with that.

## Step 5: never destroy the old picture

Imagine the power going out while you're writing the file. If you were writing over the old snapshot, you'd now have half a new one and nothing else. So write to a second file, force it onto the disk, and then rename it. A rename happens in a single step, so the name always points to a complete file, whether that's the old one or the new one.

```python add rdb.py
def path_of(options):
    return Path(options.dir) / options.dbfilename


@command("SAVE", 0)
def save(server, session):
    path = path_of(server.options)
    beside = path.with_name(path.name + ".tmp")
    with open(beside, "wb") as file:
        file.write(dump(server.store))
        file.flush()
        os.fsync(file.fileno())
    os.replace(beside, path)
    return OK
```

## Step 6: load at startup

If there's a log, it's more up to date than the snapshot, so the log wins. If there's no file at all, you just start empty.

```python replace server.py Server.load
    def load(self):
        """Fill the store from disk."""
        self.loading = self.store.ignore_deadlines = True
        snapshot = rdb.path_of(self.options)
        if self.options.appendonly == "yes":
            log = AppendLog(self.options)
            log.open(self, Session())
            self.log = log
        elif snapshot.exists():
            rdb.load(snapshot.read_bytes(), self, Session())
        self.loading = self.store.ignore_deadlines = False
```

```python imports server.py
import rdb
```

```python extend main.py add_options
    parser.add_argument("--dbfilename", default="dump.rdb")
```

## See it work

```
python workspace/main.py --dir workspace
```

```
python talk.py
6379> SET fruit plum
OK
6379> SAVE
OK
```

Restart the server, and `GET fruit` still works. If you're curious what the file looks like inside, run this in PowerShell, or use `xxd workspace/dump.rdb` on macOS and Linux:

```
Format-Hex workspace/dump.rdb
```

```
python check.py 11
```

For this one, the checker builds its own files byte by byte and has your server read them.

## Say it out loud

**In:** Snapshot or log: which one would you use?

**Out:** It depends on what you can afford to lose. The log loses very little, about a second with the default setting, but it's big and slow to load. The snapshot is compact and loads fast, but you lose everything that happened after it. Redis can also use both, with a snapshot as the starting point and a log of the changes since then.

## Test yourself

<details><summary>SAVE takes three seconds on a big dataset. What do clients notice?</summary>

They all wait, because there's only one thread. Redis has `BGSAVE` to get around this. It makes a copy of its own process, and the copy writes the file while the original goes on answering clients.
</details>

<details><summary>A key in the file expired yesterday. What should happen?</summary>

No client should ever see it. Your server loads it along with its deadline, and the check on access gets rid of it.
</details>

<details><summary>Why not just write the new file over the old one?</summary>

If you crash halfway through, you've lost both the old data and the new.
</details>
