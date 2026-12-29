# 13. Access

Ask clients who they are before doing what they say.

## The idea

Each connection has a user, or none yet. New connections become the user `default`. While that user needs no password, everyone gets in, and that is how Redis starts. Give it a password, and new connections have to log in first.

Put the check in one place, before any command runs. A check inside each command will be forgotten in one of them.

## Build it

| Command | Reply |
|---|---|
| `AUTH password` | `OK`, as the user `default` |
| `AUTH name password` | `OK`, or an error starting `WRONGPASS` |
| `ACL WHOAMI` | The current user's name |
| `ACL SETUSER name rule...` | `OK` |
| `ACL GETUSER name` | Names and values in turn, starting with `flags` and `passwords` |

A client that has not logged in may only use `AUTH` and `QUIT`. Anything else gets an error starting `NOAUTH`.

| Rule | Effect |
|---|---|
| `on`, `off` | Allow or refuse logging in |
| `>secret` | Add a password, and drop `nopass` |
| `<secret` | Remove a password |
| `nopass` | Any password works; forgets the stored ones |
| `resetpass` | Forget all passwords, and drop `nopass` |

A user may have several passwords, so you can hand out a new one before retiring the old. A new user starts `off` with no password. `--requirepass secret` sets the default user's password at startup.

Connections that are already logged in stay logged in when a password changes. Apply all the rules of one `SETUSER`, or none of them.

## Storing passwords

Keep a hash, never the password. Redis uses plain SHA-256 and shows the digest in `ACL GETUSER`.

That is weaker than it sounds. SHA-256 is fast, so someone who gets the digest can try billions of guesses a second. A website should use a slow function made for the job, such as Argon2 or scrypt. Redis checks passwords on its only thread, where a slow function would hold up everyone, and its manual advises long random passwords instead.

Compare digests with a function that always takes the same time, such as `hmac.compare_digest`. An ordinary comparison stops at the first difference, and that timing can leak information.

## Where people trip

- Answering "no such user" and "wrong password" differently. Strangers can then find out which names exist.
- Passwords travel as plain text. Without TLS, anyone on the path can read them. Listen on `127.0.0.1` unless you have a reason not to.
- Accepting rules you do not enforce. The finished server refuses rules such as `-@all`, because pretending would be worse.

## Check

```
python check.py 13
```

## Go further

Add rules for commands (`+get`, `-flushall`) and keys (`~cache:*`). For keys you must know which arguments of each command are keys. Where would you keep that information?

Reference: [access.py](../reference/access.py), and `_refuse` in [server.py](../reference/server.py). Manual: [ACL](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/).
