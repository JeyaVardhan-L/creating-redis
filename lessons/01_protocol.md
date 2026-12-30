# 1. The first conversation

Two programs, one connection. Teach yours to hear a command and answer it.

Meet Nightowl, a small site that sells concert tickets. Its web pages are fast to write and slow to serve, because every visit asks the database the same questions. Nightowl wants a second program that keeps answers in memory and hands them back at once. That program is what you will build, and in thirteen chapters it will speak the same language as Redis.

First the two programs have to talk. The web server is the *client*: it asks. Your program is the *server*: it waits for questions and answers them. They are joined by a TCP connection, which works like a pipe. Bytes go in at one end and come out at the other in the same order.

## The pipe has no message borders

Here is the surprise that every network program has to deal with. TCP keeps the order of your bytes, and it does not keep your messages apart. If the client sends two commands, you may receive both in one read, or one and a half.

[Figure: Where does a message end?](https://jeyavardhan-l.github.io/creating-redis/protocol.html#cut) Move the slider to choose where the network cuts the bytes. Then press Deliver twice and watch what your program can do after each part.

So the server needs two things: a *buffer*, which keeps the bytes that have arrived so far, and a rule that says when a whole command is in it. That rule is called *framing*.

## Redis announces every size

You could end each message with a special character. Then no value could ever contain that character. Redis does something better: it says how long each piece is before sending it. The language is called RESP.

[Figure: A command as bytes](https://jeyavardhan-l.github.io/creating-redis/protocol.html#bytes) Type any command. Each card is one piece of what goes down the pipe, with the reason it is there.

`\r\n` is how text shows two bytes, *carriage return* and *line feed*. It ends every line of RESP. The first byte of a line tells you what follows:

| First byte | Meaning | Example |
|---|---|---|
| `*` | A list, with its item count | `*2\r\n` then two values |
| `$` | Bytes, with their length | `$3\r\nabc\r\n` |
| `+` | A short status | `+PONG\r\n` |
| `:` | A whole number | `:42\r\n` |
| `-` | An error | `-ERR no such thing\r\n` |

Commands always arrive as a list of `$` values. A length of `-1` means "nothing here": `$-1\r\n` is a missing value.

## Step 1: turn values into bytes

Work in the `workspace` folder. Begin with replies, because writing is easier than reading. Two small classes keep a status and an error apart from ordinary text.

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

The last line handles lists. It calls `encode` on each item, so lists inside lists work without extra code.

## Step 2: find one whole command

The reader looks at the buffer and gives one of two answers: "here is a command, and it ends at byte 21", or "it has not all arrived yet". The second answer is `None`. It is normal and happens all the time.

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

Two details matter here. The reader uses the announced size and never searches the value for `\r\n`, so a value may contain anything. And it refuses sizes above a limit, because otherwise one client could ask you to wait for more bytes than your computer can hold.

Now test it at every possible cut. This loop is worth more than a dozen examples chosen by hand. Save it as `try.py` in `workspace` and run it. If it prints nothing, everything is right.

```python try
from resp import take_command

whole = b"*2\r\n$4\r\nECHO\r\n$2\r\nhi\r\n"
for cut in range(len(whole)):
    assert take_command(whole[:cut]) is None
assert take_command(whole) == ([b"ECHO", b"hi"], len(whole))
```

## Step 3: a table of commands

By the last chapter there will be about sixty commands. A long chain of `if` would hurt, so keep a dictionary from name to function. The `@command` line above a function puts it in that dictionary, together with how many words it accepts.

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

The first commands are the simplest ones Redis has. `PING` asks "are you there?" and `ECHO` repeats what you say.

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

Nightowl has several web servers, so several clients will be connected at once. Must each have its own thread? Redis says no. One thread asks the operating system "which connections have something for me?", handles those, and asks again. This is an *event loop*.

[Figure: One thread serves everyone](https://jeyavardhan-l.github.io/creating-redis/protocol.html#loop) Watch the loop take one command at a time. Then turn on the slow command and see who has to wait.

Because only one command runs at any moment, no command ever sees another one half finished. You will lean on that in chapters 3 and 8. The price is in the figure: a slow command holds up everybody.

Python's `asyncio` gives you the loop. You write a class with one object per client, and `data_received` is called whenever bytes arrive.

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

Look at the `while` in `pump`. It is the reason one packet with 500 commands works: the server goes on until `take_command` says that nothing whole is left.

## Step 5: start it

Replace everything in `main.py`:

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

`import basic` looks unused. It is there so that the file runs once and its commands enter the table.

## See it work

Start your server in one terminal, from the course folder:

```
python workspace/main.py
```

Open a second terminal and talk to it:

```
python talk.py
6379> PING
PONG
6379> ECHO "hello there"
"hello there"
6379> SING
(error) ERR unknown command 'SING'
```

Then let the checker try the difficult cases, such as commands that arrive one byte at a time:

```
python check.py 1
```

> **Trap.** Handling one command per read works when you test by hand and fails under load. If `test_many_commands_in_one_packet` fails, look at the loop in `pump`.

## Say it out loud

**In:** How does a server know where one command ends and the next begins?

**Out:** The protocol says so. In RESP every command starts with the number of values, and every value starts with its length in bytes. The server keeps arriving bytes in a buffer and takes a command out only when all the announced bytes are there. One read may hold half a command or fifty of them.

## Test yourself

<details><summary>Why not split the input on line breaks?</summary>

A value may contain `\r\n` itself, and splitting would cut it in two. The announced length says exactly how many bytes to take, whatever they are.
</details>

<details><summary>A client sends 500 commands without waiting. What does it gain?</summary>

It pays for one trip across the network instead of 500. The server answers all of them in order. This is called pipelining.
</details>

<details><summary>Why close the connection after invalid bytes?</summary>

Once framing is lost you cannot know where the next command starts. Guessing could run part of a value as a command.
</details>
