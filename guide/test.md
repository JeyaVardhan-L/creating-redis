# Test yourself

Thirteen questions, one from each chapter. After that, draw the whole thing from memory.

Try to answer without scrolling back. If you get one wrong, that's the chapter to read again.

[Quiz](https://jeyavardhan-l.github.io/creating-redis/test.html)

## Say these out loud

Cover up the answers, say yours in a few sentences, and then compare.

**In:** Why is Redis fast, although it uses only one thread?

**Out:** The data is in memory, and most commands only touch a tiny bit of it, so each one is over almost at once. Having one thread also means there are no locks to wait for. The event loop deals with whichever connection has something to say, so a slow client doesn't hold up the others. A slow command does, though.

**In:** What happens between a client sending SET and getting OK?

**Out:** The bytes land in the connection's buffer, and the parser takes one whole command out. Then come the checks for login, state and arguments. The command changes the store, which marks any clients watching that key and makes a note if someone's waiting for it. The change goes to the log and to the replicas, and then the client gets its OK.

**In:** You find a key in memory that expired an hour ago. Is that a bug?

**Out:** No. Nobody can see it, because the deadline is checked every time a key is used. The background cleaner only looks at random samples, and it'll get to this one eventually.

**In:** How would you make a server like this lose nothing at all?

**Out:** I'd sync the log after every write, keep a replica somewhere else, and have the client wait until the replica has confirmed. All of that makes writes slower, which is why Redis leaves the choice to you.

## The last check

Close this page and take an empty sheet of paper. Draw the server: clients, buffer, parser, checks, store, log, snapshot, replica. For each box, finish the sentence "Without this, ...". If you can do that for all of them, you can explain how Redis works to anybody.
