from .harness import NULL_ARRAY, Lesson


class Geo(Lesson):
    """Palermo and Catania come from the Redis manual, which gives exact answers."""

    def fill(self):
        return self.c("GEOADD", "sicily", 13.361389, 38.115556, "Palermo",
                      15.087269, 37.502669, "Catania")

    def test_scores_match_redis(self):
        self.assertEqual(self.fill(), 2)
        self.assertEqual(self.c("ZSCORE", "sicily", "Palermo"), b"3479099956230698")
        self.assertEqual(self.c("ZSCORE", "sicily", "Catania"), b"3479447370796909")

    def test_positions_come_back(self):
        self.fill()
        found, missing = self.c("GEOPOS", "sicily", "Palermo", "Atlantis")
        self.assertAlmostEqual(float(found[0]), 13.361389, places=5)
        self.assertAlmostEqual(float(found[1]), 38.115556, places=5)
        self.assertEqual(missing, NULL_ARRAY)

    def test_distance(self):
        self.fill()
        self.assertEqual(self.c("GEODIST", "sicily", "Palermo", "Catania"), b"166274.1516")
        self.assertEqual(self.c("GEODIST", "sicily", "Palermo", "Catania", "km"), b"166.2742")
        self.assertIsNone(self.c("GEODIST", "sicily", "Palermo", "Atlantis"))

    def test_search(self):
        self.fill()
        near = ("GEOSEARCH", "sicily", "FROMLONLAT", 15, 37, "BYRADIUS")
        self.assertEqual(self.c(*near, 100, "km"), [b"Catania"])
        self.assertEqual(self.c(*near, 200, "km", "ASC"), [b"Catania", b"Palermo"])
        self.assertEqual(self.c(*near, 200, "km", "DESC", "COUNT", 1), [b"Palermo"])
        self.assertEqual(self.c("GEOSEARCH", "sicily", "FROMMEMBER", "Palermo",
                                "BYRADIUS", 1, "m"), [b"Palermo"])

    def test_places_off_the_map(self):
        self.assertFails(self.c("GEOADD", "g", 181, 0, "x"), "ERR invalid longitude,latitude")
        self.assertFails(self.c("GEOADD", "g", 0, 0, "ok", 0, 86, "x"), "ERR invalid")
        self.assertEqual(self.c("EXISTS", "g"), 0)
        self.assertEqual(self.c("GEOADD", "g", 180, 85.05112878, "corner"), 1)
