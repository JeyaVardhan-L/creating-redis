# Glossary

Short meanings for the words this course uses.

| Word | Meaning |
|---|---|
| ACK | A replica's message saying how much of the write stream it has handled |
| AOF | Append-only file. Redis's log of every change |
| Atomic | Happening as one step. Others see all of it or none of it |
| Big-endian, little-endian | Whether a number's largest or smallest byte is stored first |
| Bitmap | A string used as a row of bits |
| Blocking command | A command whose reply may come later, such as `BLPOP` |
| Buffer | Memory where bytes wait until enough of them have arrived |
| Channel | A name that messages are published to |
| Checksum | A number computed from data, used to notice damage |
| Deadline | The moment a key expires, as a clock time |
| Dispatch | Finding and running the right function for a command |
| Event loop | One thread that waits for many sockets and handles whichever is ready |
| Framing | The rule that shows where one message ends and the next begins |
| fsync | Asking the system to put written data on the disk now |
| Geohash | A place on the map folded into one number |
| Handshake | The fixed opening of a conversation between two programs |
| Hash (of a password) | A number made from it that cannot be turned back |
| Keyspace | All keys and values together |
| Manifest | A small file that lists which other files belong together |
| Master, replica | The server that takes writes, and one that copies it |
| Null | "Nothing there". Different from an empty value |
| Offset | A position in the write stream, counted in bytes |
| Optimistic locking | Going ahead without a lock, and checking at the end that nobody interfered |
| Pipelining | Sending many commands without waiting for each reply |
| RDB | Redis's snapshot file format |
| Replay | Running logged commands again to rebuild the data |
| RESP | The protocol Redis clients and servers speak |
| Skip list | A linked list with extra lanes for fast searching |
| Snapshot | All the data as it was at one moment |
| Torn write | A write cut short by a crash |
| TTL | Time to live: how long a key has left |
