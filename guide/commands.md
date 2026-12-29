# Commands

All 64 commands the finished server knows, with the lesson that covers each one.

Square brackets mark optional parts, and `...` means that the part before it can repeat. Commands with no lesson task of their own are listed under the closest one.

## Connection

| Command | Reply | Lesson |
|---|---|---|
| `PING [text]` | `PONG`, or the text | [1](../lessons/01_protocol.md) |
| `ECHO text` | The text | [1](../lessons/01_protocol.md) |
| `QUIT` | `OK`, then closes the connection | [1](../lessons/01_protocol.md) |
| `AUTH [user] password` | Logs in | [13](../lessons/13_access.md) |
| `INFO [section]` | Facts about the server | [12](../lessons/12_replication.md) |
| `CONFIG GET pattern` | Settings, as names and values | [10](../lessons/10_append_log.md) |
| `COMMAND` | An empty list, enough for `redis-cli` to start | [1](../lessons/01_protocol.md) |

## Keys

| Command | Reply | Lesson |
|---|---|---|
| `DEL key...` | Number of keys removed | [2](../lessons/02_strings.md) |
| `EXISTS key...` | Number of keys that exist | [2](../lessons/02_strings.md) |
| `TYPE key` | `string`, `list`, `zset`, `stream` or `none` | [2](../lessons/02_strings.md) |
| `KEYS pattern` | Keys that match | [2](../lessons/02_strings.md) |
| `DBSIZE` | Number of keys | [2](../lessons/02_strings.md) |
| `FLUSHALL` | Removes everything | [2](../lessons/02_strings.md) |
| `EXPIRE key seconds` | 1 if the deadline was set | [2](../lessons/02_strings.md) |
| `PEXPIRE key ms` | The same in milliseconds | [2](../lessons/02_strings.md) |
| `PEXPIREAT key time` | The same with a clock time in ms | [10](../lessons/10_append_log.md) |
| `PERSIST key` | Removes the deadline | [2](../lessons/02_strings.md) |
| `TTL key` | Seconds left, -1 or -2 | [2](../lessons/02_strings.md) |
| `PTTL key` | Milliseconds left, -1 or -2 | [2](../lessons/02_strings.md) |

## Strings and bits

| Command | Reply | Lesson |
|---|---|---|
| `SET key value [NX or XX] [GET] [EX, PX, EXAT, PXAT n] [KEEPTTL]` | `OK`, or null if not set | [2](../lessons/02_strings.md) |
| `GET key` | The value or null | [2](../lessons/02_strings.md) |
| `INCR key` | The new number | [2](../lessons/02_strings.md) |
| `DECR key` | The new number | [2](../lessons/02_strings.md) |
| `INCRBY key n` | The new number | [2](../lessons/02_strings.md) |
| `SETBIT key n bit` | The old bit | [6](../lessons/06_bits.md) |
| `GETBIT key n` | The bit | [6](../lessons/06_bits.md) |
| `BITCOUNT key [start stop [BYTE or BIT]]` | Number of set bits | [6](../lessons/06_bits.md) |
| `BITOP op target key...` | Length of the result | [6](../lessons/06_bits.md) |

## Lists

| Command | Reply | Lesson |
|---|---|---|
| `RPUSH key item...` | New length | [3](../lessons/03_lists.md) |
| `LPUSH key item...` | New length | [3](../lessons/03_lists.md) |
| `LLEN key` | Length | [3](../lessons/03_lists.md) |
| `LRANGE key start stop` | Items | [3](../lessons/03_lists.md) |
| `LPOP key [n]` | First item or items | [3](../lessons/03_lists.md) |
| `RPOP key [n]` | Last item or items | [3](../lessons/03_lists.md) |
| `BLPOP key... seconds` | Key and item, waiting if needed | [3](../lessons/03_lists.md) |
| `BRPOP key... seconds` | The same from the end | [3](../lessons/03_lists.md) |

## Sorted sets and places

| Command | Reply | Lesson |
|---|---|---|
| `ZADD key [NX or XX] [CH] score member...` | Number added | [4](../lessons/04_sorted_sets.md) |
| `ZCARD key` | Size | [4](../lessons/04_sorted_sets.md) |
| `ZSCORE key member` | Score or null | [4](../lessons/04_sorted_sets.md) |
| `ZRANK key member` | Position or null | [4](../lessons/04_sorted_sets.md) |
| `ZRANGE key start stop [REV] [WITHSCORES]` | Members in order | [4](../lessons/04_sorted_sets.md) |
| `ZREM key member...` | Number removed | [4](../lessons/04_sorted_sets.md) |
| `GEOADD key lon lat member...` | Number added | [5](../lessons/05_geo.md) |
| `GEOPOS key member...` | Positions | [5](../lessons/05_geo.md) |
| `GEODIST key a b [unit]` | Distance or null | [5](../lessons/05_geo.md) |
| `GEOSEARCH key from BYRADIUS r unit [ASC or DESC] [COUNT n] [WITHDIST]` | Members inside the circle | [5](../lessons/05_geo.md) |

## Streams

| Command | Reply | Lesson |
|---|---|---|
| `XADD key id field value...` | The ID | [7](../lessons/07_streams.md) |
| `XLEN key` | Number of entries | [7](../lessons/07_streams.md) |
| `XRANGE key from to [COUNT n]` | Entries | [7](../lessons/07_streams.md) |
| `XREAD [COUNT n] [BLOCK ms] STREAMS key... id...` | New entries for each stream | [7](../lessons/07_streams.md) |

## Transactions

| Command | Reply | Lesson |
|---|---|---|
| `MULTI` | Starts queueing | [8](../lessons/08_transactions.md) |
| `EXEC` | Runs the queue | [8](../lessons/08_transactions.md) |
| `DISCARD` | Drops the queue | [8](../lessons/08_transactions.md) |
| `WATCH key...` | Makes `EXEC` fail if a key changes | [8](../lessons/08_transactions.md) |
| `UNWATCH` | Forgets watched keys | [8](../lessons/08_transactions.md) |

## Pub/sub

| Command | Reply | Lesson |
|---|---|---|
| `SUBSCRIBE channel...` | One reply for each channel | [9](../lessons/09_pubsub.md) |
| `UNSUBSCRIBE [channel...]` | One reply for each channel | [9](../lessons/09_pubsub.md) |
| `PUBLISH channel text` | Number of receivers | [9](../lessons/09_pubsub.md) |

## Saving, copying and access

| Command | Reply | Lesson |
|---|---|---|
| `SAVE` | Writes a snapshot | [11](../lessons/11_snapshots.md) |
| `BGREWRITEAOF` | Starts a fresh, shorter log | [10](../lessons/10_append_log.md) |
| `REPLCONF option value` | Used between master and replica | [12](../lessons/12_replication.md) |
| `PSYNC id offset` | Asks for a copy of the data | [12](../lessons/12_replication.md) |
| `WAIT n ms` | Replicas that have your last write | [12](../lessons/12_replication.md) |
| `ACL WHOAMI, USERS, GETUSER, SETUSER` | Users and passwords | [13](../lessons/13_access.md) |
