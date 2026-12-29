# 2. Strings

Store values under keys, count with them, and let them expire.

## The idea

At heart the server is one dictionary from key to value. A second dictionary holds deadlines for the few keys that have one. Keeping deadlines apart means keys without one cost nothing extra.

A deadline is a point in time, not a duration. Turn "in 10 seconds" into a clock time as soon as it arrives. You will be glad of this in lesson 10, when a value is loaded an hour after it was written.

There are two ways to remove expired keys, and you want both:

- On access: before using a key, check its deadline. This makes the answers correct.
- In the background: a few times a second, look at some keys that have deadlines and drop the dead ones. This frees memory nobody asks about.

Route every read through one function that does the check. If commands look in the dictionary directly, one of them will forget.

## What happens to one key

```text
time      command               data             deadlines
12:00:00  SET code 1234 EX 10   code = 1234      code = 12:00:10
12:00:04  GET code              code = 1234      code = 12:00:10     replies 1234
12:00:12  GET code              (removed)        (removed)           replies null
```

Between 12:00:10 and 12:00:12 the key was still in memory, although it was already dead. No client could tell, because the only way to look at it is through the function that checks.

## Build it

| Command | Reply |
|---|---|
| `SET key value` | `OK`. Replaces any type and clears an old deadline |
| `SET ... EX s` / `PX ms` | Also sets a deadline. Zero or less is an error |
| `SET ... NX` / `XX` | Only if the key is missing / present. Otherwise null |
| `GET key` | The value, or null |
| `DEL key...` | How many keys were removed |
| `EXISTS key...` | How many exist. A key named twice counts twice |
| `TYPE key` | `string`, or `none` |
| `KEYS pattern` | Matching keys, where `*` matches anything |
| `EXPIRE key s`, `PERSIST key` | 1 if it changed something, otherwise 0 |
| `TTL key`, `PTTL key` | Time left. -1 with no deadline, -2 with no key |
| `INCR`, `DECR`, `INCRBY key n` | The new number. A missing key counts as 0 |

Counters are ordinary strings that hold decimal digits. The range is a signed 64-bit integer; going past it is an error, and so is text that is not a whole number. Counting keeps the deadline.

## Step by step

**One door to the data.** Every command goes through `get`, `put` and `remove`. In later lessons these are where you wake waiting clients, mark watched keys and write the log.

```python
import time

def now_ms():
    return time.time_ns() // 1_000_000

class Keyspace:
    def __init__(self):
        self.data = {}
        self.deadlines = {}

    def get(self, key):
        deadline = self.deadlines.get(key)
        if deadline is not None and deadline <= now_ms():
            self.remove(key)
        return self.data.get(key)

    def put(self, key, value, keep_deadline=False):
        self.data[key] = value
        if not keep_deadline:
            self.deadlines.pop(key, None)

    def remove(self, key):
        self.deadlines.pop(key, None)
        return self.data.pop(key, None) is not None

keys = Keyspace()
keys.put(b"code", b"1234")
keys.deadlines[b"code"] = now_ms() - 1      # one millisecond ago
assert keys.get(b"code") is None
assert b"code" not in keys.data
```

**Read numbers strictly.** Decide what is allowed first, then convert.

```python
import re

def whole_number(text):
    if not re.fullmatch(rb"0|-?[1-9][0-9]{0,18}", text):
        raise ValueError("ERR value is not an integer or out of range")
    number = int(text)
    if not -2**63 <= number < 2**63:
        raise ValueError("ERR value is not an integer or out of range")
    return number

assert whole_number(b"-42") == -42
for bad in (b"", b" 1", b"+1", b"01", b"-0", b"1_000", b"9223372036854775808"):
    try:
        whole_number(bad)
    except ValueError:
        continue
    raise AssertionError(bad)
```

The `{0,18}` matters. It turns away a number with thousands of digits before Python tries to convert it.

**Read the options of SET in a loop.** They can come in any order, and some take a value. Walk through them with an iterator: `EX` pulls one more item from it. Reject what makes no sense together, such as `NX` with `XX`.

**Then the background sweep.** Ten times a second, pick 20 random keys that have deadlines and drop the dead ones. If a quarter or more were dead, go round again at once.

## Why INCR exists

A client could `GET` a number, add one and `SET` it. Two clients doing that together can both read 5 and both write 6. One count is lost. `INCR` does the whole step inside the server, where nothing can come between.

## Where people trip

- Confusing an empty value with a missing one. The first is `$0\r\n\r\n`, the second `$-1\r\n`. In languages where empty strings are falsy this slips in easily. The finished server had this bug in `INCR` until the tests caught it.
- Parsing numbers with a forgiving function. Python's `int()` accepts `" 1"` and `"1_000"`. Redis does not.
- Forgetting that a plain `SET` clears the deadline.

## Check

```
python check.py 2
```

## Test yourself

<details><summary>Why is checking on access not enough by itself?</summary>

The answers would be right, but a key that nobody asks for again would stay in memory forever. Think of login sessions: most are never read after they expire.
</details>

<details><summary>Why is the background sweep not enough by itself?</summary>

It runs now and then and looks at a sample. A key could be read after its deadline and before the sweep reaches it, and the client would get a value that should be gone.
</details>

<details><summary>Should INCR on a key with 50 seconds left keep the deadline?</summary>

Yes. It changes the value of the same key. This is what makes simple rate limits work: count requests in a key that disappears after a minute.
</details>

## Go further

Your background sweep must not stall the server when a million keys expire together. Look at a small sample and go again only if many of them were dead. Why is sampling good enough here?

Reference: [keyspace.py](../reference/keyspace.py), [strings.py](../reference/commands/strings.py). Manual: [SET](https://redis.io/docs/latest/commands/set/), [EXPIRE](https://redis.io/docs/latest/commands/expire/).
