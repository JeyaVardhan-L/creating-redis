# 5. Geo

Store places and ask which ones are near. This needs lesson 4.

## The idea

A sorted set orders by one number. A place has two: longitude and latitude. If you could fold the pair into one number so that nearby places usually get nearby numbers, the sorted set would do the rest. That is what a geohash does, and Redis's geo commands have no storage of their own.

Think of cutting the map in half again and again, first left/right, then bottom/top. Each cut gives one bit. After 26 cuts each way you have 52 bits, which name one small cell. A 64-bit float holds whole numbers exactly up to 53 bits, so 52 fit in a score.

## Encoding

1. Longitude runs from -180 to 180. Latitude runs from -85.05112878 to 85.05112878, where the square web map ends.
2. Scale each value to 0..1 in its range, multiply by 2^26 and drop the fraction.
3. Weave the two numbers together bit by bit. Latitude takes the even bits, starting with bit 0. Longitude takes the odd ones.

Step 3 can be a loop over 26 bits. The usual fast version spreads the bits in five steps, moving blocks of 16, then 8, 4, 2 and 1, with a mask after each move.

To decode, undo the weaving and take the middle of the cell. The answer is slightly off from what was stored, and that is expected.

Palermo is a good test. 13.361389, 38.115556 must give the score 3479099956230698.

## Step by step

**Scale to a cell number.** Both axes use the same function with a different limit.

```python
LON, LAT, STEPS = 180.0, 85.05112878, 26

def to_cell(value, limit):
    cell = int((value + limit) / (2 * limit) * 2**STEPS)
    return min(cell, 2**STEPS - 1)            # the far edge belongs to the last cell

assert to_cell(-180.0, LON) == 0
assert to_cell(0.0, LON) == 2**25
assert to_cell(180.0, LON) == 2**26 - 1
```

**Weave with a plain loop first.** Get it right, then make it fast if you like.

```python
def weave(even, odd):
    result = 0
    for bit in range(STEPS):
        result |= (even >> bit & 1) << (2 * bit)
        result |= (odd >> bit & 1) << (2 * bit + 1)
    return result

def geohash(lon, lat):
    return weave(to_cell(lat, LAT), to_cell(lon, LON))

assert weave(0b11, 0b00) == 0b0101
assert weave(0b00, 0b11) == 0b1010
assert geohash(13.361389, 38.115556) == 3479099956230698
```

If the last line fails, the usual cause is that latitude and longitude are swapped.

**Undo it.** Collect every second bit, then return the middle of the cell.

```python
def unweave(number):
    return sum((number >> (2 * bit) & 1) << bit for bit in range(STEPS))

def from_cell(cell, limit):
    return (cell + 0.5) / 2**STEPS * (2 * limit) - limit

def position(score):
    return from_cell(unweave(score >> 1), LON), from_cell(unweave(score), LAT)

lon, lat = position(3479099956230698)
assert abs(lon - 13.361389) < 0.00001 and abs(lat - 38.115556) < 0.00001
```

## Distance

Use the haversine formula, which treats the Earth as a sphere. With both angles in radians:

```
h = sin²(Δlat / 2) + cos(lat1) · cos(lat2) · sin²(Δlon / 2)
distance = 2 · R · asin(√h)
```

Redis uses R = 6372797.560856 metres. Use the same number, or your answers will differ in the last digits. Measure between decoded positions, not the original ones.

In code, with the two cities from the Redis manual:

```python
from math import asin, cos, radians, sin, sqrt

def distance(a, b):
    lon1, lat1, lon2, lat2 = map(radians, (*a, *b))
    h = sin((lat2 - lat1) / 2)**2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2)**2
    return 2 * 6372797.560856 * asin(sqrt(h))

palermo = position(geohash(13.361389, 38.115556))
catania = position(geohash(15.087269, 37.502669))
assert f"{distance(palermo, catania):.4f}" == "166274.1516"
```

## Build it

| Command | Reply |
|---|---|
| `GEOADD key lon lat member...` | How many are new. Off the map is an error |
| `GEOPOS key member...` | `[lon, lat]` for each, or a null array |
| `GEODIST key a b [m\|km\|ft\|mi]` | Text with 4 decimals, or null |
| `GEOSEARCH key FROMLONLAT lon lat BYRADIUS r unit` | Members inside the circle |
| `GEOSEARCH key FROMMEMBER m BYRADIUS r unit` | The same, around a member |

`GEOSEARCH` also takes `ASC` or `DESC` and `COUNT n`. Longitude always comes first.

## Searching faster

The finished server measures the distance to every member. Redis does less. Cells that share their leading bits form a square, and that square is one unbroken range of scores. So pick a square about as wide as the circle, take it and its eight neighbours, read nine ranges from the sorted set, and measure only what they contain.

The neighbours matter because two places on either side of a cut can be metres apart and have very different scores.

## Check

```
python check.py 5
```

## Test yourself

<details><summary>How big is one cell?</summary>

The equator is about 40,075 km long. Cut into 2^26 pieces, that is about 0.6 metres. So a stored position is off by less than a metre.
</details>

<details><summary>Does ZREM work on a geo key?</summary>

Yes. There is no separate geo type, so every sorted set command works. That is also why Redis has no command for removing a place.
</details>

<details><summary>Do two places with close scores have to be close on the map?</summary>

Usually they are, but not always. Along the edge between two large squares the score jumps. That is why a search must look at neighbouring squares, and must measure the real distance at the end.
</details>

## Go further

Build the nine-range search. Test it against the simple version with random points, and include points near longitude 180.

Reference: [geo.py](../reference/commands/geo.py). Manual: [Geospatial](https://redis.io/docs/latest/develop/data-types/geospatial/).
