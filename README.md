# Build Redis from an empty file

This is a step by step guide in 13 chapters. You start with an empty file, and by the end you have a server that speaks the language of Redis, gets through a crash and keeps a copy of itself on a second machine.

**Read it here: https://jeyavardhan-l.github.io/creating-redis/**

Each chapter starts with something going wrong at a small ticket shop. You get the idea behind the fix, figures you can play with, and all the code in small steps. When you're done, a program connects to your server and tells you what's still wrong with it.

## Start

You need Python 3.12 or newer. There is nothing else to install.

```
git clone https://github.com/JeyaVardhan-L/creating-redis.git
cd creating-redis
python check.py 1
```

It fails, because you haven't written anything yet. Open [the first pages](https://jeyavardhan-l.github.io/creating-redis/start.html) and follow the steps. Your code goes into `workspace/`.

| Command | What it does |
|---|---|
| `python check.py 5` | Checks chapters 1 to 5. Add `--only` to check one chapter alone |
| `python talk.py` | Lets you type commands to a running server |
| `python checkpoint.py 5` | Writes the finished code of chapter 5 to `checkpoints/05`, to compare with yours |

You can use another language. Tell the checker how to start your program:

```
python check.py 1 --server "node workspace/main.js"
```

## Chapters

| | Chapter | What you do |
|---|---|---|
| 1 | [The first conversation](lessons/01_protocol.md) | Get two programs talking, and teach yours to understand a command and answer it. |
| 2 | [Remember and forget](lessons/02_strings.md) | Store values under names, count with them, and have them disappear on time. |
| 3 | [Wait for work](lessons/03_lists.md) | Add a queue, and let a client sleep until there's something in it. |
| 4 | [Who is on top](lessons/04_sorted_sets.md) | Keep names in order of a number, and look up anyone's place straight away. |
| 5 | [Concerts near me](lessons/05_geo.md) | Turn a place on the map into a single number, so your sorted set can store it. |
| 6 | [A million yes or no answers](lessons/06_bits.md) | Remember who was here today, using a single bit per person. |
| 7 | [A log everyone can read](lessons/07_streams.md) | Keep events in order, and let any number of readers follow at their own speed. |
| 8 | [The last ticket](lessons/08_transactions.md) | Run several commands as one step, and notice when somebody else got there first. |
| 9 | [Everyone who is listening](lessons/09_pubsub.md) | Send a message to every client that wants it, the moment it happens. |
| 10 | [Survive a crash](lessons/10_append_log.md) | Write down every change, so your data is still there after a restart. |
| 11 | [A photograph of everything](lessons/11_snapshots.md) | Save all your data in one compact file, and read it back in. |
| 12 | [A second server](lessons/12_replication.md) | Keep a copy on another machine that follows every change. |
| 13 | [Who are you?](lessons/13_access.md) | Ask clients for a password before you do what they say. |

Follow them in order. Each one adds to the code of the one before.

## The finished server

The chapters build a complete server. `reference/` holds a second one, organised a little differently and with a few extras, such as shortening the log.

```
python -m reference --port 6379
```

It uses only the standard library. Read [reference/server.py](reference/server.py) first; each file in [reference/commands](reference/commands) then covers one feature. To run every test against it:

```
python check.py --reference
```

## More pages

- [The whole story](guide/story.md)
- [Inside the finished server](guide/design.md)
- [All commands](guide/commands.md)
- [Troubleshooting](guide/troubleshooting.md)
- [Glossary](guide/glossary.md)

## Changing the course

The website in `docs/` is made from `lessons/` and `guide/`. After editing them, run:

```
python site/build.py
python -m unittest tests.extra.test_walkthrough
```

The second command follows the guide like a reader. It puts the code together chapter by chapter, runs every experiment, and tests the server after each chapter. It takes about a minute.

Code blocks in the lessons say where they go, for example `python add server.py`. [course.py](course.py) explains the words. The figures are in [site/figures](site/figures).

## What it leaves out

This is for learning, so please don't put real data in it. Hashes, plain sets, scripting, clustering, stream consumer groups, pattern subscriptions, RESP3 and per-command permissions are not implemented. It reads RDB files that hold strings and the older plain list and sorted set layouts. Recent Redis versions write lists and sorted sets in packed layouts, and it refuses those files with an error.

The tests describe Redis's behaviour as its public documentation gives it. They have not been run against a real Redis server.

This is an independent project, not connected to Redis Ltd.
