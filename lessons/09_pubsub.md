# 9. Everyone who is listening

Send a message to every client that wants it, the moment it happens.

When you look at a popular show on Nightowl, the page says "12 seats left", and that number ought to change while you're looking at it. The page could ask the server every second, but with thousands of visitors that's an awful lot of asking for a number that mostly stays the same. It would be nicer if the server spoke up when there was news.

Up to now, everything your server sent was an answer to a question. Now a client can say once that it wants to hear about `seats`, and from then on messages just turn up. The name it listens to is a *channel*. Listening is called *subscribing*, and sending is called *publishing*.

## It works like a radio

[Figure: Publish and subscribe](https://jeyavardhan-l.github.io/creating-redis/pubsub.html#broadcast) Click the pages to let them join or leave, then publish something. The reply to PUBLISH tells you how many got the message.

If your radio is on, you hear the song. If you switch it on a minute later, you've missed it, and the station won't play it again just for you. Your server doesn't keep the messages either, so if nobody's listening, the message is gone. When you can't afford to lose any, use the stream from chapter 7.

## Step 1: a place for more checks

A client that's listening is in a slightly odd position. In the version of RESP you've built, a message and a reply look exactly the same. If a listening client sent `GET`, it couldn't tell the answer from a message that happened to arrive just then. So while it's listening, it may only use a handful of commands.

That gives you a new reason to refuse a command, and chapters 12 and 13 will each bring another one. You could keep adding `if`s to `refuse`, but a list of checks is easier to live with.

```python add commands.py
CHECKS = []                         # each one returns a problem or None


def check(function):
    """Use as @check above a function that may refuse a command."""
    CHECKS.append(function)
    return function
```

```python replace server.py Server.refuse
    def refuse(self, session, name, command, count):
        """A reason to say no, or None."""
        if command is None:
            return f"ERR unknown command '{name[:64]}'"
        if not command.least <= count <= command.most:
            return ("ERR wrong number of arguments "
                    f"for '{name.lower()}' command")
        if session.connection is None:
            return None             # the server is talking to itself
        for check in CHECKS:
            problem = check(self, session, name, command)
            if problem:
                return problem
        return None
```

```python imports server.py
from commands import CHECKS
```

You may wonder how a session could have no connection. It can't yet. Those turn up in chapter 10, when the server starts running commands it reads from a file.

## Step 2: who listens to what

This is a bit like the sorted sets, where you kept the same information in two forms. To publish, you need to go from a channel to its listeners. To count and to clean up, you need to go from a client to its channels.

```python extend server.py Server.__init__
        self.channels = {}          # channel -> connections
```

```python extend server.py Session.__init__
        self.channels = set()       # what this client listens to
```

```python new pubsub.py
"""Messages for everyone who is listening right now."""
from commands import MANY, check, command
from resp import NO_REPLY

WHILE_LISTENING = {"SUBSCRIBE", "UNSUBSCRIBE", "PING", "QUIT"}


@check
def only_listening(server, session, name, command):
    if session.channels and name not in WHILE_LISTENING:
        return (f"ERR Can't execute '{name.lower()}': only (P)SUBSCRIBE / "
                "(P)UNSUBSCRIBE / PING / QUIT are allowed in this context")
    if session.queue is not None and name in ("SUBSCRIBE", "UNSUBSCRIBE"):
        return f"ERR {name} is not allowed inside a transaction"


@command("SUBSCRIBE", 1, MANY)
def subscribe(server, session, *names):
    for name in names:
        server.channels.setdefault(name, set()).add(session.connection)
        session.channels.add(name)
        session.connection.send([b"subscribe", name, len(session.channels)])
    return NO_REPLY


def leave(server, connection, name):
    connection.session.channels.discard(name)
    listeners = server.channels.get(name, set())
    listeners.discard(connection)
    if not listeners:
        server.channels.pop(name, None)


@command("UNSUBSCRIBE", 0, MANY)
def unsubscribe(server, session, *names):
    for name in names or sorted(session.channels) or [None]:
        leave(server, session.connection, name)
        session.connection.send(
            [b"unsubscribe", name, len(session.channels)])
    return NO_REPLY
```

`SUBSCRIBE a b` sends back two replies, one per channel. A normal command can only return one, so this function does its own sending and returns `NO_REPLY`. The number in each reply says how many channels this client is on by now.

## Step 3: publish

```python add pubsub.py
@command("PUBLISH", 2)
def publish(server, session, name, text):
    listeners = list(server.channels.get(name, ()))
    for connection in listeners:
        connection.send([b"message", name, text])
    return len(listeners)
```

The `list(...)` makes a copy before the loop starts. If a client left halfway through and you were looping over the original set, Python would complain that it changed size.

`PING` has a special answer for listeners, in the same shape as their other messages:

```python replace basic.py ping
@command("PING", 0, 1)
def ping(server, session, text=None):
    if session.channels:
        return [b"pong", text or b""]
    return Status("PONG") if text is None else text
```

## Step 4: clients that leave

When a connection closes, it has to come out of the table. You already have a good place for that, `forget` from chapter 8.

```python extend server.py Server.forget
        for name in list(connection.session.channels):
            pubsub.leave(self, connection, name)
```

```python imports server.py
import pubsub
```

This time the import goes into `server.py`, because the server itself uses it. The commands end up in the table all the same.

> **Trap.** Watch out for a listener that stops reading. Its messages pile up in *your* memory. Redis disconnects a listener when too much is waiting for it, and your server doesn't, so adding a limit is a good exercise.

## See it work

```
python talk.py
6379> SUBSCRIBE seats
1) "subscribe"
2) "seats"
3) (number) 1
```

From a second terminal:

```
python talk.py
6379> PUBLISH seats "12 left"
(number) 1
```

The message shows up in the first terminal right away.

```
python check.py 9
```

## Say it out loud

**In:** What is the difference between pub/sub and a stream?

**Out:** Pub/sub delivers to whoever is connected at that moment and doesn't store anything. That's fine for things that only matter right now, like a live counter. A stream keeps its entries, so a reader that was away can catch up. If losing a message would be a problem, I'd use the stream.

## Test yourself

<details><summary>PUBLISH returned 0. Is that an error?</summary>

No, it just means nobody was listening. The message is gone.
</details>

<details><summary>PUBLISH returned 3. Have three clients read the message?</summary>

Not necessarily. The server has written it to three connections, but a client might still be busy, or it might lose its connection before it gets around to reading.
</details>

<details><summary>Why keep a set of channels for each client when the server's table has all of it?</summary>

When a client leaves, you'd have to search every channel to find out where it was listening. With its own set, you know where to go.
</details>
