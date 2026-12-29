import hashlib
from .harness import Lesson


class Access(Lesson):
    def user(self, name="default"):
        reply = self.c("ACL", "GETUSER", name)
        return dict(zip(reply[::2], reply[1::2]))

    def test_open_by_default(self):
        self.assertEqual(self.c("ACL", "WHOAMI"), b"default")
        self.assertIn(b"nopass", self.user()[b"flags"])
        self.assertEqual(self.user()[b"passwords"], [])

    def test_setting_a_password(self):
        self.assertEqual(self.c("ACL", "SETUSER", "default", ">tulip"), "OK")
        self.assertNotIn(b"nopass", self.user()[b"flags"])
        self.assertEqual(self.user()[b"passwords"],
                         [hashlib.sha256(b"tulip").hexdigest().encode()])
        self.assertEqual(self.c("PING"), "PONG")      # this client was already in
        new = self.client()
        self.assertFails(new("GET", "k"), "NOAUTH")
        self.assertFails(new("AUTH", "rose"), "WRONGPASS")
        self.assertFails(new("GET", "k"), "NOAUTH")
        self.assertEqual(new("AUTH", "default", "tulip"), "OK")
        self.assertIsNone(new("GET", "k"))

    def test_more_users(self):
        self.c("ACL", "SETUSER", "maya", "on", ">one", ">two")
        c = self.client()
        self.assertEqual(c("AUTH", "maya", "two"), "OK")
        self.assertEqual(c("ACL", "WHOAMI"), b"maya")
        self.c("ACL", "SETUSER", "maya", "<two")
        self.assertFails(c("AUTH", "maya", "two"), "WRONGPASS")
        self.c("ACL", "SETUSER", "maya", "off")
        self.assertFails(c("AUTH", "maya", "one"), "WRONGPASS")
        self.assertFails(c("AUTH", "nobody", "x"), "WRONGPASS")

    def test_a_bad_rule_changes_nothing(self):
        self.assertFails(self.c("ACL", "SETUSER", "default", ">x", "nonsense"))
        self.assertEqual(self.user()[b"passwords"], [])

    def test_password_from_the_command_line(self):
        folder = self.folder / "locked"
        folder.mkdir()
        c = self.client(self.start("--requirepass", "pw", folder=folder))
        self.assertFails(c("PING"), "NOAUTH")
        self.assertEqual(c("AUTH", "pw"), "OK")
        self.assertEqual(c("PING"), "PONG")
