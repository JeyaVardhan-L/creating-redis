# Inside the finished server

Follow one command all the way through, and see where your server and real Redis differ.

This page makes most sense after chapter 12, when you've built all the parts and want to see how they fit together.

## The life of one command

A client sends `SET stock 12 EX 60`. Everything below happens before any other client gets a turn.

[Figure: One command, all the way through](https://jeyavardhan-l.github.io/creating-redis/design.html#machine) Step through it, or press Play. Each step names the function that does the work.

## Three decisions that shape everything

### Every change goes through one place

Waiting clients, watching clients, the log and the replicas all want to know when a key changes. If every command had to tell all four of them, you'd forget one sooner or later. So the commands don't know that any of them exist. They change the store, and the store rings a bell.

### Waiting is an object

`BLPOP`, `XREAD` and `WAIT` all return a `Wait`. It holds some keys, a way to try again, a time limit, and an answer for when the time is up. The same bit of code then handles all three, and no thread has to sleep.

### The log records what happened

`XADD s *` logs the ID that was picked, and `BLPOP` logs a plain `LPOP`. The log and the replicas get exactly the same text, so once it was right for one of them, it was right for the other.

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

It helps to know the weak spots. Any of these would make a good next project.

- If a listener stops reading, the server keeps piling up its messages without any limit.
- `SAVE`, `KEYS` and `FLUSHALL` hold everybody up while they run.
- `GEOSEARCH` measures the distance to every single place.
- The log only ever grows. The server in `reference/` can shorten its log with `BGREWRITEAOF`.
- If a replica loses its connection for one second, it gets a whole new copy.
- If the disk is full, a change stays in memory even though it couldn't be logged.

## Compared with real Redis

| | Yours | Redis |
|---|---|---|
| Written in | Python | C |
| Sorted sets | A sorted array | A skip list, and a compact form for small sets |
| Streams | Two lists side by side | A tree of packed blocks |
| Saving in the background | No | Yes, in a copied process |
| Returning replica | Full copy | Goes on from its offset if it can |
| Rules for users | Passwords | Commands, keys and channels too |

For the commands in this course, clients should see the same behaviour as with Redis. I checked that against Redis's public documentation, but I haven't run the two side by side. Speed is another matter: Redis is far faster.
