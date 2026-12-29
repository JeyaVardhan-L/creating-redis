# 7. Streams

Keep a log of events that many readers can follow, each at its own pace.

## The idea

Popping from a list removes the item, so only one reader gets it. A stream keeps its entries. Each reader remembers the ID of the last entry it saw and asks for what came after.

An ID is two numbers, `milliseconds-sequence`. IDs in a stream always rise. That one rule means the log is sorted by construction: adding goes at the end, and finding a position is a binary search.

Store an ID as a pair of integers and compare pairs. Compared as text, `9-0` would come after `10-0`.

## One log, two readers

```text
stream   5-1   5-2   7-0   9-3
                ^            ^
             reader A      reader B
             saw 5-2       saw 9-3

XREAD STREAMS log 5-2   gives A   7-0 and 9-3
XREAD STREAMS log 9-3   gives B   nothing yet
```

The server stores nothing about A or B. Each keeps its own place. A reader can start again from 0 at any time, and a new one can join without anyone noticing.

## Choosing IDs

| Client sends | You store |
|---|---|
| `5-3` | `5-3`, if it is above the last ID. Otherwise an error |
| `5-*` | The next free sequence in millisecond 5 |
| `*` | The current time and the next free sequence |

The next sequence is the last one plus 1 if the millisecond is the same, and 0 if it is new. `0-0` is never valid, so `0-*` on a new stream gives `0-1`. You get that for free if an empty stream's last ID is `0-0`.

Clocks can jump back. For `*`, use the larger of the current time and the last entry's time.

## Build it

| Command | Reply |
|---|---|
| `XADD key id field value...` | The ID that was stored |
| `XLEN key` | Number of entries |
| `XRANGE key from to [COUNT n]` | Entries as `[id, [field, value...]]`, both ends included |
| `XREAD [COUNT n] [BLOCK ms] STREAMS key... id...` | For each stream with news, `[key, entries]` |

In `XRANGE`, `-` and `+` mean the lowest and highest ID, and `(` before an ID leaves it out. A bare `7` means `7-0` as a start and "all of 7" as an end.

`XREAD` returns entries strictly after the ID given. All the keys come first and then all the IDs. With no news it returns a null array.

## Step by step

**Turn IDs into pairs at once.** Python compares tuples from left to right, which is just the order you need.

```python
LARGEST = 2**64 - 1

def read_id(text, sequence_if_missing):
    parts = text.split(b"-")
    if len(parts) > 2 or not all(p.isdigit() and len(p) <= 20 for p in parts):
        raise ValueError("ERR Invalid stream ID specified as stream command argument")
    first = int(parts[0])
    return first, int(parts[1]) if len(parts) == 2 else sequence_if_missing

assert read_id(b"9-0", 0) < read_id(b"10-0", 0)
assert read_id(b"7", 0) == (7, 0)
assert read_id(b"7", LARGEST) == (7, LARGEST)
```

**Choose the next ID in one function.** Pass in the last ID and the time, so you can test it without a clock.

```python
def next_id(text, last, now):
    if text == b"*":
        first = max(now, last[0])
    elif text.endswith(b"-*"):
        first = int(text[:-2])
    else:
        new = read_id(text, 0)
        if new == (0, 0):
            raise ValueError("must be greater than 0-0")
        if new <= last:
            raise ValueError("is equal or smaller than the last ID")
        return new
    if first < last[0]:
        raise ValueError("is equal or smaller than the last ID")
    return first, last[1] + 1 if first == last[0] else 0

assert next_id(b"0-*", (0, 0), now=0) == (0, 1)
assert next_id(b"5-*", (5, 2), now=0) == (5, 3)
assert next_id(b"6-*", (5, 2), now=0) == (6, 0)
assert next_id(b"*", (900, 4), now=800) == (900, 5)     # the clock went back
```

**Find a range by halving.** IDs only rise, so the list is already sorted.

```python
from bisect import bisect_left, bisect_right

ids = [(5, 1), (5, 2), (7, 0), (9, 3)]
low = bisect_left(ids, read_id(b"5", 0))
high = bisect_right(ids, read_id(b"7", LARGEST))
assert ids[low:high] == [(5, 1), (5, 2), (7, 0)]        # XRANGE log 5 7
assert ids[bisect_right(ids, (7, 0)):] == [(9, 3)]      # XREAD after 7-0
```

`XRANGE` includes its start, so it uses `bisect_left`. `XREAD` leaves it out, so it uses `bisect_right`.

**Check before you create.** `XADD new 0-0 a 1` must fail without leaving an empty stream behind.

## Waiting for entries

`XREAD BLOCK` can reuse the waiting from lesson 3, with two differences:

- Reading takes nothing away, so one new entry answers every waiting reader.
- `$` means "after whatever is last now". Work it out once, when the command arrives. If you work it out again on waking, the new entry is already the last one and the reader sees nothing.

## Check

```
python check.py 7
```

## Test yourself

<details><summary>Why have a sequence number at all?</summary>

Many entries can arrive in the same millisecond. The sequence keeps their IDs different and in order.
</details>

<details><summary>Can the server insert a late entry between two old ones?</summary>

No. A reader that has already passed that point would never see it. Refusing keeps the promise that "after the last ID I saw" covers everything new.
</details>

<details><summary>When would you choose a list instead of a stream?</summary>

When each job should go to one worker and then disappear. When several readers need the same entries, or you want to read old ones again, use a stream.
</details>

## Go further

A reader that uses `$` for every call can miss entries that arrive between two calls. Write a small client that never misses one. Then read about consumer groups, which share one stream between several workers.

Reference: [streams.py](../reference/commands/streams.py). Manual: [Streams](https://redis.io/docs/latest/develop/data-types/streams/).
