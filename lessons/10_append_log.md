# 10. Append log

Write down every change, so the data survives a crash.

## The idea

Append each command that changes something to a file, in the same format clients use. At startup, read the file and run the commands again. Appending is fast, and your existing parser can read the result.

## Files

With `--appendonly yes`, make a directory inside `--dir`:

```
appendonlydir/
  appendonly.aof.manifest
  appendonly.aof.1.base.rdb      a snapshot to start from (lesson 11)
  appendonly.aof.1.incr.aof      commands since then
```

The manifest is text with one line per file:

```
file appendonly.aof.1.incr.aof seq 1 type i
```

Type `b` is a base and `i` is an incremental log. You can leave the base out until lesson 11. The names come from `--appenddirname` and `--appendfilename`. At startup, follow the manifest instead of guessing names.

`CONFIG GET name` returns `[name, value]`. Support `appendonly`, `appenddirname`, `appendfilename` and `appendfsync`.

## Log what happened

Some commands mean something else when they run a second time. Log their effect:

| Client sent | Log |
|---|---|
| `SET k v EX 10` | `SET k v PXAT <time in ms>` |
| `XADD s * a 1` | `XADD s <the real ID> a 1` |
| `BLPOP q 0` | `LPOP q`, at the moment it gets an item |
| `SET k v NX` that did nothing | Nothing |
| A key expired | `DEL k` |

Put a transaction between `MULTI` and `EXEC`, so it is replayed whole or not at all.

## Expiry during replay

Suppose the log holds `SET n 1 PXAT <noon>` and `INCR n`, and you restart after noon. If expiry works as usual during the replay, `n` dies before the `INCR`, which then creates a new `n` with no deadline. A dead key has come back to life.

So ignore deadlines while replaying. If a key had expired while the server was running, the log contains its `DEL`. When the replay ends, turn expiry on and the rest sort themselves out.

## How safe is a write?

Writing to a file puts data in the operating system's memory. If your program crashes, it is safe. If the power fails, it may not be. `fsync` forces it to disk, and is slow. `--appendfsync` lets the user choose:

| Value | You can lose |
|---|---|
| `always` | Very little: each write is synced |
| `everysec` (default) | About one second |
| `no` | Whatever the system had not written yet |

## A torn last write

A crash can leave half a command at the end. On loading, cut the file back to the last complete command, or to before an unfinished `MULTI`, and say so. Do cut it: if you only skip the piece, your next append lands right after it and ruins the file.

## Check

The tests kill your server without warning, then start it again.

```
python check.py 10
```

## Go further

The log grows forever, even if one counter changes all day. Add `BGREWRITEAOF`: write a snapshot as a new base, start an empty log, and then replace the manifest. Which step decides that the new files count? What happens if you crash just before it, or just after?

Reference: [aof.py](../reference/aof.py), and `propagate` in [server.py](../reference/server.py). Manual: [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/).
