# kvlab

Build a working Redis-compatible server from an empty file, in 13 lessons.

**Read the course online: https://jeyavardhan-l.github.io/creating-redis/**

Each lesson explains one idea, lists the behaviour to build, and has tests that talk to your server over a real socket. A finished server is included, so you can compare your answer or read ahead when you are stuck.

## Start

You need Python 3.12 or newer. There is nothing else to install. [guide/start.md](guide/start.md) explains the setup in more detail.

```
git clone https://github.com/JeyaVardhan-L/creating-redis.git
cd creating-redis
```

1. Read [lessons/01_protocol.md](lessons/01_protocol.md).
2. Write your server in [workspace/main.py](workspace/main.py).
3. Check it:

```
python check.py 1
```

`python check.py 5` checks lessons 1 to 5, so you notice when new work breaks old work. Add `--only` to check one lesson alone.

You can use another language. Tell the checker how to start your program:

```
python check.py 1 --server "node workspace/main.js"
```

The checker adds `--port` and `--dir` to that command. Later lessons add options such as `--appendonly yes`, always with the names Redis uses.

## Lessons

| | Lesson | You will learn |
|---|---|---|
| 1 | [Protocol](lessons/01_protocol.md) | TCP streams, framing, serving many clients |
| 2 | [Strings](lessons/02_strings.md) | A keyspace, two ways to expire keys |
| 3 | [Lists](lessons/03_lists.md) | Making a client wait without stopping the server |
| 4 | [Sorted sets](lessons/04_sorted_sets.md) | Keeping two indexes in step |
| 5 | [Geo](lessons/05_geo.md) | Folding a map into one number |
| 6 | [Bits](lessons/06_bits.md) | Compact yes/no data |
| 7 | [Streams](lessons/07_streams.md) | Append-only logs and ordered IDs |
| 8 | [Transactions](lessons/08_transactions.md) | Queueing, and noticing conflicts |
| 9 | [Pub/sub](lessons/09_pubsub.md) | Pushing data nobody asked for just now |
| 10 | [Append log](lessons/10_append_log.md) | Surviving a crash |
| 11 | [Snapshots](lessons/11_snapshots.md) | Reading and writing a binary format |
| 12 | [Replication](lessons/12_replication.md) | Keeping copies on other machines |
| 13 | [Access](lessons/13_access.md) | Passwords and users |

Do 1, 2 and 3 first. After that, 5 needs 4, and 12 needs 8 and 11. The tests for 10, 11 and 12 also store lists, sorted sets and streams, so leave those three until you have finished 3, 4, 7 and 8.

## The finished server

```
python -m reference --port 6379
```

It uses only the standard library. Read [reference/server.py](reference/server.py) first; each file in [reference/commands](reference/commands) then covers one feature. To run every test against it:

```
python check.py --reference
```

## More pages

- [Inside the finished server](guide/design.md)
- [All commands](guide/commands.md)
- [Troubleshooting](guide/troubleshooting.md)
- [Glossary](guide/glossary.md)

## Changing the course

The website in `docs/` is made from `lessons/` and `guide/`. After editing them, run:

```
python site/build.py
python -m unittest tests.extra.test_snippets
```

The second command runs every Python snippet printed in the lessons.

## What it leaves out

This is for learning. Do not put real data in it. Hashes, plain sets, scripting, clustering, stream consumer groups, pattern subscriptions, RESP3 and per-command permissions are not implemented. It reads RDB files that hold strings and the older plain list and sorted set layouts. Recent Redis versions write lists and sorted sets in packed layouts, and it refuses those files with an error.

The tests describe Redis's behaviour as its public documentation gives it. They have not been run against a real Redis server.

kvlab is an independent project, not connected to Redis Ltd.
