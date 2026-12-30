# 1. The first conversation

Get two programs talking, and teach yours to understand a command and answer it.

Nightowl is a small site that sells concert tickets, and it has a problem you've probably seen before: every time someone opens a page, the site asks its database the same questions all over again. The answers hardly ever change, but the visitor waits for them anyway. What Nightowl would like is a second program that remembers the answers and hands them back straight away. You're going to write that program, and by chapter 13 it will speak the same language as Redis.

Before it can remember anything, though, it has to be able to talk. The website's program is the *client*, which just means it's the one asking. Yours is the *server*, the one that sits there waiting for questions. Between them runs a TCP connection, and you can picture it as a pipe: bytes go in at one end and come out at the other in the same order.

## The pipe has no message borders

This catches almost everyone the first time they write a network program. TCP promises to keep your bytes in order, but it has no idea what a "message" is. If the client sends two commands, you might get both in one read. You might also get one and a half, and the missing half a moment later.

[Figure: Where does a message end?](https://jeyavardhan-l.github.io/creating-redis/protocol.html#cut) Use the slider to pick where the network cuts the bytes. Then press Deliver twice and see what your program can do with each part.

So you'll need somewhere to keep the bytes that have arrived so far, which is called a *buffer*, and some way to tell when there's a whole command in it. Working out where one message stops and the next begins is known as *framing*.

## Redis announces every size

You could end each message with a special character, and plenty of protocols do. The trouble is that no value could ever contain that character. Redis gets around this by saying how long each piece is before sending it. Its language is called RESP, and it's simple enough to read by eye.

[Figure: A command as bytes](https://jeyavardhan-l.github.io/creating-redis/protocol.html#bytes) Type any command you like. Each card is one piece of what goes down the pipe, with a note on why it's there.

The `\r\n` you see everywhere stands for two bytes, *carriage return* and *line feed*, a pair that goes back to the days of typewriters. Every line of RESP ends with it. The first byte of a line tells you what's coming:

| First byte | Meaning | Example |
|---|---|---|
| `*` | A list, with its item count | `*2\r\n` then two values |
| `$` | Bytes, with their length | `$3\r\nabc\r\n` |
| `+` | A short status | `+PONG\r\n` |
| `:` | A whole number | `:42\r\n` |
| `-` | An error | `-ERR no such thing\r\n` |

Commands always arrive as a list of `$` values. There's one odd case to know about: a length of `-1` means "nothing here", so `$-1\r\n` is a missing value.

## Step 1: turn values into bytes

Everything you write goes in the `workspace` folder. We'll start with replies, since writing RESP is easier than reading it. The two small classes at the top are there so that a status like `OK` or an error can't be mixed up with ordinary text.

```python new resp.py
"""RESP, the language Redis clients speak."""

MAX_ITEMS = 1024 * 1024            # values in one command
MAX_SIZE = 512 * 1024 * 1024       # bytes in one value


class Status(str):
    """A short answer such as OK."""


class ReplyError(Exception):
    """An error for the client. It starts with a code, such as ERR."""


class ProtocolError(Exception):
    """These bytes are not RESP. The connection cannot go on."""


OK = Status("OK")
NULL_ARRAY = object()              # a missing list
NO_REPLY = object()                # send nothing at all


def encode(value):
    """Any reply, as bytes."""
    if value is NO_REPLY:
        return b""
    if value is None:
        return b"$-1\r\n"
    if value is NULL_ARRAY:
        return b"*-1\r\n"
    if isinstance(value, Status):
        return b"+%s\r\n" % value.encode()
    if isinstance(value, ReplyError):
        one_line = " ".join(str(value).split())
        return b"-%s\r\n" % one_line.encode()
    if isinstance(value, int):
        return b":%d\r\n" % value
    if isinstance(value, str):
        value = value.encode()
    if isinstance(value, bytes):
        return b"$%d\r\n%s\r\n" % (len(value), value)
    return b"*%d\r\n" % len(value) + b"".join(encode(v) for v in value)
```

The last line deals with lists by calling `encode` on each item, which means a list inside a list works too and you didn't have to do anything for it.

## Step 2: find one whole command

Now the reading. Your reader looks at the buffer and says either "here's a command, and it ends at byte 21" or "I don't have all of it yet". For the second case it returns `None`. That isn't an error, it's going to happen constantly.

```python add resp.py
def read_number(buffer, at, limit):
    """The number on this line, and where the next line starts."""
    end = buffer.find(b"\r\n", at)
    if end < 0:
        if len(buffer) - at > 20:
            raise ProtocolError("invalid length")
        return None
    digits = bytes(buffer[at:end])
    if not digits.isdigit() or len(digits) > 10 or int(digits) > limit:
        raise ProtocolError("invalid length")
    return int(digits), end + 2


def take_command(buffer, at=0):
    """One command and where it ends, or None if some is missing."""
    if at >= len(buffer):
        return None
    if buffer[at:at + 1] != b"*":
        return take_plain_line(buffer, at)
    found = read_number(buffer, at + 1, MAX_ITEMS)
    if found is None:
        return None
    count, at = found
    words = []
    for _ in range(count):
        if at >= len(buffer):
            return None
        if buffer[at:at + 1] != b"$":
            raise ProtocolError("expected '$'")
        found = read_number(buffer, at + 1, MAX_SIZE)
        if found is None:
            return None
        size, at = found
        if len(buffer) < at + size + 2:
            return None
        words.append(bytes(buffer[at:at + size]))
        at += size + 2
    return words, at


def take_plain_line(buffer, at):
    """Words typed by hand, so that telnet works too."""
    end = buffer.find(b"\n", at)
    if end < 0:
        if len(buffer) - at > 65536:
            raise ProtocolError("too big inline request")
        return None
    return bytes(buffer[at:end]).split(), end + 1
```

Notice that the reader takes exactly as many bytes as were announced and never goes looking for `\r\n` inside a value, so a value can contain anything at all. It also refuses sizes above a limit. Without that, a single client could announce more bytes than your computer can hold and leave you waiting for them.

Time to test it, by cutting a message at every possible point. This little loop finds more bugs than a dozen examples you'd come up with yourself. Save it as `try.py` in `workspace` and run it. If it prints nothing, you're good.

```python try
from resp import take_command

whole = b"*2\r\n$4\r\nECHO\r\n$2\r\nhi\r\n"
for cut in range(len(whole)):
    assert take_command(whole[:cut]) is None
assert take_command(whole) == ([b"ECHO", b"hi"], len(whole))
```

## Step 3: a table of commands

You'll have about sixty commands by the last chapter, and nobody wants to read an `if` chain that long. Keep a dictionary that goes from a command's name to its function. Writing `@command` above a function puts it in there, along with how many words it accepts.

```python new commands.py
"""The table of commands. Every chapter adds to it."""

COMMANDS = {}
MANY = 1_000_000


class Command:
    def __init__(self, function, least, most, writes):
        self.function = function
        self.least = least          # fewest words after the name
        self.most = most
        self.writes = writes        # can it change the data?


def command(name, least, most=None, writes=False):
    """Use as @command("GET", 1). With one number, it is exact."""
    def register(function):
        limit = least if most is None else most
        COMMANDS[name] = Command(function, least, limit, writes)
        return function
    return register
```

The first two commands are about as simple as Redis gets. `PING` asks if you're there, and `ECHO` says back whatever you sent.

```python new basic.py
"""Commands that do not touch any data."""
from commands import MANY, command
from resp import NO_REPLY, OK, Status


@command("PING", 0, 1)
def ping(server, session, text=None):
    return Status("PONG") if text is None else text


@command("ECHO", 1)
def echo(server, session, text):
    return text


@command("QUIT", 0)
def quit_(server, session):
    session.connection.send(OK)
    session.connection.transport.close()
    return NO_REPLY


@command("COMMAND", 0, MANY)
def command_list(server, session, *words):
    return []                       # redis-cli asks for this at startup
```

## Step 4: one thread, many clients

Nightowl runs several web servers, so you'll have several clients connected at the same time. You might expect to need a thread for each one, but Redis runs its commands on a single thread. That thread asks the operating system which connections have something to say, deals with those, and then asks again. This is an *event loop*.

[Figure: One thread serves everyone](https://jeyavardhan-l.github.io/creating-redis/protocol.html#loop) Press Run and watch the loop take one command at a time. Then switch on the slow command and see who ends up waiting.

Since only one command runs at a time, no command can ever catch another one halfway through its work. You'll be glad of that in chapters 3 and 8. The downside is the one you saw in the figure: if a command is slow, everybody waits for it.

Python's `asyncio` already has the loop. You write a class, `asyncio` makes one object of it per client, and it calls `data_received` whenever bytes come in.

```python new server.py
"""The server: connections on one side, commands on the other."""
import asyncio

from commands import COMMANDS
from resp import ProtocolError, ReplyError, encode, take_command


class Session:
    """What the server remembers about one client."""

    def __init__(self, connection=None):
        self.connection = connection


class Connection(asyncio.Protocol):
    """One client. It owns one buffer."""

    def __init__(self, server):
        self.server = server
        self.session = Session(self)
        self.buffer = bytearray()

    def connection_made(self, transport):
        self.transport = transport

    def data_received(self, data):
        self.buffer += data
        self.pump()

    def pump(self):
        """Run every whole command in the buffer, in order."""
        while not self.transport.is_closing():
            words = self.next_command()
            if words is None:
                return
            if words:
                self.send(self.server.dispatch(self.session, words))

    def next_command(self):
        try:
            found = take_command(self.buffer)
        except ProtocolError as error:
            self.send(ReplyError(f"ERR Protocol error: {error}"))
            self.transport.close()
            return None
        if found is None:
            return None
        words, end = found
        del self.buffer[:end]
        return words

    def send(self, value):
        self.transport.write(encode(value))


class Server:
    def __init__(self, options):
        self.options = options

    def dispatch(self, session, words):
        """Find the command, check it, run it."""
        name = words[0].decode("latin-1").upper()
        command = COMMANDS.get(name)
        problem = self.refuse(session, name, command, len(words) - 1)
        if problem:
            return ReplyError(problem)
        return self.call(session, command, words)

    def refuse(self, session, name, command, count):
        """A reason to say no, or None."""
        if command is None:
            return f"ERR unknown command '{name[:64]}'"
        if not command.least <= count <= command.most:
            return ("ERR wrong number of arguments "
                    f"for '{name.lower()}' command")
        return None

    def call(self, session, command, words):
        try:
            return command.function(self, session, *words[1:])
        except ReplyError as error:
            return error

    async def serve(self):
        loop = asyncio.get_running_loop()
        listener = await loop.create_server(
            lambda: Connection(self), "127.0.0.1", self.options.port)
        print(f"Ready on port {self.options.port}", flush=True)
        await listener.serve_forever()
```

Have a look at the `while` in `pump`. When a client packs 500 commands into one packet, that loop is why they all get answered: it keeps going until `take_command` says there's nothing whole left.

## Step 5: start it

Replace everything in `main.py` with this:

```python new main.py
"""Starts the server: python main.py --port 6379"""
import argparse
import asyncio

import basic
from server import Server


def add_options(parser):
    parser.add_argument("--port", type=int, default=6379)
    parser.add_argument("--dir", default=".")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    add_options(parser)
    options, _ = parser.parse_known_args()
    try:
        asyncio.run(Server(options).serve())
    except KeyboardInterrupt:
        pass
```

Your editor may tell you that `import basic` is unused. Leave it in. Importing the file is what runs it, and running it is what puts its commands into the table.

## See it work

Start your server in one terminal, from the course folder:

```
python workspace/main.py
```

Then open a second terminal and say hello:

```
python talk.py
6379> PING
PONG
6379> ECHO "hello there"
"hello there"
6379> SING
(error) ERR unknown command 'SING'
```

You've got a working server. Now let the checker be mean to it, for example by sending a command one byte at a time:

```
python check.py 1
```

> **Trap.** If you handle only one command per read, everything looks fine while you test by hand, and then it breaks as soon as there's real traffic. When `test_many_commands_in_one_packet` fails, the loop in `pump` is the place to look.

## Say it out loud

**In:** How does a server know where one command ends and the next begins?

**Out:** The protocol tells it. In RESP, a command starts with how many values it has, and each value starts with its length in bytes. The server collects whatever arrives in a buffer and only takes a command out once all the announced bytes are there. A single read might bring half a command, or fifty of them.

## Test yourself

<details><summary>Why not just split the input on line breaks?</summary>

Because a value is allowed to contain `\r\n`, and then you'd cut it in two. With the length announced up front, you know exactly how many bytes to take and don't care what they are.
</details>

<details><summary>A client sends 500 commands without waiting for replies. What does it gain?</summary>

It pays for one trip across the network instead of 500, and the server still answers everything in order. This is called pipelining.
</details>

<details><summary>Why close the connection after invalid bytes?</summary>

Once you've lost your place, there's no way to tell where the next command starts. If you guess wrong, you could end up running part of somebody's value as a command.
</details>
