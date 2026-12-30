# 5. Concerts near me

Turn a place on the map into a single number, so your sorted set can store it.

The button Nightowl's visitors press most is "what's on within 20 kilometres of here?". A venue has two numbers, a longitude and a latitude, and a sorted set can only order things by one.

So can you squeeze two numbers into one, and do it in a way that places close together usually end up with numbers close together? You can, and then you don't need a new kind of storage at all. Redis does it like this too, and calls the number a *geohash*.

## Cut the map in half, again and again

Start with the whole world and cut it down the middle. If your place is in the left half, write down 0, and if it's in the right half, write 1. Take that half and cut it across, with 0 for the bottom and 1 for the top. Then left and right again, and so on. Every cut gives you one more binary digit, a *bit*.

[Figure: Folding a map into a number](https://jeyavardhan-l.github.io/creating-redis/geo.html#geocells) Click anywhere on the map, then add cuts one at a time. The box closes in on your point while the number gets longer.

After 26 cuts in each direction you have 52 bits, and your box is less than a metre wide. Redis stops at 52 because scores are 64-bit decimal numbers, and those can only hold whole numbers exactly up to 53 bits.

## Step 1: from degrees to a cell

Longitude goes from -180 to 180. Latitude goes from -85.05 to 85.05, which looks odd until you know that the square map used on the web ends there. Scale each of them to a whole number with 26 bits.

```python new geo.py
"""Places, kept in a sorted set. The score is a 52-bit geohash."""
from math import asin, cos, radians, sin, sqrt

from commands import MANY, command
from resp import NULL_ARRAY, ReplyError
from sorted_sets import SortedSet, add_all
from values import SYNTAX, decimal, whole_number

LON, LAT = 180.0, 85.05112878       # the edges of the map
CUTS = 26                           # in each direction


def to_cell(value, limit):
    cell = int((value + limit) / (2 * limit) * 2**CUTS)
    return min(cell, 2**CUTS - 1)   # the far edge belongs to the last cell


def from_cell(cell, limit):
    """The middle of a cell, back in degrees."""
    return (cell + 0.5) / 2**CUTS * (2 * limit) - limit
```

## Step 2: weave the two together

The bits have to take turns, one from the longitude and one from the latitude. Counting from the right and starting at 0, latitude gets the even places and longitude gets the odd ones.

```python add geo.py
def weave(even, odd):
    result = 0
    for bit in range(CUTS):
        result |= (even >> bit & 1) << (2 * bit)
        result |= (odd >> bit & 1) << (2 * bit + 1)
    return result


def unweave(number):
    """Every second bit, starting with the lowest."""
    return sum((number >> (2 * bit) & 1) << bit for bit in range(CUTS))


def geohash(lon, lat):
    return weave(to_cell(lat, LAT), to_cell(lon, LON))


def place(score):
    """Back from a score to (longitude, latitude)."""
    number = int(score)
    return (from_cell(unweave(number >> 1), LON),
            from_cell(unweave(number), LAT))
```

When you go back from a number to a place, you get the middle of the cell, which is up to a metre away from what you stored. Redis does the same, so don't go hunting for a bug.

The Redis manual uses the city of Palermo as its example and gives its score, so let's check ours against it:

```python try
from geo import geohash, place, weave

assert weave(0b11, 0b00) == 0b0101
assert weave(0b00, 0b11) == 0b1010
assert geohash(13.361389, 38.115556) == 3479099956230698
lon, lat = place(3479099956230698)
assert abs(lon - 13.361389) < 0.00001
assert abs(lat - 38.115556) < 0.00001
```

If the third `assert` fails, you've most likely swapped longitude and latitude. Redis always puts longitude first, which is the opposite of what most map apps show you.

## Step 3: distance on a ball

The Earth is round, so the distance between two places is an arc, and there's a formula for it called *haversine*. You don't need to memorise it. Just make sure you use the same size of Earth as Redis, or your last few digits won't match.

```python add geo.py
EARTH_RADIUS = 6372797.560856       # metres, the value Redis uses
UNITS = {b"M": 1.0, b"KM": 1000.0, b"FT": 0.3048, b"MI": 1609.34}


def distance(a, b):
    """Metres between two (longitude, latitude) places."""
    lon1, lat1, lon2, lat2 = map(radians, (*a, *b))
    h = (sin((lat2 - lat1) / 2) ** 2
         + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2)
    return 2 * EARTH_RADIUS * asin(sqrt(min(h, 1.0)))
```

```python try
from geo import distance, geohash, place

palermo = place(geohash(13.361389, 38.115556))
catania = place(geohash(15.087269, 37.502669))
assert f"{distance(palermo, catania):.4f}" == "166274.1516"
```

## Step 4: store and look up

`GEOADD` turns every place into a score and passes them to `add_all` from chapter 4. As before, check all the places first, so one bad pair doesn't leave you with half the job done.

```python add geo.py
def read_place(lon, lat):
    lon, lat = decimal(lon), decimal(lat)
    if abs(lon) > LON or abs(lat) > LAT:
        raise ReplyError(
            f"ERR invalid longitude,latitude pair {lon:.6f},{lat:.6f}")
    return lon, lat


def read_unit(word):
    if word.upper() not in UNITS:
        raise ReplyError("ERR unsupported unit provided. "
                         "please use M, KM, FT, MI")
    return UNITS[word.upper()]


@command("GEOADD", 4, MANY, writes=True)
def geoadd(server, session, key, *words):
    if len(words) % 3:
        raise ReplyError(SYNTAX)
    pairs = []
    for lon, lat, name in zip(words[::3], words[1::3], words[2::3]):
        pairs.append((float(geohash(*read_place(lon, lat))), name))
    return add_all(server, key, pairs)


@command("GEOPOS", 1, MANY)
def geopos(server, session, key, *names):
    known = server.store.get(key, SortedSet)
    scores = known.scores if known else {}
    return [[repr(degree) for degree in place(scores[name])]
            if name in scores else NULL_ARRAY for name in names]


@command("GEODIST", 3, 4)
def geodist(server, session, key, a, b, unit=b"m"):
    scale = read_unit(unit)
    known = server.store.get(key, SortedSet)
    if not known or a not in known.scores or b not in known.scores:
        return None
    metres = distance(place(known.scores[a]), place(known.scores[b]))
    return f"{metres / scale:.4f}"
```

## Step 5: search

`GEOSEARCH` takes a centre, a radius and a few options, in whatever order the client feels like. Read the words one at a time, then measure.

```python add geo.py
def read_search(words, known):
    """Turn the words of GEOSEARCH into centre, radius, order and count."""
    centre = radius = order = count = None
    words = list(words)
    try:
        while words:
            word = words.pop(0).upper()
            if word == b"FROMLONLAT":
                centre = read_place(words.pop(0), words.pop(0))
            elif word == b"FROMMEMBER":
                name = words.pop(0)
                if known is None or name not in known.scores:
                    raise ReplyError("ERR could not decode requested "
                                     "zset member")
                centre = place(known.scores[name])
            elif word == b"BYRADIUS":
                radius = decimal(words.pop(0)) * read_unit(words.pop(0))
            elif word in (b"ASC", b"DESC"):
                order = word
            elif word == b"COUNT":
                count = whole_number(words.pop(0))
            else:
                raise ReplyError(SYNTAX)
    except IndexError:              # a word was missing at the end
        raise ReplyError(SYNTAX) from None
    if centre is None or radius is None or (count is not None and count < 1):
        raise ReplyError(SYNTAX)
    return centre, radius, order, count


@command("GEOSEARCH", 6, MANY)
def geosearch(server, session, key, *words):
    known = server.store.get(key, SortedSet)
    centre, radius, order, count = read_search(words, known)
    found = []
    for score, name in known.order if known else ():
        metres = distance(centre, place(score))
        if metres <= radius:
            found.append((metres, name))
    if order or count:
        found.sort(reverse=order == b"DESC")
    return [name for _, name in found[:count]]
```

```python imports main.py
import geo
```

## See it work

```
python talk.py
6379> GEOADD venues 13.361389 38.115556 Palermo 15.087269 37.502669 Catania
(number) 2
6379> GEODIST venues Palermo Catania km
"166.2742"
6379> GEOSEARCH venues FROMLONLAT 15 37 BYRADIUS 100 km
1) "Catania"
```

```
python check.py 5
```

## Searching faster

Your search measures the distance to every venue there is. Redis gets away with much less, thanks to the geohash. All the places in one square share the same first bits, so in the sorted set they stand right next to each other, and you can fetch a whole square as a single range.

The idea, then, is to use squares about as wide as your search circle and only look inside those. That leaves the question of which squares.

[Figure: Why the neighbours matter](https://jeyavardhan-l.github.io/creating-redis/geo.html#neighbours) Drag the circle onto a border between two squares. Then compare searching one square with searching all nine.

Two venues on opposite sides of a border can be metres apart and still have completely different numbers. So Redis reads the square you're standing in plus the eight around it, and then measures the real distance to everything it found.

## Say it out loud

**In:** How can Redis find nearby places without a special index?

**Out:** It turns each position into one number by cutting the map in half over and over and weaving the results together. Places in the same square have numbers that start the same way, so a square is one range in a sorted set. A search reads the squares around the centre and then checks the real distances.

## Test yourself

<details><summary>Does ZREM work on a key made with GEOADD?</summary>

Yes. It's an ordinary sorted set, so every sorted set command works on it. That's also why Redis never got a separate command for removing a place.
</details>

<details><summary>If two places have close numbers, are they always close on the map?</summary>

Usually, but you can't rely on it. The number jumps at the border between two large squares, and that's why you have to measure the real distance at the end.
</details>

<details><summary>How wide is one cell at the equator?</summary>

The equator is about 40,075 km long. Cut that into 2^26 pieces and you get roughly 0.6 metres.
</details>
