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

## Step by step

**Keep two views again.** From channel to connections, for publishing. From connection to channels, for counting and for cleaning up.

```python
class Channels:
    def __init__(self):
        self.members = {}         # channel -> connections
        self.joined = {}          # connection -> channels

    def subscribe(self, client, channel):
        self.members.setdefault(channel, set()).add(client)
        self.joined.setdefault(client, set()).add(channel)
        return len(self.joined[client])

    def unsubscribe(self, client, channel):
        mine = self.joined.get(client, set())
        mine.discard(channel)
        members = self.members.get(channel, set())
        members.discard(client)
        if not members:
            self.members.pop(channel, None)
        return len(mine)

    def leave(self, client):
        for channel in list(self.joined.pop(client, ())):
            self.unsubscribe(client, channel)

table = Channels()
assert table.subscribe("A", "news") == 1
assert table.subscribe("A", "sport") == 2
assert table.subscribe("A", "news") == 2      # already there
table.subscribe("B", "news")
table.leave("A")
assert table.members == {"news": {"B"}}
```

**Allow several replies.** `SUBSCRIBE a b` sends these bytes, as two arrays one after the other:

```text
*3\r\n$9\r\nsubscribe\r\n$1\r\na\r\n:1\r\n
*3\r\n$9\r\nsubscribe\r\n$1\r\nb\r\n:2\r\n
```

If your commands return one value each, add a type that means "encode each of these on its own".

**Encode a message once.** For 1,000 subscribers, build the bytes a single time and write the same bytes to every connection.

**Check the mode in dispatch.** It belongs next to the check for queued commands, and later the one for passwords.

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

## Test yourself

<details><summary>PUBLISH returned 0. Is that an error?</summary>

No. It means that nobody was listening, and the message is gone.
</details>

<details><summary>Does PUBLISH 3 mean that three clients have read the message?</summary>

It means that the server wrote it to three connections. A client may still be busy, or lose its connection before it reads the message.
</details>

<details><summary>Where does pub/sub fit well?</summary>

Where only the present matters: a live score, "someone is typing", or telling other servers to drop a cached value. For anything you would want to read later, use a stream.
</details>

## Go further

Add `PSUBSCRIBE`, which takes patterns such as `news.*`. A client may match by name and by pattern at once, and then it gets the message twice. After that, add a limit for slow readers.

Reference: [pubsub.py](../reference/commands/pubsub.py). Manual: [Pub/sub](https://redis.io/docs/latest/develop/pubsub/).
