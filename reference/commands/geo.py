"""Positions are stored in a sorted set. The score is a 52-bit geohash."""
import math

from ..keyspace import SortedSet
from ..protocol import NULL_ARRAY, ReplyError
from .registry import SYNTAX, command, integer, number
from .sortedsets import add_members

LON_LIMIT, LAT_LIMIT = 180.0, 85.05112878   # where the square Mercator map ends
STEPS = 26                                  # bits per axis; 52 fit in a double
EARTH_RADIUS = 6372797.560856               # metres; the value Redis uses
UNITS = {b"M": 1.0, b"KM": 1000.0, b"FT": 0.3048, b"MI": 1609.34}


def spread(x):
    """Put a zero between every two bits: 0b101 becomes 0b10001."""
    for shift, mask in ((16, 0x0000FFFF0000FFFF), (8, 0x00FF00FF00FF00FF),
                        (4, 0x0F0F0F0F0F0F0F0F), (2, 0x3333333333333333),
                        (1, 0x5555555555555555)):
        x = (x | x << shift) & mask
    return x


def squash(x):
    """The reverse of spread()."""
    x &= 0x5555555555555555
    for shift, mask in ((1, 0x3333333333333333), (2, 0x0F0F0F0F0F0F0F0F),
                        (4, 0x00FF00FF00FF00FF), (8, 0x0000FFFF0000FFFF),
                        (16, 0x00000000FFFFFFFF)):
        x = (x | x >> shift) & mask
    return x


def to_cell(value, limit):
    return min(int((value + limit) / (2 * limit) * (1 << STEPS)), (1 << STEPS) - 1)


def from_cell(cell, limit):
    return (cell + 0.5) / (1 << STEPS) * (2 * limit) - limit   # the cell's middle


def geohash(lon, lat):
    return spread(to_cell(lat, LAT_LIMIT)) | spread(to_cell(lon, LON_LIMIT)) << 1


def position(score):
    bits = int(score)
    return from_cell(squash(bits >> 1), LON_LIMIT), from_cell(squash(bits), LAT_LIMIT)


def distance(a, b):
    """Metres along the surface of a sphere (the haversine formula)."""
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * EARTH_RADIUS * math.asin(math.sqrt(min(h, 1.0)))


def coordinates(lon, lat):
    lon, lat = number(lon), number(lat)
    if abs(lon) > LON_LIMIT or abs(lat) > LAT_LIMIT:
        raise ReplyError(f"ERR invalid longitude,latitude pair {lon:.6f},{lat:.6f}")
    return lon, lat


def unit(raw):
    if raw.upper() not in UNITS:
        raise ReplyError("ERR unsupported unit provided. please use M, KM, FT, MI")
    return UNITS[raw.upper()]


@command("GEOADD", -5, write=True)
def geoadd(server, session, args):
    key, *rest = args
    if len(rest) % 3:
        raise ReplyError(SYNTAX)
    pairs = [(float(geohash(*coordinates(lon, lat))), member)
             for lon, lat, member in zip(rest[::3], rest[1::3], rest[2::3])]
    return add_members(server, key, pairs)


@command("GEOPOS", -2)
def geopos(server, session, args):
    zset = server.keys.get(args[0], SortedSet)
    scores = zset.scores if zset else {}
    return [[repr(x) for x in position(scores[m])] if m in scores else NULL_ARRAY
            for m in args[1:]]


@command("GEODIST", -4)
def geodist(server, session, args):
    if len(args) > 4:
        raise ReplyError(SYNTAX)
    scale = unit(args[3]) if len(args) == 4 else 1.0
    zset = server.keys.get(args[0], SortedSet)
    if zset is None or args[1] not in zset.scores or args[2] not in zset.scores:
        return None
    ends = (position(zset.scores[m]) for m in args[1:3])
    return f"{distance(*ends) / scale:.4f}"


@command("GEOSEARCH", -7)
def geosearch(server, session, args):
    key, *words = args
    words.reverse()
    centre = member = radius = limit = None
    order, with_distance, scale = None, False, 1.0
    zset = server.keys.get(key, SortedSet)
    try:
        while words:
            word = words.pop().upper()
            if word == b"FROMLONLAT":
                centre = coordinates(words.pop(), words.pop())
            elif word == b"FROMMEMBER":
                member = words.pop()
            elif word == b"BYRADIUS":
                radius, scale = number(words.pop()), unit(words.pop())
                if radius < 0:
                    raise ReplyError("ERR radius cannot be negative")
            elif word in (b"ASC", b"DESC"):
                order = word
            elif word == b"COUNT":
                limit = integer(words.pop())
                if limit <= 0:
                    raise ReplyError("ERR COUNT must be > 0")
            elif word == b"WITHDIST":
                with_distance = True
            else:
                raise ReplyError(SYNTAX)
    except IndexError:
        raise ReplyError(SYNTAX) from None
    if radius is None or (centre is None) == (member is None):
        raise ReplyError(SYNTAX)
    if zset is None:
        return []
    if member is not None:
        if member not in zset.scores:
            raise ReplyError("ERR could not decode requested zset member")
        centre = position(zset.scores[member])
    # Checks every member. Lesson 5 explains how geohash ranges avoid that.
    found = [(distance(centre, position(score)), m) for score, m in zset.order]
    found = [hit for hit in found if hit[0] <= radius * scale]
    if order or limit:
        found.sort(key=lambda hit: hit[0], reverse=order == b"DESC")
    found = found[:limit]
    if with_distance:
        return [[m, f"{d / scale:.4f}"] for d, m in found]
    return [m for _, m in found]
