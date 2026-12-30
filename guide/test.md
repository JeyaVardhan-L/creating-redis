# Test yourself

Thirteen questions, one for each chapter. Then draw it from memory.

Answer without scrolling back. A wrong answer tells you which chapter to read again.

[Quiz](https://jeyavardhan-l.github.io/creating-redis/test.html)

## Say these out loud

Cover the answers, say yours in a few sentences, then compare.

**In:** Why is Redis fast, although it uses only one thread?

**Out:** The data is in memory, and most commands touch very little of it, so each one takes a tiny amount of time. One thread means no locks and no waiting for other threads. The event loop handles whichever connection has something to say, so a slow client does not hold up the others. A slow command does.

**In:** What happens between a client sending SET and getting OK?

**Out:** The bytes land in the connection's buffer. The parser takes out one whole command. The checks at the door look at login, state and arguments. The command changes the store, which marks watching clients and notes waiting ones. The change goes to the log and to the replicas. Then OK is written to the connection.

**In:** You find a key in memory that expired an hour ago. Is that a bug?

**Out:** No. Nobody can see it, because every access checks the deadline first. The background cleaner looks at random samples and will get to it.

**In:** How would you make a server like this lose nothing at all?

**Out:** Sync the log after every write, keep a replica in another place, and let the client wait until the replica has confirmed. Each of these makes writes slower. That is why Redis lets the user choose.

## The last check

Close this page. Take an empty sheet and draw the server: clients, buffer, parser, checks, store, log, snapshot, replica. For each box, finish the sentence "Without this, ...". If you can do that for all of them, you can explain how Redis works, and not only how to use it.
