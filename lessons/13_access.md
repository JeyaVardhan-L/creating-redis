# 13. Who are you?

Ask clients for a password before you do what they say.

Your server will do anything, for anyone who can reach it. One day a stranger finds Nightowl's port and sends `FLUSHALL`. That's one word, and all your data is gone.

In this chapter you'll add users and passwords. There isn't much code to write, because you already did the hard part: every command goes through one place.

## One door, before everything else

You could check for a login inside every command. But with sixty commands, you'd forget one eventually, and a stranger only needs one. So put the check at the entrance, in the list you made in chapter 9.

[Figure: The way in](https://jeyavardhan-l.github.io/creating-redis/access.html#doors) Choose who's asking and what they send. You'll see which door stops them and what error they get.

Every connection has a user, or no user yet. New connections start out as the user `default`, and as long as that user doesn't need a password, everyone's in. That's how Redis behaves when you first install it.

## Never keep the password

If someone gets hold of your server's memory or its settings, they shouldn't find any passwords in there. So store a *hash*, which is a number you can calculate from a password but can't turn back into one. When somebody logs in, hash whatever they sent and compare the two.

Redis uses SHA-256 for this, which is fast. For passwords that's a bad thing, since anyone who steals the hash can try billions of guesses a second. A website should use a function that's slow on purpose, such as Argon2 or scrypt. Redis can't really do that, because it checks passwords on its only thread, and a slow function would hold up everybody. So its manual tells you to use long, random passwords.

## Step 1: users and rules

You describe a user with rules, little words that each change one thing:

| Rule | Effect |
|---|---|
| `on`, `off` | May this user log in? |
| `>secret` | Add a password |
| `<secret` | Remove a password |
| `nopass` | Any password works |
| `resetpass` | Forget all passwords |

A user can have more than one password. It's useful when you want to change one, because you can hand out the new password before you take the old one away.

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

> **Trap.** Adding a password also has to switch `nopass` off. If it doesn't, the new password protects nothing, and whoever set it goes home thinking the server is safe.

The comparison uses `hmac.compare_digest` because it always takes the same amount of time. An ordinary `==` stops at the first difference, and by timing it carefully, an attacker could learn how close a guess was.

```python try
from access import User

maya = User()
maya.apply(b">one")
assert not maya.accepts(b"one")     # still switched off
maya.apply(b"on")
assert maya.accepts(b"one") and not maya.accepts(b"two")
```

## Step 2: log in

"No such user" and "wrong password" get the same answer. If they didn't, a stranger could use the difference to find out which names exist.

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

`insert(0, ...)` puts this check ahead of the others. Someone who hasn't logged in shouldn't even be able to find out whether this server is a replica.

## Step 3: manage users

`ACL SETUSER` can get several rules at once, and one of them might be wrong. So apply them to a copy, and only keep the copy if every rule worked. It's the same habit as in chapter 4, where you checked everything before you changed anything.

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

If the user `default` doesn't need a password, a new connection is logged in as `default` right away:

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

If you see thirteen lines that say `pass`, you're done. You've built a server that speaks the language of Redis and survives a crash, and you know why every part of it is there. Go and show it to somebody.

> **Trap.** Passwords are sent as plain text, so anyone who can listen in on the network can read them. Your server only listens on `127.0.0.1`, where nothing but the programs on your own computer can reach it. Keep it that way.

## Say it out loud

**In:** Why does Redis check passwords with a fast hash, when everyone says to use a slow one?

**Out:** Because the check runs on the same thread that serves everybody. If it took 100 milliseconds, all clients would be stuck for that long at every login, and a stranger could block the server just by trying to log in over and over. The price is that a stolen hash can be attacked quickly, so the password has to be long and random.

## Test yourself

<details><summary>You set a password. Do clients that are already connected have to log in?</summary>

No, they keep the user they had. To get rid of them, you'd have to close their connections.
</details>

<details><summary>Someone steals the hashes. Can they log in with them?</summary>

Not directly. The server hashes whatever it's sent, so a hash of a hash won't match. What they can do is guess passwords on their own computer until one of them gives the same hash.
</details>

<details><summary>A replica follows a master that has a password. What happens?</summary>

Its `PING` gets the answer `NOAUTH`, and it reports that it lost the master. Real Redis has an option for this, `masterauth`. With the list of greetings from chapter 12, it's only one more line, so give it a try.
</details>
