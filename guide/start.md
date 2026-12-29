# Start here

Get the course onto your computer, run the first check, and see how a lesson works.

## What you need

- Python 3.12 or newer. The checker uses it even if you write your server in another language.
- Git, to download the course and to save your progress.
- A text editor you like.

Nothing else has to be installed. You should be comfortable with functions, loops, dictionaries and classes in some language. You do not need to know Redis or network programming.

Check your Python version:

```
python --version
```

On macOS and Linux the command may be `python3`. In that case, use `python3` wherever the course says `python`.

## Get the course

```
git clone https://github.com/JeyaVardhan-L/creating-redis.git
cd creating-redis
```

The folders you will use:

| Folder | What it holds |
|---|---|
| `workspace/` | Your server. It is almost empty |
| `lessons/` | The text of these pages |
| `tests/` | What the checker runs. Read them whenever a rule is unclear |
| `reference/` | A finished server, for comparing or when you are stuck |

## Run the first check

```
python check.py 1
```

It fails, because there is no server yet:

```
FAIL  01 protocol
...
Nothing is listening on port 64421. The server printed:
TODO: listen on 127.0.0.1:64421
```

That is the starting point. When lesson 1 is done, you see this:

```
pass  01 protocol

All passed.
```

## How to work through a lesson

1. Read "The idea" and the worked example. Then close the page and explain the idea to yourself in a sentence or two.
2. Read the table under "Build it". It is the full list of what the checker wants.
3. Write the code. Try it before you read "Step by step", which gives much of the answer away.
4. Run the checker. Fix the first failure, then run it again.
5. Answer "Test yourself" before you open the answers.
6. Commit your work: `git commit -am "Lesson 1"`.

Expect some lessons to take one evening and others several. Lessons 3, 10 and 12 are the largest.

## Checker options

| Command | What it does |
|---|---|
| `python check.py 4` | Checks lessons 1 to 4 |
| `python check.py 4 --only` | Checks lesson 4 alone |
| `python check.py 4 --all-failures` | Shows every failure, not only the first |
| `python check.py --reference` | Checks the finished server |
| `python check.py 1 --server "node workspace/main.js"` | Checks a server in another language |

The checker starts your program again for almost every test, always with a free port and an empty folder. It adds `--port` and `--dir` to your command.

## Talk to a server by hand

Start the finished server:

```
python -m reference --port 6379
```

If you have `redis-cli`, run `redis-cli -p 6379` in a second terminal. If you do not, a few lines of Python will do:

```
python -c "import socket; s = socket.create_connection(('127.0.0.1', 6379)); s.sendall(b'PING\r\n'); print(s.recv(100))"
```

It prints `b'+PONG\r\n'`.

## Another language

The lessons are written so that they apply to any language, and only the snippets are Python. Your program must accept `--port` and `--dir`, and later the other options, with the same names Redis uses. If it needs compiling, build it first and give the checker the finished program.
