# Troubleshooting

What common failures mean and where to look first.

## Nothing is listening on port ...

The checker started your program and could not connect within ten seconds, or the program stopped. What it printed is shown below the message.

- If you see a traceback, your program crashed. Start there.
- If you see nothing, check that you listen on the port from `--port` and not always on 6379.
- Listen on `127.0.0.1`. Some systems treat `localhost` as an IPv6 address.
- If your program fails on an option it does not know, make it ignore unknown options, as the starter file does.

## A test times out

Your server did not reply. The usual causes, most common first:

1. You wait for more bytes although a whole command is already in the buffer. Go on parsing until it says "not complete".
2. The announced length and the bytes you sent do not match, so the client is still waiting for the rest.
3. An exception ended the connection's code without a reply. Look at what your server printed.
4. A blocked client was never woken. Check that the push looks at the waiting clients for that key.

Print both sides as raw bytes. In Python, `print(repr(data))` shows every `\r\n`.

## Expected b'x', got 'x'

The tests keep statuses and data apart. `'OK'` came as `+OK`, while `b'OK'` came as `$2\r\nOK`. You sent the right text in the wrong type.

In the same way, `None` is the missing value `$-1`, and `null array` is `*-1`. The lesson says which one it wants.

## It passes alone and fails with the others

`python check.py 5 --only` passes, but `python check.py 5` does not. An earlier lesson is broken: look at which one says `FAIL`. New checks in dispatch are the usual cause.

If the failures come and go, your computer may be busy. Run one lesson at a time with `--jobs 1`.

## The data is gone after a restart

- Is `--dir` used for every file? The checker looks there.
- Did you open the log to append? Mode `wb` empties it.
- Are writes held in a buffer? The tests stop your server without warning, so anything still in your program's memory is lost.
- Does the replay use the normal dispatch? Then check that it is not refused by a login or replica check.

## A replica never comes up

- Write down every byte in both directions and compare it with the conversation in lesson 12.
- After the snapshot there is no `\r\n`. Reading two extra bytes breaks the first command.
- Bytes that arrive with the snapshot belong to the next phase. Do not throw the rest of the buffer away.

## On Windows

- If `python` opens the Microsoft Store, install Python from python.org, or use `py` instead.
- `redis-cli` has no official Windows version. You can use it inside WSL.

## Still stuck?

Run the failing test against the finished server and compare:

```
python check.py 3 --only --reference
```

Then read the test. Each one is a few lines long, and its name says what it is about.
