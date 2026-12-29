# 3. Lists

Add ordered lists, and let a client wait until one has something in it.

## The idea

A Redis list is used mostly as a queue: push at one end, pop at the other. Pick a structure that is fast at both ends. An array is slow at the front, because removing the first item moves all the rest. Python's `collections.deque` is a good fit.

The new problem is waiting. A worker that pops from an empty queue would have to ask again and again. `BLPOP` lets it ask once and hear back when an item arrives. The client waits but the server must not: with one thread, sleeping inside a command would freeze everybody.

So a blocked client is only a note: "client 7 wants something from `jobs`". The command returns without replying. When a push changes `jobs`, look at the notes for that key and answer the client that has waited longest.

## Build it

| Command | Reply |
|---|---|
| `RPUSH key v...`, `LPUSH key v...` | The new length |
| `LRANGE key start stop` | The items. Both ends are included |
| `LLEN key` | The length, or 0 |
| `LPOP key`, `RPOP key` | One item, or null |
| `LPOP key n` | An array of up to n items |
| `BLPOP key... seconds`, `BRPOP` | `[key, item]`, or a null array on timeout |

Details to match:

- `LPUSH q b a` leaves `a` in front, since values go in one by one.
- Negative positions count from the end: -1 is the last item. Ranges that go too far are cut short, not refused.
- A list that becomes empty stops existing.
- A command on the wrong type gives an error starting `WRONGTYPE`.
- A timeout of 0 waits forever, and fractions are allowed.
- `BLPOP` takes from the first of its keys that has an item.

## Serving blocked clients

1. Run the push, including all its values.
2. Reply to the pusher with the length at that moment.
3. While the list has items and somebody waits, give the oldest waiter one.

Each waiter needs to be removed in three cases: it was served, it timed out, or it disconnected. The third is easy to miss. An item handed to a closed connection is lost.

A blocked client may already have sent its next command. Leave that in the buffer until the block ends, so replies keep their order.

## Where people trip

- Putting a waiter under two keys and removing it from only one.
- Writing the range arithmetic several times. Write one function that turns `start stop` into real positions; sorted sets and bit counts use it too.

## Check

```
python check.py 3
```

## Go further

With `BLPOP`, a worker that crashes after popping loses the item. Look up `BLMOVE`, and add it. What would clean up the items a crashed worker leaves behind?

Reference: [lists.py](../reference/commands/lists.py), and `Block` and `Waiter` in [server.py](../reference/server.py). Manual: [Lists](https://redis.io/docs/latest/develop/data-types/lists/), [BLPOP](https://redis.io/docs/latest/commands/blpop/).
