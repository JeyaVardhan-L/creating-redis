# 13. Who are you?

Ask clients for a password before doing what they say.

Your server does whatever it is told, by anybody who can reach it. One day someone finds Nightowl's port and sends `FLUSHALL`. It is a single word, and everything is gone.

This chapter adds users and passwords. The code is short, because the hard part is already done: every command passes through one place.

## One door, before everything else

You could check the password inside each command. With sixty commands, one of them would be forgotten, and one is enough. So the check stands at the entrance, in the list from chapter 9.

[Figure: The way in](https://jeyavardhan-l.github.io/creating-redis/access.html#doors) Choose who is asking and what they send. Watch which door stops them, and read the error they get.

Each connection has a user, or none yet. New connections become the user `default`. As long as that user needs no password, everybody is in, and that is how Redis starts.

## Never keep the password

If someone copies your server's memory or its settings, they should not find any passwords there. So store a *hash*, a number that is calculated from the password and cannot be turned back. When somebody logs in, calculate the hash of what they sent and compare.

Redis uses SHA-256 for this. It is fast, and for passwords that is a weakness: whoever gets the hash can try billions of guesses a second. A website should use a slow function made for the job, such as Argon2 or scrypt. Redis checks passwords on its only thread, where a slow function would stop everybody, and so its manual recommends long random passwords.

## Step 1: users and rules

A user is described by rules, small words that each change one thing:

| Rule | Effect |
|---|---|
| `on`, `off` | May this user log in? |
| `>secret` | Add a password |
| `<secret` | Remove a password |
| `nopass` | Any password works |
| `resetpass` | Forget all passwords |

A user can have several passwords. That lets you hand out a new one before you take away the old one.

```python new access.py
"""Users, passwords, and the check at the door."""
import copy
import hashlib
import hmac

from commands import CHECKS, MANY, command
from resp import OK, ReplyError


def digest(password):
    return hashlib.sha256(password).hexdigest()


class User:
    def __init__(self):
        self.enabled = False
        self.nopass = False
        self.passwords = []         # hashes, never the passwords

    def apply(self, rule):
        if rule in (b"on", b"off"):
            self.enabled = rule == b"on"
        elif rule in (b"nopass", b"resetpass"):
            self.nopass, self.passwords = rule == b"nopass", []
        elif rule[:1] == b">":
            self.nopass = False
            if digest(rule[1:]) not in self.passwords:
                self.passwords.append(digest(rule[1:]))
        elif rule[:1] == b"<" and digest(rule[1:]) in self.passwords:
            self.passwords.remove(digest(rule[1:]))
        else:
            shown = rule.decode("utf-8", "replace")
            raise ReplyError("ERR Error in ACL SETUSER modifier "
                             f"'{shown}': Syntax error")

    def accepts(self, password):
        given = digest(password)
        matches = [hmac.compare_digest(given, known)
                   for known in self.passwords]
        return self.enabled and (self.nopass or any(matches))
```

> **Trap.** Adding a password must also switch `nopass` off. Otherwise the new password protects nothing, and whoever set it believes that it does.

`hmac.compare_digest` always takes the same time. An ordinary comparison stops at the first difference, and how long it took could tell an attacker how close a guess was.

```python try
from access import User

maya = User()
maya.apply(b">one")
assert not maya.accepts(b"one")     # still switched off
maya.apply(b"on")
assert maya.accepts(b"one") and not maya.accepts(b"two")
```

## Step 2: log in

"No such user" and "wrong password" get the same answer. Otherwise a stranger could find out which names exist.

```python add access.py
def first_users(password):
    """The user that every new connection starts as."""
    default = User()
    for rule in (b"on", b"nopass"):
        default.apply(rule)
    if password:
        default.apply(b">" + password.encode())
    return {b"default": default}


@command("AUTH", 1, 2)
def auth(server, session, *words):
    name = words[0] if len(words) == 2 else b"default"
    user = server.users.get(name)
    if user is None or not user.accepts(words[-1]):
        raise ReplyError("WRONGPASS invalid username-password pair "
                         "or user is disabled.")
    session.user = name
    return OK


def must_log_in(server, session, name, command):
    if session.user is None and name not in ("AUTH", "QUIT"):
        return "NOAUTH Authentication required."


CHECKS.insert(0, must_log_in)       # before all the other doors
```

`insert(0, ...)` puts this check in front of the others. A stranger should not even learn whether this server is a replica.

## Step 3: manage users

`ACL SETUSER` gets several rules at once, and one of them may be wrong. Apply them to a copy, and store the copy only if all of them worked. It is the rule from chapter 4 again: check first, then change.

```python add access.py
@command("ACL", 1, MANY)
def acl(server, session, action, *words):
    action = action.upper()
    if action == b"WHOAMI" and not words:
        return session.user
    if action == b"SETUSER" and words:
        name, *rules = words
        user = copy.deepcopy(server.users.get(name) or User())
        for rule in rules:
            user.apply(rule)
        server.users[name] = user
        return OK
    if action == b"GETUSER" and len(words) == 1:
        user = server.users.get(words[0])
        if user is None:
            return None
        flags = ["on" if user.enabled else "off"]
        if user.nopass:
            flags.append("nopass")
        return ["flags", flags, "passwords", user.passwords]
    raise ReplyError("ERR unknown ACL command or wrong number of arguments")
```

## Step 4: connect it

```python extend server.py Session.__init__
        self.user = None            # nobody, until they log in
```

```python extend server.py Server.__init__
        self.users = access.first_users(options.requirepass)
```

A new connection is let in as `default` if that user needs no password:

```python extend server.py Connection.__init__
        if server.users[b"default"].accepts(b""):
            self.session.user = b"default"
```

```python imports server.py
import access
```

```python extend main.py add_options
    parser.add_argument("--requirepass")
```

## See it work

```
python workspace/main.py --requirepass tulip
```

```
python talk.py
6379> GET stock
(error) NOAUTH Authentication required.
6379> AUTH rose
(error) WRONGPASS invalid username-password pair or user is disabled.
6379> AUTH tulip
OK
6379> GET stock
(nothing)
```

```
python check.py 13
```

If all thirteen lines say `pass`, you have built a server that speaks the language of Redis and survives a crash. You know every line of it, and why it is there.

> **Trap.** Passwords travel as plain text. Anyone on the network path can read them. Your server listens on `127.0.0.1`, where only programs on the same computer can reach it. Keep it that way.

## Say it out loud

**In:** Why does Redis check passwords with a fast hash, when everyone says to use a slow one?

**Out:** Because the check happens on the thread that serves everybody. A function that takes 100 milliseconds would stop all clients for that time at each login, and a stranger could use that to block the server. The price is that a stolen hash can be attacked quickly, so the password has to be long and random.

## Test yourself

<details><summary>You set a password. Do clients that are already connected have to log in?</summary>

No. They keep the user they had. To force them out you would have to close their connections.
</details>

<details><summary>Someone steals the hashes. Can they log in with them?</summary>

Not directly. The server hashes whatever is sent, so sending a hash does not match. They can guess passwords on their own computer until one gives the same hash.
</details>

<details><summary>A replica follows a master that has a password. What happens?</summary>

Its `PING` is answered with `NOAUTH`, and it reports that it lost the master. Real Redis has the option `masterauth` for this. With the greeting list from chapter 12, it is one more line. Try it.
</details>
