# 7. A log everyone can read

Keep events in order, and let any number of readers follow at their own speed.

When Nightowl sells a ticket, several programs want to hear about it. One sends the emails, another updates the "hot tonight" board, and a third watches for fraud. A list won't do here, because once one program has popped the sale, the others never get to see it.

What you need is a *stream*. It's a log: new entries go on the end, and they stay there after somebody has read them.

## Each reader keeps its own place

If nothing gets removed, how does a reader know what's new? Every entry has an ID, and the IDs only ever go up. A reader remembers the last ID it saw and asks for everything after that. Your server doesn't have to keep track of its readers at all.

[Figure: One log, two readers](https://jeyavardhan-l.github.io/creating-redis/streams.html#readers) Add a few sales and let the two readers catch up at different times. Whatever one of them reads is still there for the other.

A new reader can turn up at any time and start from the beginning. And one that crashed can pick up where it left off, as long as it wrote down its last ID.

## IDs that only go up

An ID is two numbers, `milliseconds-sequence`. The first is a clock time, and the second tells apart entries that landed in the same millisecond.

The client can pick the whole ID, pick half of it, or leave it all to you:

| Client sends | You store |
|---|---|
| `5-3` | `5-3`, if that is above the last ID |
| `5-*` | The next free number in millisecond 5 |
| `*` | The current time and the next free number |

[Figure: Which ID comes next?](https://jeyavardhan-l.github.io/creating-redis/streams.html#nextid) Try some IDs on this stream. A few of the examples get refused, and you'll see why.

You get quite a lot out of "always up". The log is sorted without anybody sorting it, so you can find a position with the halving from chapter 4. And a reader that has seen everything up to 5-2 can be sure that nothing will ever show up before that point.

## Step 1: read and choose IDs

Store an ID as a pair of numbers. If you kept it as text, `10-0` would come before `9-0`.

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

`next_id` is given the last ID and the current time as arguments. That makes it easy to test, since you don't need a stream or a clock:

```python try
from streams import next_id, read_id

assert read_id(b"9-0") < read_id(b"10-0")
assert next_id(b"5-*", (5, 2), now=0) == (5, 3)
assert next_id(b"6-*", (5, 2), now=0) == (6, 0)
assert next_id(b"0-*", (0, 0), now=0) == (0, 1)
assert next_id(b"*", (900, 4), now=800) == (900, 5)
```

Look at the fourth `assert` for a second. An empty stream has the last ID `0-0`, so its first automatic ID comes out as `0-1`, and you didn't have to write a special case for it.

## Step 2: add and read back

Work out the ID before you create the stream. Otherwise a refused `XADD` leaves an empty stream lying around.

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

In `XRANGE`, `-` means the lowest possible ID and `+` the highest. If the end is a plain `7`, the client wants everything from millisecond 7, and that's why `read_id` fills the gap with the highest sequence number.

## Step 3: follow a stream

`XREAD` can ask about several streams at once. The names all come first, followed by all the IDs. With `BLOCK` it can also wait for news, and since you already have `Wait` from chapter 3, the server doesn't need to change at all.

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

> **Trap.** `$` means "after whatever is the last entry right now". Work that out once, when the command arrives. If you work it out again when the client wakes up, the new entry is already the last one, and the reader gets nothing.

With `BLPOP`, one item woke up one client. Here a single entry wakes everyone who's waiting, because reading it doesn't use it up.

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

Your IDs will look different, since they come from your own clock.

```
python check.py 7
```

## Say it out loud

**In:** When would you use a stream instead of a list?

**Out:** With a list, each item goes to one worker and then it's gone. A stream keeps its entries, so several readers can follow the same events at their own speed, and old entries can be read again. Each reader remembers its own position as an ID, so the server doesn't have to.

## Test yourself

<details><summary>Can the server slip a late entry in between two old ones?</summary>

No. A reader that's already past that point would never see it.
</details>

<details><summary>What goes wrong if a reader uses $ for every call?</summary>

It misses anything that arrives between two calls. Use `$` for the first call only, and from then on use the last ID you received.
</details>

<details><summary>How do several workers share one stream?</summary>

Real Redis has *consumer groups* for that, where the server remembers which worker got which entry. We leave them out in this course.
</details>
