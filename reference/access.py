"""Users and passwords. Only SHA-256 digests are kept."""
import hashlib
import hmac

from .protocol import ReplyError


def digest(password: bytes) -> str:
    return hashlib.sha256(password).hexdigest()


class User:
    def __init__(self, name):
        self.name = name
        self.enabled = False
        self.nopass = False
        self.passwords = []

    def apply(self, rule: bytes):
        text = rule.decode("utf-8", "replace")
        if text in ("on", "off"):
            self.enabled = text == "on"
        elif text == "nopass":
            self.nopass, self.passwords = True, []
        elif text == "resetpass":
            self.nopass, self.passwords = False, []
        elif text.startswith(">"):
            self.nopass = False
            if digest(rule[1:]) not in self.passwords:
                self.passwords.append(digest(rule[1:]))
        elif text.startswith("<"):
            if digest(rule[1:]) not in self.passwords:
                raise ReplyError("ERR Error in ACL SETUSER modifier: no such password")
            self.passwords.remove(digest(rule[1:]))
        elif text not in ("~*", "&*", "+@all", "allkeys", "allchannels", "allcommands"):
            # Per-command and per-key limits are not implemented. Saying so is
            # safer than accepting a rule and then ignoring it.
            shown = "<hidden>" if text.startswith("#") else text
            raise ReplyError(f"ERR Error in ACL SETUSER modifier '{shown}': Syntax error")

    def accepts(self, password: bytes) -> bool:
        if not self.enabled:
            return False
        given = digest(password)
        return self.nopass or any([hmac.compare_digest(given, p) for p in self.passwords])

    def describe(self):
        flags = ["on" if self.enabled else "off"] + (["nopass"] if self.nopass else [])
        return ["flags", flags, "passwords", list(self.passwords), "commands", "+@all",
                "keys", "~*", "channels", "&*", "selectors", []]


class Users:
    def __init__(self, requirepass=None):
        default = User("default")
        default.enabled = default.nopass = True
        if requirepass:
            default.apply(b">" + requirepass.encode())
        self.by_name = {"default": default}

    def initial_user(self):
        """New connections are the default user, unless that needs a password."""
        default = self.by_name["default"]
        return "default" if default.enabled and default.nopass else None

    def set(self, name, rules):
        """Apply all the rules or none of them."""
        current = self.by_name.get(name)
        updated = User(name)
        if current:
            updated.enabled, updated.nopass = current.enabled, current.nopass
            updated.passwords = list(current.passwords)
        for rule in rules:
            updated.apply(rule)
        self.by_name[name] = updated

    def login(self, name, password) -> bool:
        user = self.by_name.get(name)
        return user is not None and user.accepts(password)
