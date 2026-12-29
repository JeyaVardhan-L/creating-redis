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

## Distance

Use the haversine formula, which treats the Earth as a sphere. With both angles in radians:

```
h = sin²(Δlat / 2) + cos(lat1) · cos(lat2) · sin²(Δlon / 2)
distance = 2 · R · asin(√h)
```

Redis uses R = 6372797.560856 metres. Use the same number, or your answers will differ in the last digits. Measure between decoded positions, not the original ones.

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

## Go further

Build the nine-range search. Test it against the simple version with random points, and include points near longitude 180.

Reference: [geo.py](../reference/commands/geo.py). Manual: [Geospatial](https://redis.io/docs/latest/develop/data-types/geospatial/).
