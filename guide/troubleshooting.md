# When something breaks

What the common failures mean, and where to look first.

## Nothing is listening on port ...

Either your program stopped, or the checker couldn't connect to it within ten seconds. Whatever your program printed is shown below the message.

- If there's a traceback, your program crashed. Start with the last line of it.
- If there's nothing, check that you're really listening on the port from `--port`.
- Listen on `127.0.0.1`. On some systems `localhost` means something slightly different.

## NameError, AttributeError or ImportError

You've probably skipped a small block somewhere. The usual suspects are:

- An "Add to the imports" block that got overlooked.
- Lines for `__init__` that ended up in the wrong class. `Session`, `Connection` and `Server` each have their own.
- Indentation. The methods of a class start with four spaces, and the code inside them with eight.

If you can't spot it, compare with the finished chapter:

```
python checkpoint.py 4
```

## ERR unknown command

The file with that command never got loaded. Have a look at the imports in `main.py`. Most chapters add one line there.

## A test times out

Your server didn't answer. These are the usual reasons, with the most common first:

1. An exception ended the connection. Look at what your server printed.
2. There's a whole command in the buffer, but you're still waiting for more bytes. Look at the loop in `pump`.
3. You announced one length and sent another, so the client is waiting for the rest.
4. Nobody woke up a waiting client. Look at `serve_waiting`.

It often helps to see the actual bytes. Put `print(repr(data))` in `data_received`, and you'll see every `\r\n`.

## Expected b'x', got 'x'

The tests keep statuses and data apart. `'OK'` arrived as `+OK`, while `b'OK'` arrived as `$2\r\nOK`, so you sent the right text in the wrong form. In the same way, `None` stands for `$-1` and `null array` for `*-1`.

## The data is gone after a restart

- Did you start the server with the same `--dir` both times?
- Did you use `--appendonly yes` both times?
- Is the log opened with mode `"ab"`? With `"wb"`, the file is emptied every time you open it.

## A replica never comes up

- Go through the figure in chapter 12 and compare every message with what you send.
- There's no `\r\n` after the snapshot. If you read two bytes too many, the first command is broken.
- Bytes that arrive together with the snapshot belong to the next phase, so leave them in the buffer.

## On Windows

- If typing `python` opens the Microsoft Store, install Python from python.org, or use `py` instead.
- If PowerShell complains about running scripts, use the Command Prompt.
- There's no official `redis-cli` for Windows. `talk.py` does the same job here.

## Still stuck?

Run the same test against the finished server:

```
python check.py 3 --only --reference
```

If that one passes, open the test itself in `tests/`. They're only a few lines each, and the name tells you what it's about. And if you think the guide has it wrong, please [open an issue](https://github.com/JeyaVardhan-L/creating-redis/issues).
