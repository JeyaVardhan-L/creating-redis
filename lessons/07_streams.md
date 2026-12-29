# 7. Streams

Keep a log of events that many readers can follow, each at its own pace.

## The idea

Popping from a list removes the item, so only one reader gets it. A stream keeps its entries. Each reader remembers the ID of the last entry it saw and asks for what came after.

An ID is two numbers, `milliseconds-sequence`. IDs in a stream always rise. That one rule means the log is sorted by construction: adding goes at the end, and finding a position is a binary search.

Store an ID as a pair of integers and compare pairs. Compared as text, `9-0` would come after `10-0`.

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

## Waiting for entries

`XREAD BLOCK` can reuse the waiting from lesson 3, with two differences:

- Reading takes nothing away, so one new entry answers every waiting reader.
- `$` means "after whatever is last now". Work it out once, when the command arrives. If you work it out again on waking, the new entry is already the last one and the reader sees nothing.

## Check

```
python check.py 7
```

## Go further

A reader that uses `$` for every call can miss entries that arrive between two calls. Write a small client that never misses one. Then read about consumer groups, which share one stream between several workers.

Reference: [streams.py](../reference/commands/streams.py). Manual: [Streams](https://redis.io/docs/latest/develop/data-types/streams/).
