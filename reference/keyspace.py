"""The dictionary at the centre of the server, plus key expiry."""
import random
import time
from bisect import bisect_left, insort
from collections import deque

from .protocol import ReplyError

WRONGTYPE = "WRONGTYPE Operation against a key holding the wrong kind of value"


def now_ms() -> int:
    return time.time_ns() // 1_000_000


class SortedSet:
    """Two views of the same data: a dict for scores, a sorted list for order.

    Redis uses a skip list for the ordered half. A sorted list costs O(n) per
    insert, but the memory move is fast enough for learning-sized data.
    """

    def __init__(self):
        self.scores = {}
        self.order = []

    def __len__(self):
        return len(self.scores)

    def add(self, member, score) -> bool:
        known = member in self.scores
        if known:
            self.remove(member)
        self.scores[member] = score
        insort(self.order, (score, member))
        return not known

    def remove(self, member) -> bool:
        if member not in self.scores:
            return False
        entry = (self.scores.pop(member), member)
        del self.order[bisect_left(self.order, entry)]
        return True

    def rank(self, member):
        if member not in self.scores:
            return None
        return bisect_left(self.order, (self.scores[member], member))


class Stream:
    """An append-only log. IDs are (milliseconds, sequence) pairs, always rising."""

    def __init__(self):
        self.ids = []
        self.fields = []
        self.last_id = (0, 0)

    def __len__(self):
        return len(self.ids)

    def append(self, entry_id, fields):
        self.ids.append(entry_id)
        self.fields.append(fields)
        self.last_id = entry_id


TYPE_NAMES = {bytes: "string", deque: "list", SortedSet: "zset", Stream: "stream"}


class Keyspace:
    """Stores values and deadlines, and reports changes to its owner.

    on_change(key) runs after a command changes a key.
    on_expire(key) runs after an old key is dropped.
    """

    def __init__(self, on_change, on_expire):
        self.data = {}
        self.deadlines = {}
        self.on_change = on_change
        self.on_expire = on_expire
        # While replaying a log or following a master, the writer decides when a
        # key dies (it sends DEL), so our own clock must not remove anything.
        self.follow_writer = False
        # A replica hides expired keys from its readers but does not delete them.
        self.is_replica = False

    def _expired(self, key) -> bool:
        deadline = self.deadlines.get(key)
        return deadline is not None and deadline <= now_ms()

    def get(self, key, kind=None):
        """The live value, or None. Raises WRONGTYPE if it is not a `kind`."""
        value = self.data.get(key)
        if value is None:
            return None
        if not self.follow_writer and self._expired(key):
            if not self.is_replica:
                self._drop(key)
                self.on_expire(key)
            return None
        if kind is not None and not isinstance(value, kind):
            raise ReplyError(WRONGTYPE)
        return value

    def put(self, key, value, keep_deadline=False):
        self.data[key] = value
        if not keep_deadline:
            self.deadlines.pop(key, None)
        self.on_change(key)

    def get_or_create(self, key, kind):
        """For containers. The caller fills it, then calls changed()."""
        value = self.get(key, kind)
        if value is None:
            value = self.data[key] = kind()
            self.deadlines.pop(key, None)
        return value

    def changed(self, key):
        """Call after editing a container. Empty lists and sets stop existing."""
        value = self.data.get(key)
        if isinstance(value, (deque, SortedSet)) and not len(value):
            self._drop(key)
        self.on_change(key)

    def delete(self, key) -> bool:
        if self.get(key) is None:
            return False
        self._drop(key)
        self.on_change(key)
        return True

    def _drop(self, key):
        del self.data[key]
        self.deadlines.pop(key, None)

    def set_deadline(self, key, deadline):
        if deadline is None:
            self.deadlines.pop(key, None)
        else:
            self.deadlines[key] = deadline
        self.on_change(key)

    def live_keys(self):
        return [k for k in list(self.data) if self.get(k) is not None]

    def clear(self):
        keys = list(self.data)
        self.data.clear()
        self.deadlines.clear()
        for key in keys:
            self.on_change(key)

    def sweep(self, sample=20):
        """Drop some expired keys nobody has asked for, a small batch at a time."""
        while self.deadlines:
            keys = random.sample(list(self.deadlines), min(sample, len(self.deadlines)))
            dead = [k for k in keys if self._expired(k)]
            for key in dead:
                self.get(key)
            if len(dead) * 4 < len(keys):
                return
