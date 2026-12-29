# 1. Protocol

Build a server that accepts connections, understands commands and answers `PING` and `ECHO`.

## The idea

TCP gives you a stream of bytes in order. It does not keep your messages apart. If a client sends two commands, you may receive them in one read, or receive the first and half of the second. Every protocol on top of TCP therefore needs framing: a rule that says where a message ends.

Redis's protocol, RESP, frames by announcing sizes. The first byte gives the type:

| First byte | Meaning | Example |
|---|---|---|
| `+` | Short status | `+PONG\r\n` |
| `-` | Error | `-ERR no such thing\r\n` |
| `:` | Integer | `:42\r\n` |
| `$` | Bytes, with their length first | `$3\r\nabc\r\n` |
| `*` | Array, with its item count first | `*2\r\n` then two values |

A length of `-1` means "nothing": `$-1\r\n` is a missing value and `*-1\r\n` a missing array. A client sends each command as an array of `$` values, so `ECHO hi` travels as:

```
*2\r\n$4\r\nECHO\r\n$2\r\nhi\r\n
```

Because the length comes first, the content can hold any byte, including `\r\n`.

## A command, byte by byte

Here is `ECHO hi` again with every piece named:

```text
*2\r\n        an array of 2 values follows
$4\r\n        the first value is 4 bytes long
ECHO\r\n      those 4 bytes, then the terminator
$2\r\n        the second value is 2 bytes long
hi\r\n        those 2 bytes, then the terminator
```

The reply is a single value: `$2\r\nhi\r\n`.

Now suppose the network delivers this in two parts, and the first ends in the middle:

```text
read 1:  *2\r\n$4\r\nECHO\r\n$2\r      not a whole command yet: keep it, reply to nothing
read 2:  \nhi\r\n*1\r\n$4\r\nPING\r\n   now two commands are complete: answer both, in order
```

A server that handles only "one read, one command" fails on both reads. Yours needs to handle both without treating either as special.

## Build it

1. Listen on `127.0.0.1` at the port given by `--port`.
2. Keep a buffer for each connection. Add what arrives to it.
3. Write a parser that takes the buffer and returns either a command and where it ended, or "not complete yet".
4. After each read, run commands until the parser says "not complete yet".
5. Serve many clients at once.

| Command | Reply |
|---|---|
| `PING` | `PONG` as a status |
| `PING text` | `text` as bytes |
| `ECHO text` | `text` as bytes |
| Anything unknown | An error starting `ERR unknown command` |
| Wrong argument count | An error starting `ERR wrong number of arguments` |

Command names ignore case. After an error the connection stays open.

## Step by step

**Start with replies.** They are easier than commands. Give statuses and errors their own small types, so they are not mistaken for ordinary data.

```python
class Status(str):
    """A short status, such as OK."""

class Error(str):
    """A message starting with an error code."""

def encode(value):
    if value is None:
        return b"$-1\r\n"
    if isinstance(value, Status):
        return b"+%s\r\n" % value.encode()
    if isinstance(value, Error):
        return b"-%s\r\n" % value.encode()
    if isinstance(value, int):
        return b":%d\r\n" % value
    if isinstance(value, bytes):
        return b"$%d\r\n%s\r\n" % (len(value), value)
    return b"*%d\r\n" % len(value) + b"".join(encode(v) for v in value)

assert encode(Status("PONG")) == b"+PONG\r\n"
assert encode([b"a", 7, None]) == b"*3\r\n$1\r\na\r\n:7\r\n$-1\r\n"
```

**Then the parser.** It never waits and never changes the buffer. It looks at what is there and either reports a whole command with its size, or returns `None`.

