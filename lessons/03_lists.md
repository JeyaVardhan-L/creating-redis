# 3. Lists

Add ordered lists, and let a client wait until one has something in it.

## The idea

A Redis list is used mostly as a queue: push at one end, pop at the other. Pick a structure that is fast at both ends. An array is slow at the front, because removing the first item moves all the rest. Python's `collections.deque` is a good fit.

The new problem is waiting. A worker that pops from an empty queue would have to ask again and again. `BLPOP` lets it ask once and hear back when an item arrives. The client waits but the server must not: with one thread, sleeping inside a command would freeze everybody.

So a blocked client is only a note: "client 7 wants something from `jobs`". The command returns without replying. When a push changes `jobs`, look at the notes for that key and answer the client that has waited longest.

## Following one blocked client

```text
client A                 server                                client B
BLPOP jobs 0   ------>   jobs is empty
                         note: jobs -> [A]
                         (serves other clients)
                                                    <------    RPUSH jobs x y
                         jobs = [x, y]
                                                    ------>    2
                         A is waiting, so give it x
[jobs, x]      <------   jobs = [y], note removed
```

B is told 2, the length right after its push. A gets the first item. At no point did the server stop to wait.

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

## Step by step

**Turn ranges into positions once.** Python slices leave out the end and Redis ranges include it, so the last position gets one added.

```python
def positions(start, stop, size):
    if start < 0:
        start = max(start + size, 0)
    if stop < 0:
        stop += size
    stop = min(stop, size - 1)
    if start > stop:
        return 0, 0
    return start, stop + 1

letters = "abcde"
for start, stop, expected in [(0, -1, "abcde"), (-2, -1, "de"), (1, 99, "bcde"), (3, 1, ""), (0, -9, "")]:
    low, high = positions(start, stop, len(letters))
    assert letters[low:high] == expected
```

**Keep the notes in order.** For each key, hold the waiting clients oldest first. One client may wait on several keys, so serving it must clear all its notes.

```python
from collections import deque

class WaitingRoom:
    def __init__(self):
        self.by_key = {}

    def add(self, client, keys):
        for key in set(keys):                 # the same key may be named twice
            self.by_key.setdefault(key, []).append(client)

    def remove(self, client):
        for key in list(self.by_key):
            if client in self.by_key[key]:
                self.by_key[key].remove(client)
            if not self.by_key[key]:
                del self.by_key[key]

    def serve(self, key, items):
        """Hand out items while there are both items and clients."""
        served = []
        while items and key in self.by_key:
            client = self.by_key[key][0]
            self.remove(client)
            served.append((client, items.popleft()))
        return served

room = WaitingRoom()
room.add("A", ["jobs", "mail"])
room.add("B", ["jobs"])
assert room.serve("jobs", deque([1, 2, 3])) == [("A", 1), ("B", 2)]
assert room.by_key == {}                      # A no longer waits on "mail"
```

**Give blocking commands a way to say "not yet".** A normal command returns its reply. Let a blocking one return a special object holding the keys, the time limit and a function that tries again. The code that writes replies sees the object, writes nothing and stores the note. Streams use the same object in lesson 7, and `WAIT` uses it in lesson 12.

**Add the timeout last.** With `asyncio`, `loop.call_later(seconds, give_up)` returns a handle. Cancel it when the client is served. In `give_up`, remove the notes first and then send the null array.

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

## Test yourself

<details><summary>Three clients are blocked on one key and somebody pushes one item. Who gets it?</summary>

The one that has waited longest. The others stay blocked, and they see nothing.
</details>

<details><summary>Why reply to the pusher before serving the waiting clients?</summary>

The order of the two replies does not matter much, since they go to different clients. What matters is the number: the length is measured after the push and before anything is handed out. `RPUSH` on an empty list with one waiting client therefore returns 1, not 0.
</details>

<details><summary>A client sends BLPOP and then GET without waiting. When is GET answered?</summary>

After `BLPOP` is. Replies carry no labels, so a client can only match them to its commands by order.
</details>

## Go further

With `BLPOP`, a worker that crashes after popping loses the item. Look up `BLMOVE`, and add it. What would clean up the items a crashed worker leaves behind?

Reference: [lists.py](../reference/commands/lists.py), and `Block` and `Waiter` in [server.py](../reference/server.py). Manual: [Lists](https://redis.io/docs/latest/develop/data-types/lists/), [BLPOP](https://redis.io/docs/latest/commands/blpop/).
