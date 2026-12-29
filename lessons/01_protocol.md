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

## Go further

Accept plain text lines as well, so `telnet localhost 6379` works. Then measure: how many `PING`s a second can you answer one at a time, and how many when a client sends 100 together?

Reference: [protocol.py](../reference/protocol.py), and `Connection` in [server.py](../reference/server.py). Specification: [RESP](https://redis.io/docs/latest/develop/reference/protocol-spec/).
