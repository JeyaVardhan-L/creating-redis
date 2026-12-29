# 9. Pub/sub

Send a message to everyone who is listening right now.

## The idea

Until now each reply answered a command. A subscriber gets data it did not just ask for. The server holds a table from channel name to connections, and publishing means writing to each of them.

Nothing is stored. If nobody is listening, the message is gone. When messages must not be lost, use a stream.

## Build it

| Command | Reply |
|---|---|
| `SUBSCRIBE a b` | One reply per channel: `["subscribe", "a", 1]`, `["subscribe", "b", 2]` |
| `UNSUBSCRIBE a` | `["unsubscribe", "a", channels left]` |
| `UNSUBSCRIBE` | The same for every channel the client has |
| `PUBLISH a text` | How many clients received it |

Each subscriber to `a` gets `["message", "a", "text"]`.

`SUBSCRIBE a b` sends two separate replies, not one array of two. The number is how many channels this client now has, so subscribing twice to the same one does not raise it.

## Subscribed mode

In RESP2 a pushed message and a reply look alike. To avoid confusion, a client with at least one channel may only use `SUBSCRIBE`, `UNSUBSCRIBE`, `PING` and `QUIT` (and in full Redis a few relatives). Anything else gets an error starting `ERR Can't execute`. `PING` answers as `["pong", ""]` here, so that it looks like the other pushed arrays.

The client returns to normal when its last channel goes.

## Where people trip

- Leaving closed connections in the table. Remove a client from all its channels when it disconnects.
- Changing the table while looping over it. Copy the list first.
- Slow readers. If one subscriber stops reading, its unsent messages pile up in your memory. Redis disconnects a subscriber whose backlog grows too large. The finished server does not, which is a real weakness.

## Check

```
python check.py 9
```

## Go further

Add `PSUBSCRIBE`, which takes patterns such as `news.*`. A client may match by name and by pattern at once, and then it gets the message twice. After that, add a limit for slow readers.

Reference: [pubsub.py](../reference/commands/pubsub.py). Manual: [Pub/sub](https://redis.io/docs/latest/develop/pubsub/).
