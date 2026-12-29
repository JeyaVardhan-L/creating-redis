# Inside the finished server

A tour of the reference server: which file does what, and what happens to one command on its way through.

Read this after lesson 3, or whenever you want to compare your design with another one.

## The files

| File | Its job |
|---|---|
| `protocol.py` | Bytes to commands, values to bytes |
| `keyspace.py` | The data, the deadlines, sorted sets and streams |
| `server.py` | Connections, dispatch, waiting clients, and the path of every write |
| `commands/` | One file for each feature, 64 commands in all |
| `aof.py`, `rdb.py` | The append log and the snapshots |
| `replication.py` | A replica following its master |
| `access.py` | Users and passwords |
| `config.py` | Command line options |

It is about 2,300 lines and uses only the standard library.

## The life of a command

A client sends `SET city Oslo EX 60`.

1. The event loop hands the bytes to `Connection.data_received`, which adds them to the buffer.
2. `pump` asks `parse_command` for a whole command and gets a list of five byte strings.
3. `Server.dispatch` looks up `SET`. `_refuse` runs all the checks: argument count, login, subscribed mode, replica, transaction.
4. `_run` notes how many changes there have been, then calls the function for `SET`.
5. That function stores the value and the deadline. Each change goes through `_key_changed`, which adds one to the count, marks watching clients and notes keys that somebody waits for.
6. The count has moved, so `propagate` sends `SET city Oslo PXAT <time>` to the append log and to every replica.
7. `serve_waiters` gives blocked clients their turn.
8. `encode` turns `OK` into `+OK\r\n`, which goes back to the client.

All of this happens without a pause. No other client's command can run between steps 2 and 8.

## Three decisions that shape the rest

### Every change goes through one function

Four parts of the server need to know that a key has changed: waiting clients, watching clients, the log and the replicas. If each command had to tell all four, one would be forgotten sooner or later. The commands know nothing about any of them.

### A command that waits is an object, not a sleeping thread

`BLPOP`, `XREAD BLOCK` and `WAIT` return a `Block`: some keys, a function to try again, a time limit, and the answer to give when time runs out. One piece of code handles all three. In a transaction, that same code takes the time-out answer at once.

### The log records effects

Each command may replace what gets logged. `XADD s *` logs the ID that was chosen, and `BLPOP` logs a plain `LPOP`. The log and the replicas use the same text, so solving this once solves it for both.

## Weak points

Knowing these is as useful as knowing what works.

- A subscriber that stops reading makes the server hold its unsent messages without limit.
- A command with a great many arguments that arrives in small pieces is parsed again from its start each time.
- `SAVE`, `KEYS` and `BGREWRITEAOF` stop everything while they run. In Redis, the last one works in the background.
- `GEOSEARCH` measures every member.
- If the disk is full, the change stays in memory although it could not be logged.
- Streams inside a snapshot can only be read by this server.

Each of them is a good exercise.

## Compared with Redis

| | This server | Redis |
|---|---|---|
| Language | Python | C |
| Sorted sets | Sorted array | Skip list, and a packed layout for small sets |
| Streams | Two parallel lists | Radix tree of packed blocks |
| Reconnecting replica | Always a full copy | Continues from its offset if it can |
| Background saving | None | A forked process |
| Permissions | Passwords only | Commands, keys and channels |

The behaviour a client sees is meant to be the same for the commands covered here. The speed is not: Redis is far faster.
