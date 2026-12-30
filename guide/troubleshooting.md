# When something breaks

What the common failures mean, and where to look first.

## Nothing is listening on port ...

The checker started your program and could not connect within ten seconds, or the program stopped. What it printed is shown below the message.

- If you see a traceback, your program crashed. Read its last line first.
- If you see nothing, check that you listen on the port from `--port`.
- Listen on `127.0.0.1`. On some systems `localhost` means something else.

## NameError, AttributeError or ImportError

Most often a small block was missed. Look for these:

- An "Add to the imports" block that you skipped.
- Lines for `__init__` that landed in the wrong class. `Session`, `Connection` and `Server` each have one.
- Wrong indentation. Methods of a class start with four spaces, their contents with eight.

Then compare with the finished chapter:

```
python checkpoint.py 4
```

## ERR unknown command

The file with that command was not loaded. Check the imports in `main.py`. Each chapter adds one line there.

## A test times out

Your server did not answer. The usual reasons, most common first:

1. An exception ended the connection. Look at what your server printed.
2. A whole command is in the buffer, but you are waiting for more bytes. Look at the loop in `pump`.
3. The length you announced and the bytes you sent do not match, so the client waits for the rest.
4. Nobody woke a waiting client. Look at `serve_waiting`.

To see the bytes, add `print(repr(data))` in `data_received`. It shows every `\r\n`.

## Expected b'x', got 'x'

The tests keep statuses and data apart. `'OK'` came as `+OK`, and `b'OK'` came as `$2\r\nOK`. You sent the right text in the wrong form. In the same way, `None` is `$-1`, and `null array` is `*-1`.

## The data is gone after a restart

- Did you start the server with the same `--dir` both times?
- Did you use `--appendonly yes` both times?
- Is the log opened with mode `"ab"`? Mode `"wb"` empties it.

## A replica never comes up

- Compare every message with the figure in chapter 12.
- After the snapshot there is no `\r\n`. If you read two bytes too many, the first command is broken.
- Bytes that arrive together with the snapshot belong to the next phase. Leave them in the buffer.

## On Windows

- If `python` opens the Microsoft Store, install Python from python.org, or use `py` instead.
- If PowerShell shows an error about running scripts, use the Command Prompt.
- `redis-cli` has no official Windows version. `talk.py` does the same job here.

## Still stuck?

Run the same test against the finished server:

```
python check.py 3 --only --reference
```

If that passes, read the test itself in `tests/`. Each one is a few lines long, and its name says what it is about. If you think the guide is wrong, please [open an issue](https://github.com/JeyaVardhan-L/creating-redis/issues).
