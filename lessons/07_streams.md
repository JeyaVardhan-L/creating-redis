# 7. A log everyone can read

Keep events in order, and let many readers follow at their own speed.

Every sale at Nightowl interests several programs. One sends emails, one updates the "hot tonight" board, one looks for fraud. A list does not work here: when one program pops a sale, the others never see it.

A *stream* is a log. Entries are added at the end and they stay. Reading takes nothing away.

## Each reader keeps its own place

So how does a reader know what is new? Every entry has an ID, and the IDs always go up. The reader remembers the last ID it saw and asks for everything after it. The server stores nothing about its readers.

[Figure: One log, two readers](https://jeyavardhan-l.github.io/creating-redis/streams.html#readers) Add some sales and let the two readers catch up at different times. Neither of them can take anything from the other.

A new reader can join at any time and start from the beginning. A reader that crashed goes on from the last ID it wrote down.

## IDs that only go up

An ID is two numbers, `milliseconds-sequence`. The first is a clock time. The second tells apart entries from the same millisecond.

The client can choose the whole ID, half of it, or leave it to the server:

| Client sends | You store |
|---|---|
| `5-3` | `5-3`, if that is above the last ID |
| `5-*` | The next free number in millisecond 5 |
| `*` | The current time and the next free number |

[Figure: Which ID comes next?](https://jeyavardhan-l.github.io/creating-redis/streams.html#nextid) Try some IDs against this stream. A few of the examples are refused, and the text says why.

The rule "always up" buys a lot. The log is sorted without any work, so finding a position is the halving from chapter 4. And a reader that asks for "after 5-2" can be sure that nothing will ever appear before that point.

## Step 1: read and choose IDs

Keep an ID as a pair of numbers. As text, `10-0` would come before `9-0`.

```python new streams.py
"""Append-only logs. Every entry has an ID, and IDs only go up."""
from bisect import bisect_left, bisect_right

from commands import MANY, command
from resp import NULL_ARRAY, ReplyError
from store import KINDS, now_ms
from values import SYNTAX, whole_number
from waiting import Wait

BAD_ID = "ERR Invalid stream ID specified as stream command argument"
TOO_SMALL = ("ERR The ID specified in XADD is equal or smaller than "
             "the target stream top item")
HIGHEST = 2**64 - 1


class Stream:
    def __init__(self):
        self.ids = []               # pairs: (milliseconds, sequence)
        self.fields = []            # what each entry holds
        self.last_id = (0, 0)

    def __len__(self):
        return len(self.ids)

    def append(self, entry_id, fields):
        self.ids.append(entry_id)
        self.fields.append(fields)
        self.last_id = entry_id


KINDS[Stream] = "stream"


def read_id(text, missing=0):
    """5-3 becomes (5, 3). For a plain 5, `missing` fills the gap."""
    parts = text.split(b"-")
    for part in parts:
        if not part.isdigit() or len(part) > 20 or int(part) > HIGHEST:
            raise ReplyError(BAD_ID)
    if len(parts) > 2:
        raise ReplyError(BAD_ID)
    return int(parts[0]), int(parts[1]) if len(parts) == 2 else missing


def show_id(entry_id):
    return "%d-%d" % entry_id


def next_id(text, last, now):
    if text == b"*":
        time = max(now, last[0])    # the clock may have been set back
    elif text.endswith(b"-*"):
        time = read_id(text[:-2])[0]
    else:
        chosen = read_id(text)
        if chosen == (0, 0):
            raise ReplyError("ERR The ID specified in XADD must be "
                             "greater than 0-0")
        if chosen <= last:
            raise ReplyError(TOO_SMALL)
        return chosen
    if time < last[0]:
        raise ReplyError(TOO_SMALL)
    return time, last[1] + 1 if time == last[0] else 0
```

`next_id` gets the last ID and the time as arguments, so you can test it without a stream and without a clock:

```python try
from streams import next_id, read_id

assert read_id(b"9-0") < read_id(b"10-0")
assert next_id(b"5-*", (5, 2), now=0) == (5, 3)
assert next_id(b"6-*", (5, 2), now=0) == (6, 0)
assert next_id(b"0-*", (0, 0), now=0) == (0, 1)
assert next_id(b"*", (900, 4), now=800) == (900, 5)
```

The fourth line is worth a look. An empty stream has the last ID `0-0`, and that makes the first automatic ID `0-1` without a special case.

## Step 2: add and read back

Work out the ID before you create the stream. A refused `XADD` must not leave an empty stream behind.

```python add streams.py
@command("XADD", 4, MANY, writes=True)
def xadd(server, session, key, wanted, *fields):
    if len(fields) % 2:
        raise ReplyError("ERR wrong number of arguments for 'xadd' command")
    stream = server.store.get(key, Stream)
    last = stream.last_id if stream else (0, 0)
    entry_id = next_id(wanted, last, now_ms())
    server.store.get_or_create(key, Stream).append(entry_id, list(fields))
    server.store.changed(key)
    server.log_as = [b"XADD", key, show_id(entry_id), *fields]
    return show_id(entry_id)


@command("XLEN", 1)
def xlen(server, session, key):
    return len(server.store.get(key, Stream) or ())


def entries(stream, low, high, count=None):
    if count is not None:
        high = min(high, low + count)
    return [[show_id(stream.ids[i]), stream.fields[i]]
            for i in range(low, high)]


@command("XRANGE", 3, 5)
def xrange(server, session, key, start, end, *options):
    count = None
    if options:
        if len(options) != 2 or options[0].upper() != b"COUNT":
            raise ReplyError(SYNTAX)
        count = max(whole_number(options[1]), 0)
    # A "(" in front leaves that ID itself out.
    find_low = bisect_right if start[:1] == b"(" else bisect_left
    find_high = bisect_left if end[:1] == b"(" else bisect_right
    start, end = start.removeprefix(b"("), end.removeprefix(b"(")
    first = (0, 0) if start == b"-" else read_id(start)
    last = (HIGHEST, HIGHEST) if end == b"+" else read_id(end, HIGHEST)
    stream = server.store.get(key, Stream)
    if stream is None:
        return []
    return entries(stream, find_low(stream.ids, first),
                   find_high(stream.ids, last), count)
```

In `XRANGE`, `-` means the lowest ID and `+` the highest. A plain `7` as an end means "all of millisecond 7", which is why `read_id` gets the highest sequence for the gap.

## Step 3: follow a stream

`XREAD` asks several streams at once: first all the names, then all the IDs. With `BLOCK` it can wait, and the `Wait` from chapter 3 does that without any change to the server.

```python add streams.py
def read_options(words):
    """Splits XREAD's words into count, block, names and IDs."""
    words, count, block = list(words), None, None
    while words and words[0].upper() != b"STREAMS":
        option = words.pop(0).upper()
        if option not in (b"COUNT", b"BLOCK") or not words:
            raise ReplyError(SYNTAX)
        number = whole_number(words.pop(0))
        if number < 0:
            raise ReplyError("ERR timeout is negative")
        if option == b"COUNT":
            count = number or None
        else:
            block = number
    names = words[1:]
    if not names or len(names) % 2:
        raise ReplyError("ERR Unbalanced 'xread' list of streams: for each "
                         "stream key an ID, '+', or '$' must be specified.")
    half = len(names) // 2
    return count, block, names[:half], names[half:]


@command("XREAD", 3, MANY)
def xread(server, session, *words):
    count, block, keys, ids = read_options(words)
    after = {}
    for key, text in zip(keys, ids):
        stream = server.store.get(key, Stream)
        if text == b"$":            # after whatever is last right now
            after[key] = stream.last_id if stream else (0, 0)
        else:
            after[key] = read_id(text)

    def attempt():
        news = []
        for key, seen in after.items():
            stream = server.store.get(key, Stream)
            if stream and stream.last_id > seen:
                low = bisect_right(stream.ids, seen)
                news.append([key, entries(stream, low, len(stream), count)])
        return news or None

    reply = attempt()
    if reply is not None:
        return reply
    if block is None:
        return NULL_ARRAY
    return Wait(keys, attempt, block / 1000, lambda: NULL_ARRAY)
```

```python imports main.py
import streams
```

> **Trap.** `$` means "after the last entry *at this moment*". Work it out once, when the command arrives. If you work it out again on waking up, the new entry is already the last one, and the reader sees nothing.

Compare this with `BLPOP`. There, one item woke one client. Here one entry wakes every reader, because reading takes nothing away.

## See it work

```
python talk.py
6379> XADD sales * show luna seats 2
"1767100000000-0"
6379> XADD sales * show volt seats 1
"1767100004211-0"
6379> XRANGE sales - + COUNT 1
1) 1) "1767100000000-0"
   2) 1) "show"
      2) "luna"
      3) "seats"
      4) "2"
```

Your IDs will differ, because they hold your clock's time.

```
python check.py 7
```

## Say it out loud

**In:** When would you use a stream instead of a list?

**Out:** A list hands each item to one worker, and then the item is gone. A stream keeps its entries, so several readers can follow the same events, each at its own speed, and old entries can be read again. The reader remembers its own position as an ID, and the server does not have to.

## Test yourself

<details><summary>Can the server put a late entry between two old ones?</summary>

No. A reader that has already passed that point would never see it.
</details>

<details><summary>What goes wrong if a reader uses $ for every call?</summary>

Entries that arrive between two calls are missed. Use `$` for the first call only, and after that the last ID you received.
</details>

<details><summary>How do several workers share one stream?</summary>

Real Redis has *consumer groups* for that. The server then remembers which worker got which entry. This course leaves them out.
</details>
