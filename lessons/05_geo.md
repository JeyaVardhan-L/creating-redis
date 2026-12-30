# 5. Concerts near me

Turn a place on the map into one number, so the sorted set can hold it.

"What is on within 20 kilometres of here?" is the button Nightowl's visitors press most. A venue has two numbers, longitude and latitude. A sorted set can only order by one.

What if you could fold the two into a single number, in such a way that places close together usually get numbers close together? Then you would need no new kind of storage at all. That is what Redis does, and the number is called a *geohash*.

## Cut the map in half, again and again

Cut the world down the middle. Is the place in the left half or the right half? Write 0 for left and 1 for right. Now cut that half across: 0 for the bottom, 1 for the top. Go on, left or right, bottom or top, and each cut adds one binary digit, a *bit*.

[Figure: Folding a map into a number](https://jeyavardhan-l.github.io/creating-redis/geo.html#geocells) Click anywhere on the map, then add cuts one by one. The square shrinks around your point and the number grows.

After 26 cuts each way you have 52 bits and a cell less than a metre wide. Why 52? A score is a 64-bit decimal number, and that kind of number holds whole numbers exactly up to 53 bits.

## Step 1: from degrees to a cell

Longitude runs from -180 to 180. Latitude runs from -85.05 to 85.05, because that is where the square map ends. Scale each to a whole number with 26 bits.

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

The bits have to take turns: one from the longitude, one from the latitude, and so on. Longitude's bits go to the odd places and latitude's to the even ones, counting from the right.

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

Going back gives the middle of the cell. It is off by less than a metre from what you stored, and that is expected.

The Redis manual uses the city of Palermo as an example, and its documented score is a good test:

```python try
from geo import geohash, place, weave

assert weave(0b11, 0b00) == 0b0101
assert weave(0b00, 0b11) == 0b1010
assert geohash(13.361389, 38.115556) == 3479099956230698
lon, lat = place(3479099956230698)
assert abs(lon - 13.361389) < 0.00001
assert abs(lat - 38.115556) < 0.00001
```

If the third line fails, longitude and latitude are probably swapped. In Redis longitude always comes first.

## Step 3: distance on a ball

The Earth is round, so the distance between two places is an arc. The *haversine* formula gives it. You do not need to remember it. What matters is to use the same size of Earth as Redis, or your last digits will differ.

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

`GEOADD` turns each place into a score and hands it to `add_all` from chapter 4. Check every place first, so that one bad pair changes nothing.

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

`GEOSEARCH` takes a centre, a radius and some options in any order. Read the words one by one, then measure.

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

This search measures every venue. Redis does less work, and the geohash makes that possible. All places in one square share their first bits, so in the sorted set they stand next to each other. One square is one unbroken range.

So pick squares about as wide as the circle, and look only there. But which ones?

[Figure: Why the neighbours matter](https://jeyavardhan-l.github.io/creating-redis/geo.html#neighbours) Drag the search circle to a border between squares. Then compare searching one square with searching all nine.

Two venues on either side of a border can be metres apart and still have very different numbers. That is why Redis reads the square of the centre and its eight neighbours, and then measures the real distance to what it found.

## Say it out loud

**In:** How can Redis find nearby places without a special index?

**Out:** It turns each position into one number by cutting the map in half again and again and weaving the results together. Places in the same square share the start of that number, so a square is one range in a sorted set. A search reads the squares around the centre and then checks the real distances.

## Test yourself

<details><summary>Does ZREM work on a key made with GEOADD?</summary>

Yes. It is an ordinary sorted set, so every sorted set command works on it. That is also why Redis has no command for removing a place.
</details>

<details><summary>Do two places with close numbers have to be close on the map?</summary>

Usually they are, but not always. The number jumps at the border between two large squares. That is why the real distance has to be measured at the end.
</details>

<details><summary>How wide is one cell at the equator?</summary>

The equator is about 40,075 km long. Cut into 2^26 pieces, that is about 0.6 metres.
</details>
