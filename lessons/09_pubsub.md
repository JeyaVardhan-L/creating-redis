# 9. Everyone who is listening

Send a message to all clients that want it, right now.

On the page of a popular show, Nightowl displays "12 seats left", and the number should change while people look at it. Asking the server every second would be wasteful. It is better if the server speaks up by itself when something happens.

So far, every reply answered a question. Now a client says once "I want to hear about `seats`", and after that messages simply arrive. The name it listens to is a *channel*. Listening is *subscribing*, and sending is *publishing*.

## A radio station, not a mailbox

[Figure: Publish and subscribe](https://jeyavardhan-l.github.io/creating-redis/pubsub.html#broadcast) Click the listeners to let them join or leave, then publish. The reply to PUBLISH says how many got the message.

Think of a radio. Whoever is tuned in hears the song. Whoever switches on later has missed it. The server keeps nothing: if nobody listens, the message is gone. When messages must not be lost, use the stream from chapter 7.

## Step 1: a place for more checks

A client that listens is in a special state. In the version of RESP you built, a message that was pushed and a reply to a command look the same. If a listening client sent `GET`, it could not tell the answer from a message. So a listening client may only use a few commands.

That is a new kind of refusal, and chapters 12 and 13 each bring another. Instead of making `refuse` longer every time, give it a list of checks.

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

A session without a connection does not exist yet. It appears in chapter 10, when the server runs commands from a file.

## Step 2: who listens to what

As with sorted sets, keep two views. From channel to listeners, for publishing. From client to channels, for counting and cleaning up.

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

`SUBSCRIBE a b` sends two replies, one for each channel. That is why the function sends them itself and returns `NO_REPLY`. The number in each reply says how many channels this client now has.

## Step 3: publish

```python add pubsub.py
@command("PUBLISH", 2)
def publish(server, session, name, text):
    listeners = list(server.channels.get(name, ()))
    for connection in listeners:
        connection.send([b"message", name, text])
    return len(listeners)
```

`list(...)` makes a copy first. If a client leaves while you go through the set, Python would complain that the set has changed.

`PING` has a special answer for listeners, in the shape of the other messages:

```python replace basic.py ping
@command("PING", 0, 1)
def ping(server, session, text=None):
    if session.channels:
        return [b"pong", text or b""]
    return Status("PONG") if text is None else text
```

## Step 4: clients that leave

A closed connection must not stay in the table. `forget` from chapter 8 is the right place.

```python extend server.py Server.forget
        for name in list(connection.session.channels):
            pubsub.leave(self, connection, name)
```

```python imports server.py
import pubsub
```

This time the import goes into `server.py`, because the server uses it. That also puts the commands in the table.

> **Trap.** A listener that stops reading is dangerous. Its messages pile up in *your* memory. Redis disconnects a listener when too much is waiting for it. Your server does not, and adding a limit is a good exercise.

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

The message appears in the first terminal at once.

```
python check.py 9
```

## Say it out loud

**In:** What is the difference between pub/sub and a stream?

**Out:** Pub/sub delivers to whoever is connected at that moment and stores nothing. It suits things that only matter now, such as a live counter. A stream keeps its entries, so a reader that was away can catch up. If losing a message would be a problem, use the stream.

## Test yourself

<details><summary>PUBLISH returned 0. Is that an error?</summary>

No. Nobody was listening, and the message is gone.
</details>

<details><summary>PUBLISH returned 3. Have three clients read the message?</summary>

The server has written it to three connections. A client may still be busy, or lose its connection before it reads.
</details>

<details><summary>Why keep the channels of each client, when the server's table has everything?</summary>

When a client leaves, you would have to look through every channel to find it. With its own set you know where to go.
</details>
