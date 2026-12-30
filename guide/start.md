# Before you begin

Six words, one download, and a first check that's supposed to fail.

You don't need to know anything about Redis or networks. It helps if you've written a few small Python programs, so that functions, dictionaries and classes don't scare you.

## Six words that make the rest easy

A *server* is a program that waits for questions and answers them. It doesn't have to be a big machine in a data centre. Your laptop becomes a server the moment you start such a program on it.

A *client* is the program that asks. In this course that's usually the website of Nightowl, a small ticket shop I made up.

A computer can run lots of servers at once, so each one gets a number, its *port*, and messages say which port they're for. Redis uses 6379, and you will too.

A *byte* is a number from 0 to 255. Anything that travels through a network or sits in a file is a row of bytes, and that includes text. The letter `A`, for example, is 65.

A *key* is a name, and its *value* is whatever you stored under that name. In `SET city Oslo`, the key is `city` and the value is `Oslo`.

And *Redis* is a server that keeps keys and values in memory, where you can get at them much faster than on a disk. An enormous number of websites use it. You're going to build a smaller one that speaks the same language, which means that programs written for Redis can talk to yours.

## What you need

You need Python 3.12 or newer, Git to download the course, and any text editor you like. There's nothing else to install. To see which version of Python you have:

```
python --version
```

On macOS and Linux the command may be called `python3`. If so, type `python3` wherever this guide says `python`.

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

It fails, and it should, because you haven't written a server yet:

```
Nothing is listening on port 64421. The server printed:
TODO: listen on 127.0.0.1:64421
```

By the end of chapter 1, the same command will say `All passed.`

## How a chapter works

Every chapter starts with something going wrong at Nightowl. Then you get the idea behind the fix, a few figures to play with, and the code in small steps. I'd go through it like this:

1. Read up to the first step and try the figures. Some things are hard to explain in words and obvious once you've clicked on them.
2. Do the steps in order. Each code block tells you where it goes.
3. Try your server by hand in "See it work".
4. Run the check. If something fails, fix the first failure and run it again.
5. Read the question in "Say it out loud" and answer it yourself before you look at mine.

Want it harder? Read the text of a step, write the code yourself, and only then compare. The check doesn't care how you did it.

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

You can write out the finished code of any chapter and compare it with yours:

```
python checkpoint.py 4
```

This puts it in `checkpoints/04` and never touches your own files. The page [When something breaks](troubleshooting.md) covers the failures you're most likely to run into.

## Another language

The checker talks to your server over the network, so it can't tell what language you used. Just tell it how to start your program:

```
python check.py 1 --server "node workspace/main.js"
```

Your program has to accept `--port` and `--dir`, and later on the other options too, under the same names. The explanations work for any language, but all the code here is Python.
