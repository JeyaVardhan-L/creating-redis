# Before you begin

Six words, one download, and a first check that fails on purpose.

You do not need to know Redis or anything about networks. You should have written small programs before, and know what a function, a dictionary and a class are.

## Six words that make the rest easy

**Server.** A program that waits for questions and answers them. Your laptop becomes one the moment you start such a program on it.

**Client.** The program that asks. In this course the main client is the website of Nightowl, a small ticket shop.

**Port.** A number that says which program on a computer a message is for. Redis uses 6379, and so will you.

**Byte.** A number from 0 to 255. Everything that travels through a network or lies in a file is a row of bytes. Letters are too: `A` is 65.

**Key and value.** A name, and what is stored under it. In `SET city Oslo`, the key is `city` and the value is `Oslo`.

**Redis.** A server that keeps keys and values in memory, where they can be read far faster than from a disk. It is used behind a great many websites. You will build a smaller one that speaks the same language, so programs written for Redis can talk to yours.

## What you need

- Python 3.12 or newer
- Git, to download the course
- Any text editor

There is nothing else to install. Check your Python version:

```
python --version
```

On macOS and Linux the command may be `python3`. In that case use `python3` wherever this guide says `python`.

## Get the course

```
git clone https://github.com/JeyaVardhan-L/creating-redis.git
cd creating-redis
```

| Folder or file | What it is for |
|---|---|
| `workspace/` | Your server. This is where you write |
| `check.py` | Tests your server and says what is wrong |
| `talk.py` | Lets you type commands to a server |
| `checkpoint.py` | Writes out the code of any chapter, to compare with yours |
| `reference/` | A finished server with a few extras |

## Run the first check

```
python check.py 1
```

It fails, because there is no server yet:

```
Nothing is listening on port 64421. The server printed:
TODO: listen on 127.0.0.1:64421
```

That is your starting point. At the end of chapter 1 the same command says `All passed.`

## How a chapter works

Each chapter begins with something that goes wrong at Nightowl. Then come the idea, the figures and the steps.

1. Read until the first step, and play with the figures. They show things that are hard to say in words.
2. Work through the steps in order. Every code block says where it goes.
3. Try your server by hand under "See it work".
4. Run the check. Fix the first failure, then run it again.
5. Answer the question under "Say it out loud" before you read the answer.

If you want more of a challenge, read only the text of a step, write the code yourself, and compare afterwards. The check does not care how you did it.

## What the labels on the code mean

| Label | What to do |
|---|---|
| New file | Create this file in `workspace/`. If it exists, replace all of it |
| Add to the imports | Put these lines near the other imports at the top |
| Add to the end | Put this at the end of the file |
| Add to the class | Put these methods at the end of that class |
| Add to the function | Put these lines at the end of that function, with the same indentation |
| Replace | This takes the place of the function with the same name |
| Try it | An experiment. It is not part of the server |

## When you are stuck

Write out the finished code of a chapter and compare it with yours:

```
python checkpoint.py 4
```

This creates `checkpoints/04` and never touches your own files. The page [When something breaks](troubleshooting.md) explains the most common failures.

## Another language

The checker talks to your server over the network, so it does not matter what it is written in. Tell it how to start your program:

```
python check.py 1 --server "node workspace/main.js"
```

Your program has to accept `--port` and `--dir`, and later the other options, with the same names. The explanations apply to any language. Only the code is Python.
