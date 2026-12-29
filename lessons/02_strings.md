# 2. Strings

Store values under keys, count with them, and let them expire.

## The idea

At heart the server is one dictionary from key to value. A second dictionary holds deadlines for the few keys that have one. Keeping deadlines apart means keys without one cost nothing extra.

A deadline is a point in time, not a duration. Turn "in 10 seconds" into a clock time as soon as it arrives. You will be glad of this in lesson 10, when a value is loaded an hour after it was written.

There are two ways to remove expired keys, and you want both:

- On access: before using a key, check its deadline. This makes the answers correct.
- In the background: a few times a second, look at some keys that have deadlines and drop the dead ones. This frees memory nobody asks about.

Route every read through one function that does the check. If commands look in the dictionary directly, one of them will forget.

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

## Go further

Your background sweep must not stall the server when a million keys expire together. Look at a small sample and go again only if many of them were dead. Why is sampling good enough here?

Reference: [keyspace.py](../reference/keyspace.py), [strings.py](../reference/commands/strings.py). Manual: [SET](https://redis.io/docs/latest/commands/set/), [EXPIRE](https://redis.io/docs/latest/commands/expire/).
