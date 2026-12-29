# 11. Snapshots

Save the whole dataset in one compact file and load it again.

## The idea

A snapshot stores the data itself, not its history. It is smaller than a log and faster to load, but you lose what changed after it was taken. Redis's format is called RDB, and replication uses it too.

## Layout

```
REDIS0011                  the word REDIS and a four-digit version
FA name value              a note about the file; may repeat
FE number                  the database that follows
FB size size               how many keys, and how many have deadlines
  FC <8 bytes>             a deadline in ms, little-endian, for the next key
  FD <4 bytes>             a deadline in seconds, little-endian
  type key value           repeat for each key
FF                         the end
<8 bytes>                  checksum, little-endian; all zeros means none
```

Type 0 is a string. The finished server also uses 1 for a list (a count, then strings) and 5 for a sorted set (a count, then a string and an 8-byte float for each member).

## Lengths

The top two bits of the first byte tell you how a length is stored:

| First byte | Length |
|---|---|
| `00xxxxxx` | The other 6 bits |
| `01xxxxxx` | Those 6 bits and the next byte |
| `10000000` | The next 4 bytes, big-endian |
| `10000001` | The next 8 bytes, big-endian |
| `11xxxxxx` | Not a length: the string is stored in a special way |

The special ways are 0, 1 and 2 for a little-endian signed integer of 1, 2 or 4 bytes, and 3 for LZF compression. Lengths are big-endian and nearly everything else is little-endian, so watch for that.

## LZF

After the marker come two lengths, packed and unpacked, and then the packed bytes. Read one control byte at a time:

- Below 32: copy the next `control + 1` bytes.
- Otherwise: copy from what you have already written. The top 3 bits are the length; if they are 7, add the next byte to them. Then add 2. The low 5 bits and one more byte say how far back to go, minus one.

Copy one byte at a time, because the copy may read bytes it has only just written. That is how a few bytes unpack to a long run of the same letter.

## Build it

- `--dbfilename` names the file inside `--dir`. Load it at startup. A missing file means an empty server.
- `CONFIG GET dir` and `CONFIG GET dbfilename`.
- `SAVE` writes the file and returns `OK`.
- Stop with a clear message if you meet a type you do not know. Its size is unknown too, so you cannot skip it.

Save to a temporary file, sync it, then rename it over the old one. A crash halfway then leaves the old file whole.

Streams have a complicated layout of their own. The finished server avoids it by storing them as `XADD` commands in an `FA` note, which other readers skip. The file remains valid, but another program will not see the streams.

## Check

```
python check.py 11
```

The tests build files by hand, byte by byte. [test_11_snapshots.py](../tests/test_11_snapshots.py) is worth reading when a length goes wrong.

## Go further

`SAVE` stops everything while it writes. Redis has `BGSAVE`, which forks: the child process has a frozen copy of memory and writes it while the parent carries on. The two share memory until one of them changes it. Try it on Linux or macOS with `os.fork`.

Reference: [rdb.py](../reference/rdb.py). Manual: [Persistence](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/).
