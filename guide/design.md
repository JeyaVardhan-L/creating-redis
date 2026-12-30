# Inside the finished server

What happens to one command on its way through, and where your server and real Redis differ.

Read this after chapter 12. It puts all the parts next to each other.

## The life of one command

A client sends `SET stock 12 EX 60`. All of this happens before any other client gets a turn.

[Figure: One command, all the way through](https://jeyavardhan-l.github.io/creating-redis/design.html#machine) Step through it, or press Play. Each step names the function that does the work.

## Three decisions that shape everything

### Every change goes through one place

Four parts want to know when a key changes: clients that wait, clients that watch, the log and the replicas. If each command had to tell all four, one of them would be forgotten sooner or later. So the commands know nothing about any of them. They change the store, and the store rings a bell.

### Waiting is an object, not a sleeping thread

`BLPOP`, `XREAD` and `WAIT` return a `Wait`: some keys, a way to try again, a time limit, and an answer for when time runs out. One piece of code handles all three.

### The log says what happened

`XADD s *` logs the ID that was chosen. `BLPOP` logs a plain `LPOP`. The log and the replicas read the same text, so solving this once solves it for both.

## The files

| File | Its job | Chapter |
|---|---|---|
| `resp.py` | Bytes to commands, values to bytes | 1 |
| `commands.py` | The table of commands and the checks at the door | 1, 9 |
| `server.py` | Connections, dispatch, and the path of every change | 1 to 13 |
| `store.py` | The data and the deadlines | 2 |
| `values.py` | Strict numbers, positions | 2, 3 |
| `waiting.py` | What a command returns when it has nothing yet | 3 |
| `aof.py`, `rdb.py` | The log and the snapshots | 10, 11 |
| `replication.py` | Copies on other machines | 12 |
| `access.py` | Users and passwords | 13 |

Every other file holds the commands for one kind of value.

## What it does not do well

Knowing the weak points is as useful as knowing what works. Each of these is a good next project.

- A listener that stops reading makes the server hold its messages without a limit.
- `SAVE`, `KEYS` and `FLUSHALL` stop everybody while they run.
- `GEOSEARCH` measures every place.
- The log only grows. The server in `reference/` can shorten it with `BGREWRITEAOF`.
- A replica that loses its connection for a second gets a whole new copy.
- If the disk is full, a change stays in memory although it could not be logged.

## Compared with real Redis

| | Yours | Redis |
|---|---|---|
| Written in | Python | C |
| Sorted sets | A sorted array | A skip list, and a compact form for small sets |
| Streams | Two lists side by side | A tree of packed blocks |
| Saving in the background | No | Yes, in a copied process |
| Returning replica | Full copy | Goes on from its offset if it can |
| Rules for users | Passwords | Commands, keys and channels too |

For the commands in this course, clients should see the same behaviour. That has been checked against Redis's public documentation, and not against a running Redis server. The speed is a different matter: Redis is far faster.