```python
def read_number(buffer, at):
    """The number on the line starting at `at`, and where the next line starts."""
    end = buffer.find(b"\r\n", at)
    if end < 0:
        return None
    return int(buffer[at:end]), end + 2

def take_command(buffer):
    if not buffer:
        return None
    if buffer[:1] != b"*":
        raise ValueError("a command must be an array")
    header = read_number(buffer, 1)
    if header is None:
        return None
    count, at = header
    args = []
    for _ in range(count):
        if at >= len(buffer):
            return None
        header = read_number(buffer, at + 1)      # skip the "$"
        if header is None:
            return None
        size, at = header
        if len(buffer) < at + size + 2:
            return None
        args.append(bytes(buffer[at:at + size]))
        at += size + 2
    return args, at
```

**Test it at every possible cut.** This loop is worth more than a dozen hand-written cases.

```python
whole = b"*2\r\n$4\r\nECHO\r\n$2\r\nhi\r\n"
for cut in range(len(whole)):
    assert take_command(whole[:cut]) is None
assert take_command(whole) == ([b"ECHO", b"hi"], len(whole))
```

**Connect it to a socket.** One object per client owns one buffer. The `while` loop is what makes many commands in one packet work.

```python
import asyncio

def run(args):
    name = args[0].upper()
    if name == b"PING":
        return args[1] if len(args) > 1 else Status("PONG")
    if name == b"ECHO" and len(args) == 2:
        return args[1]
    return Error("ERR unknown command")       # argument counts are left to you

class Connection(asyncio.Protocol):
    def connection_made(self, transport):
        self.transport = transport
        self.buffer = bytearray()

    def data_received(self, data):
        self.buffer += data
        while (found := take_command(self.buffer)) is not None:
            args, used = found
            del self.buffer[:used]
            self.transport.write(encode(run(args)))

async def main(port):
    loop = asyncio.get_running_loop()
    server = await loop.create_server(Connection, "127.0.0.1", port)
    await server.serve_forever()
```

Call it with `asyncio.run(main(options.port))` from the starter file. What is missing is up to you: the argument count check, limits on the announced sizes, and what to do when `take_command` raises.

**Replace the `if` chain early.** By lesson 13 there are more than 60 commands. A dictionary from name to function, with the number of arguments each one accepts, keeps `run` short and gives you both error messages in one place.

## One thread is enough

Redis runs commands on a single thread. An event loop asks the operating system which sockets have data, handles those, and asks again. Commands work on memory and finish in microseconds, so clients hardly notice each other.

The gain is that a command never sees another one half done, and you need no locks. Lessons 3 and 8 depend on that, so choose an event loop over a thread per client. In Python that is `asyncio`; an `asyncio.Protocol` class fits well because it hands you bytes as they arrive.

## Where people trip

- Treating one read as one command. It works by hand and fails under load.
- Searching for `\r\n` to find the end of a value. Use the length.
- Decoding input to text. Keys and values are bytes.
- Trusting the announced length. Set limits, or one client can make you reserve all your memory.

## Check

```
python check.py 1
```

## Test yourself

<details><summary>Why can the parser not just split the input on line breaks?</summary>

A value may contain `\r\n` itself. Splitting would cut that value in two. The announced length says exactly how many bytes to take, whatever they are.
</details>

<details><summary>A client sends 500 commands in one packet. Does the server need to send 500 packets back?</summary>

No. It has to send 500 replies in the same order, and they may share packets. Sending many commands without waiting for each reply is called pipelining. It is fast because the client pays for one round trip instead of 500.
</details>

<details><summary>What should happen after bytes that are not valid RESP?</summary>

Send an error and close the connection. Once framing is lost you cannot know where the next command starts, and guessing could run part of a value as a command.
</details>

## Go further

Accept plain text lines as well, so `telnet localhost 6379` works. Then measure: how many `PING`s a second can you answer one at a time, and how many when a client sends 100 together?

Reference: [protocol.py](../reference/protocol.py), and `Connection` in [server.py](../reference/server.py). Specification: [RESP](https://redis.io/docs/latest/develop/reference/protocol-spec/).
