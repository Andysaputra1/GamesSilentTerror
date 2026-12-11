"""Layar persiapan: ronde 1 menunggu AI siap, minimal 20 detik dengan countdown stabil untuk membuka role."""

import unittest
import unittest.mock

from app.game.match_engine import (
    PREPARATION_MAX_SECONDS,
    PREPARATION_MIN_SECONDS,
    PREPARATION_COUNTDOWN_SECONDS,
    PREPARATION_READY_SECONDS,
    Match,
)


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.match = Match(["alice", "bob"], ["NOX", "ECHO"], now=0.0, preparing=True)

    def reveal_all(self, match=None, now=0.5):
        match = match or self.match
        for name, pemain in match.players.items():
            if not pemain.bot:
                match.reveal_role(name, now=now)

    def test_timer_does_not_run_and_nothing_is_allowed_while_preparing(self):
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(PREPARATION_MIN_SECONDS + 5)  # AI belum siap: tetap menunggu
        self.assertEqual(self.match.phase, "preparing")
        self.assertFalse(self.match.can_chat("alice"))
        with self.assertRaises(ValueError):
            self.match.vote("alice", "bob")
        with self.assertRaises(ValueError):
            self.match.act("NOX", "gag", "alice")
        view = self.match.snapshot("alice")
        self.assertFalse(view["me"]["can_act"] or view["me"]["can_vote"])
        self.assertFalse(view["preparation"]["ready"])
        self.assertEqual(view["preparation"]["required"], 2)

    def test_ai_ready_starts_round_after_minimum_reading_time(self):
        self.reveal_all()
        self.match.mark_ai_ready(now=2.0, detail="AI siap: 2 bot.")
        self.assertEqual(self.match.phase, "preparing")  # waktu baca minimal belum lewat
        self.match.tick(PREPARATION_MIN_SECONDS)
        self.assertEqual((self.match.phase, self.match.round), ("day", 1))
        # Timer siang dihitung dari saat mulai, bukan dari saat tombol Start ditekan.
        self.assertEqual(self.match.deadline, PREPARATION_MIN_SECONDS + self.match.durations["day"])
        self.assertIsNone(self.match.snapshot("alice")["preparation"])

    def starts_in(self, now, viewer="alice"):
        with unittest.mock.patch("app.game.match_engine.time.time", return_value=now):
            return self.match.snapshot(viewer)["preparation"]["starts_in"]

    def test_all_humans_ready_still_waits_for_ai_then_starts_in_three_seconds(self):
        self.reveal_all()
        self.match.ready_consent("alice", now=1.0)
        self.match.ready_consent("bob", now=1.0)
        self.assertTrue(self.match.snapshot("bob")["preparation"]["consented"])
        self.assertIn(f"{PREPARATION_READY_SECONDS} detik setelah AI siap", self.match.events[-1])
        self.match.tick(PREPARATION_MIN_SECONDS + 1)
        self.assertEqual(self.match.phase, "preparing")  # AI belum siap: tetap ditunggu
        self.match.mark_ai_ready(now=50.0)
        self.assertEqual(self.starts_in(50.0), PREPARATION_READY_SECONDS)
        self.match.tick(50.0 + PREPARATION_READY_SECONDS - 0.001)
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(50.0 + PREPARATION_READY_SECONDS)
        self.assertEqual(self.match.phase, "day")
        with self.assertRaises(ValueError):
            self.match.ready_consent("alice")  # hanya saat persiapan

    def test_ready_from_only_some_humans_does_not_shorten_the_countdown(self):
        self.match.mark_ai_ready(now=2.0)
        self.match.ready_consent("alice", now=3.0)
        self.assertEqual(self.starts_in(3.0), PREPARATION_MIN_SECONDS - 3)
        self.assertEqual(self.match.snapshot("bob")["preparation"]["agreed"], 1)
        self.match.tick(PREPARATION_MIN_SECONDS - 0.001)
        self.assertEqual(self.match.phase, "preparing")

    def test_everyone_ready_moves_the_countdown_to_three_seconds(self):
        self.match.mark_ai_ready(now=2.0)
        self.match.ready_consent("alice", now=10.0)
        self.match.ready_consent("bob", now=12.0)
        self.assertEqual(self.starts_in(12.0), PREPARATION_READY_SECONDS)
        self.assertEqual(
            self.match.events[-1], f"Semua pemain siap. Pertandingan dimulai dalam {PREPARATION_READY_SECONDS} detik."
        )
        self.match.tick(12.0 + PREPARATION_READY_SECONDS - 0.001)
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(12.0 + PREPARATION_READY_SECONDS)
        self.assertEqual((self.match.phase, self.match.round), ("day", 1))
        self.assertEqual(self.match.deadline, 12.0 + PREPARATION_READY_SECONDS + self.match.durations["day"])

    def test_ready_never_delays_a_start_that_was_already_closer(self):
        # Siap ditekan saat jadwal normal tinggal kurang dari PREPARATION_READY_SECONDS: jadwal normal tetap dipakai.
        self.match.mark_ai_ready(now=2.0)
        saat_siap = PREPARATION_MIN_SECONDS - (PREPARATION_READY_SECONDS - 1)
        self.match.ready_consent("alice", now=saat_siap)
        self.match.ready_consent("bob", now=saat_siap)
        self.assertEqual(self.starts_in(saat_siap), PREPARATION_READY_SECONDS - 1)
        self.match.tick(PREPARATION_MIN_SECONDS)
        self.assertEqual(self.match.phase, "day")

    def test_last_unready_human_leaving_counts_as_everyone_ready(self):
        # Role tetap: yang keluar bukan Hitman, jadi pertandingan tidak langsung selesai.
        for name, role in {"alice": "spy", "bob": "civilian", "NOX": "hitman", "ECHO": "stalker"}.items():
            self.match.players[name].role = role
        self.match.mark_ai_ready(now=2.0)
        self.match.ready_consent("alice", now=5.0)
        self.match.leave("bob", now=10.0)
        self.assertEqual(self.starts_in(10.0), PREPARATION_READY_SECONDS)
        self.match.tick(10.0 + PREPARATION_READY_SECONDS)
        self.assertEqual(self.match.phase, "day")

    def test_clock_pause_keeps_the_three_second_ready_countdown(self):
        self.match.mark_ai_ready(now=2.0)
        self.match.ready_consent("alice", now=10.0)
        self.match.ready_consent("bob", now=10.0)
        self.match.geser_jam(100.0)
        self.assertEqual(self.starts_in(110.0), PREPARATION_READY_SECONDS)
        self.match.tick(112.999)
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(113.0)
        self.assertEqual(self.match.phase, "day")

    def test_bots_cannot_press_ready(self):
        with self.assertRaises(ValueError):
            self.match.ready_consent("NOX")

    def test_maximum_wait_starts_with_fallback_bots(self):
        self.match.tick(PREPARATION_MAX_SECONDS)
        self.assertEqual(self.match.phase, "day")
        self.assertIn("cadangan", self.match.events[-1])

    def test_room_without_bots_is_ready_immediately(self):
        match = Match(["a", "b", "c", "d"], [], now=0.0, preparing=True)
        self.assertTrue(match.snapshot("a")["preparation"]["ready"])
        self.reveal_all(match)
        match.tick(PREPARATION_MIN_SECONDS - 0.001)
        self.assertEqual(match.phase, "preparing")
        match.tick(PREPARATION_MIN_SECONDS)
        self.assertEqual(match.phase, "day")

    def test_late_ai_readiness_keeps_ten_seconds_to_reveal(self):
        self.reveal_all()
        self.match.mark_ai_ready(now=45.0)
        self.match.tick(54.999)
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(45.0 + PREPARATION_COUNTDOWN_SECONDS)
        self.assertEqual(self.match.phase, "day")
        self.assertEqual(self.match.deadline, 55.0 + self.match.durations["day"])

    def test_late_ai_countdown_never_exceeds_maximum_wait(self):
        self.match.mark_ai_ready(now=PREPARATION_MAX_SECONDS - 3)
        with unittest.mock.patch("app.game.match_engine.time.time", return_value=PREPARATION_MAX_SECONDS - 3):
            self.assertEqual(self.match.snapshot("alice")["preparation"]["starts_in"], 3)
        self.match.tick(PREPARATION_MAX_SECONDS)
        self.assertEqual(self.match.phase, "day")

    def test_progress_is_clamped_and_only_while_preparing(self):
        self.match.update_preparation(detail="Memuat IndoBERT…", progress=4)
        self.assertEqual(self.match.snapshot("alice")["preparation"]["progress"], 1.0)
        self.match.begin(now=1.0)
        self.match.update_preparation(detail="tidak berlaku", progress=0.1)
        self.assertIsNone(self.match.preparation.get("ignored"))
        self.assertEqual(self.match.phase, "day")

    def test_unopened_cards_do_not_extend_the_shared_countdown(self):
        self.match.mark_ai_ready(now=2.0)
        self.match.tick(PREPARATION_MIN_SECONDS - 10)
        with unittest.mock.patch(
            "app.game.match_engine.time.time", return_value=PREPARATION_MIN_SECONDS - 10
        ):
            view = self.match.snapshot("alice")["preparation"]
        self.assertFalse(view["revealed"])
        self.assertEqual(view["starts_in"], 10)
        self.match.tick(PREPARATION_MIN_SECONDS - 0.001)
        self.assertEqual(self.match.phase, "preparing")
        self.match.tick(PREPARATION_MIN_SECONDS)
        self.assertEqual(self.match.phase, "day")

    def test_last_reveal_does_not_change_the_countdown(self):
        self.match.mark_ai_ready(now=2.0)
        self.match.reveal_role("alice", now=3.0)
        self.match.reveal_role("bob", now=15.0)
        self.assertEqual(self.match.phase, "preparing")
        with unittest.mock.patch("app.game.match_engine.time.time", return_value=15.0):
            self.assertEqual(
                self.match.snapshot("bob")["preparation"]["starts_in"], PREPARATION_MIN_SECONDS - 15
            )
        self.match.tick(PREPARATION_MIN_SECONDS)
        self.assertEqual(self.match.phase, "day")

    def test_reveal_does_not_skip_minimum_or_ai(self):
        self.reveal_all(now=1.0)
        self.assertTrue(self.match.snapshot("bob")["preparation"]["revealed"])
        self.match.tick(PREPARATION_MIN_SECONDS + 1)
        self.assertEqual(self.match.phase, "preparing")  # AI belum siap

    def test_only_humans_reveal_and_only_while_preparing(self):
        with self.assertRaises(ValueError):
            self.match.reveal_role("NOX")
        self.match.begin(now=1.0)
        with self.assertRaises(ValueError):
            self.match.reveal_role("alice")
