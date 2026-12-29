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

## Step by step

**Log where changes already pass.** Count changes to the data. After each command, compare the count with what it was before. If it moved, append the command, or the version of it that a replay needs.

```text
client sends        count before   after   written to the log
SET a 1             0              1       SET a 1
GET a               1              1       (nothing)
SET a 2 NX          1              1       (nothing)
INCR a              1              2       INCR a
```

This is safer than a list of "write commands", because a write command that did nothing is left out as well.

**Replay with the parser from lesson 1.** Remember the end of the last command that was complete and not inside an open transaction. Everything after that point is the torn part.

```python
def pack(*args):
    return b"*%d\r\n" % len(args) + b"".join(b"$%d\r\n%s\r\n" % (len(a), a) for a in args)

def take_command(data, at):
    """A small parser for this example. Use your own from lesson 1."""
    end = data.find(b"\r\n", at)
    if end < 0:
        return None
    count, at, args = int(data[at + 1:end]), end + 2, []
    for _ in range(count):
        end = data.find(b"\r\n", at)
        if end < 0:
            return None
        size, at = int(data[at + 1:end]), end + 2
        if len(data) < at + size + 2:
            return None
        args.append(data[at:at + size])
        at += size + 2
    return args, at

def replay(data, run):
    at = good = 0
    inside = False
    while (found := take_command(data, at)) is not None:
        args, at = found
        run(args)
        if args[0] == b"MULTI":
            inside = True
        elif args[0] == b"EXEC":
            inside = False
        if not inside:
            good = at
    return good                   # cut the file to this length

complete = pack(b"SET", b"a", b"1")
torn = pack(b"MULTI") + pack(b"SET", b"a", b"2") + pack(b"SET", b"b", b"1")[:-4]
seen = []
assert replay(complete, seen.append) == len(complete)
assert replay(complete + torn, seen.append) == len(complete)
```

`run` should be your normal dispatch function with a session of its own. Then `MULTI` queues as usual, and the unfinished transaction never runs.

**Do not log during a replay.** Otherwise the file doubles at every start.

**Open the file without a buffer.** Many languages keep written data in your program's own memory for a while, and a crash loses it. In Python, `open(path, "ab", buffering=0)` hands each write to the operating system at once.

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

## Test yourself

<details><summary>Why log the command after running it, and not before?</summary>

Only afterwards do you know whether it changed anything, and which ID or item was chosen. The price is a tiny window in which the change is in memory and not in the log. The client has not had its reply at that point, so it was not promised anything.
</details>

<details><summary>The server was killed, not the machine. With appendfsync no, is the last write lost?</summary>

No. The operating system already has it and will write it to disk. `fsync` protects against the whole machine stopping.
</details>

<details><summary>Why does the log use SET with a clock time instead of the seconds left?</summary>

"Ten more seconds" depends on when it is read. After an hour of downtime, the key would live for ten seconds again. A clock time means the same thing whenever it is read.
</details>

## Go further

The log grows forever, even if one counter changes all day. Add `BGREWRITEAOF`: write a snapshot as a new base, start an empty log, and then replace the manifest. Which step decides that the new files count? What happens if you crash just before it, or just after?

Reference: [aof.py](../reference/aof.py), and `propagate` in [server.py](../reference/server.py). Manual: [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/).
