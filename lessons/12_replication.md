# 12. Replication

Keep a second server up to date with the first. This needs lessons 8 and 11.

## The idea

You already have both parts. A snapshot copies the data at one moment. The stream of changes from lesson 10 carries it forward. Send a new replica the snapshot, then every write after it, and it stays the same as the master.

No write may fall between the two. With one thread that is easy: take the snapshot and add the replica to your list in the same step.

## The conversation

Start a replica with `--replicaof "host port"`. It connects and speaks first:

| Replica sends | Master answers |
|---|---|
| `PING` | `+PONG` |
| `REPLCONF listening-port 6380` | `+OK` |
| `REPLCONF capa psync2` | `+OK` |
| `PSYNC ? -1` | `+FULLRESYNC <id> <offset>`, then the snapshot |

The id is 40 random characters chosen when the master starts. The snapshot is sent as `$<length>\r\n` and the bytes, with no `\r\n` after them. After that, writes arrive as ordinary commands on the same connection.

The end of the snapshot and the first writes often arrive in one packet. Use one buffer for the whole conversation.

## Offsets

Both sides count the bytes of the write stream. The replica counts everything it has handled since the snapshot, including `PING`s. Comparing the counts shows how far behind it is.

A replica does not answer the writes it receives. There is one exception: on `REPLCONF GETACK *` it sends `REPLCONF ACK <offset>`. The number leaves out that `GETACK` itself, whose bytes are counted afterwards.

## Build it

- `INFO replication` as lines of `name:value`: `role` (`master` or `slave`), `master_replid`, `master_repl_offset`, and on a replica `master_link_status` (`up` or `down`).
- Send every write to every replica, in order, as logged in lesson 10.
- On a replica, refuse writes from normal clients with an error starting `READONLY`.
- `WAIT n ms`: wait until `n` replicas have this client's last write, or time runs out. Reply with how many have it.
- Reconnect when the master goes away.

## Counting offsets

After a full sync at offset 0, the master sends three commands:

```text
bytes on the wire              size    replica's count after it
REPLCONF GETACK *              37      37     answers ACK 0
PING                           14      51
SET k v                        27      78
REPLCONF GETACK *              37      115    answers ACK 78
```

The first answer is 0, because the request is counted only after it has been answered. The second is 78: everything before that request, including the first `GETACK`.

You can check the sizes yourself:

```python
def pack(*args):
    return b"*%d\r\n" % len(args) + b"".join(b"$%d\r\n%s\r\n" % (len(a), a) for a in args)

assert len(pack(b"REPLCONF", b"GETACK", b"*")) == 37
assert len(pack(b"PING")) == 14
assert len(pack(b"SET", b"k", b"v")) == 27
```

Do not add up sizes after decoding a command. Use the number of bytes your parser consumed. It is always right, and you already have it.

## Step by step

**The replica is a small state machine.** All its input goes into one buffer. What it does with that depends on the phase.

```text
greeting    read a line, send the next greeting    until +FULLRESYNC
snapshot    wait for $<length> and that many bytes, then load them
following   read a command, run it without replying, add its size to the offset
```

**Send one greeting at a time.** Wait for each answer before you send the next.

**The master joins the replica to its list in the same step as the snapshot.** No event loop turn may come between these lines:

```python no-run
snapshot = dump(keys)                       # may drop expired keys, so do it first
header = f"+FULLRESYNC {my_id} {offset}\r\n${len(snapshot)}\r\n"
connection.write(header.encode() + snapshot)
replicas.append(connection)
```

**Run the master's commands through your normal dispatch,** with a session marked as internal. That session may write, although the server is read-only for everyone else. Throw the replies away, except for `GETACK`.

**Reconnect in a loop.** When the connection closes, wait a second and begin again with the greeting. Clear the old data just before you load the new snapshot, not when the link breaks. Until then, old answers are better than none.

## WAIT

Note the offset after each client's latest write. `WAIT` counts the replicas whose last `ACK` reached it. If there are too few, send `GETACK` to all, and block as in lesson 3, checking again on each `ACK`. A client that has written nothing is satisfied by any replica.

A good answer does not make the write permanent. The master may already have replied `OK` to a write, and then die before sending it on. Copies like this are called asynchronous: fast, with a small window for loss.

## Expiry on a replica

Two clocks never agree exactly, so the master decides. It sends `DEL` when a key expires. The replica hides an expired key from its readers but does not delete it on its own.

## Check

The tests play each side of the conversation by hand, then run a real pair.

```
python check.py 12
```

## Test yourself

<details><summary>Why does the snapshot not end with \r\n like other values?</summary>

It is a file sent over the connection, and the format simply differs here. If you read two extra bytes, you lose the start of the first command after it.
</details>

<details><summary>WAIT 1 1000 returned 0. Was the write undone?</summary>

No. The master keeps it, and it will still go to the replicas. The answer only says that no replica had confirmed it in time. The client decides what to do about that.
</details>

<details><summary>Why does the replica not expire keys on its own?</summary>

If its clock is fast, it would drop a key that the master still has. If the master then runs `INCR` on that key, the two would hold different numbers. With one side deciding, both see the same changes in the same order.
</details>

## Go further

Now each lost connection costs a full snapshot. Keep the last megabyte of the write stream on the master. A replica that returns can then ask to go on from its offset, and gets `+CONTINUE` if the bytes are still there. How does the master know that the replica was following the same history?

Reference: [replication.py](../reference/replication.py) for the replica, [replicas.py](../reference/commands/replicas.py) for the master. Manual: [Replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/).
