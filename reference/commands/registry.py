"""The command table and the argument helpers every command shares."""
import math
import re
from dataclasses import dataclass
from typing import Callable

from ..protocol import ReplyError

COMMANDS = {}
SYNTAX = "ERR syntax error"
NOT_INTEGER = "ERR value is not an integer or out of range"
# At most 19 digits: Python refuses to convert extremely long ones.
_INTEGER = re.compile(rb"0|-?[1-9][0-9]{0,18}")
INT64_MIN, INT64_MAX = -(1 << 63), (1 << 63) - 1


@dataclass
class Command:
    run: Callable
    arity: int        # counts the name itself; negative means "at least"
    write: bool
    no_multi: bool

    def accepts(self, count):
        return count == self.arity if self.arity > 0 else count >= -self.arity


def command(name, arity, write=False, no_multi=False):
    """Register `fn(server, session, args)`. args excludes the command name."""
    def register(fn):
        def run(server, session, words):
            return fn(server, session, words[1:])
        COMMANDS[name] = Command(run, arity, write, no_multi)
        return fn
    return register


def integer(raw, error=NOT_INTEGER) -> int:
    # int() would also take " 1", "+1", "-0" and "1_000". Redis does not.
    if not _INTEGER.fullmatch(raw) or not INT64_MIN <= int(raw) <= INT64_MAX:
        raise ReplyError(error)
    return int(raw)


def number(raw, error="ERR value is not a valid float") -> float:
    try:
        if b"_" in raw or raw != raw.strip():
            raise ValueError
        value = float(raw)
    except ValueError:
        raise ReplyError(error) from None
    if math.isnan(value):
        raise ReplyError(error)
    return value


def show_number(value) -> str:
    if math.isinf(value):
        return "inf" if value > 0 else "-inf"
    if value == int(value) and abs(value) < 1e17:
        return str(int(value))
    return repr(value)


def timeout_seconds(raw) -> float | None:
    """Zero means wait forever, which we write as None."""
    value = number(raw, "ERR timeout is not a float or out of range")
    if value < 0:
        raise ReplyError("ERR timeout is negative")
    if value > 1e9:
        raise ReplyError("ERR timeout is out of range")
    return value or None


def span(start, stop, size):
    """Turn Redis's inclusive, possibly negative range into a half-open one."""
    if start < 0:
        start = max(start + size, 0)
    if stop < 0:
        stop += size
    stop = min(stop, size - 1)
    return (start, stop + 1) if start <= stop else (0, 0)
