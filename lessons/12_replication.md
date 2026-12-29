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

## Go further

Now each lost connection costs a full snapshot. Keep the last megabyte of the write stream on the master. A replica that returns can then ask to go on from its offset, and gets `+CONTINUE` if the bytes are still there. How does the master know that the replica was following the same history?

Reference: [replication.py](../reference/replication.py) for the replica, [replicas.py](../reference/commands/replicas.py) for the master. Manual: [Replication](https://redis.io/docs/latest/operate/oss_and_stack/management/replication/).
