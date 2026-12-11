"""Tribunal: eksekusi butuh minimal 2 suara, dan skip memajukan timer ke 5 detik terakhir.

Hanya mengimpor engine (tanpa FastAPI/DB), jadi bisa dijalankan dengan Python biasa.
"""

import random
import unittest

from app.game.match_engine import (
    MIN_EXECUTION_VOTES,
    SKIP_TO_SECONDS,
    SKIP_VOTE,
    TYPING_SECONDS,
    Match,
)

ROLE = {
    "alice": "civilian",
    "bob": "spy",
    "NOX": "hitman",
    "ECHO": "stalker",
    "VEIL": "civilian",
    "ASH": "civilian",
}


class TribunalRulesTests(unittest.TestCase):
    # FIXTURE: dua manusia (alice, bob) dan empat bot; Tribunal ronde 2 dengan deadline t=100.
    def setUp(self):
        self.game = Match(
            ["alice", "bob"], ["NOX", "ECHO", "VEIL", "ASH"], now=0, rng=random.Random(7)
        )
        for name, role in ROLE.items():
            self.game.players[name].role = role
        self.game.phase, self.game.round, self.game.deadline = "tribunal", 2, 100.0
        # Bot abstain: vote cadangan engine (run_bots) tidak diisi, jadi hasil hanya dari vote di tes.
        self.game.bot_vote_done = True

    def status(self, viewer, now):
        return self.game.tribunal_skip_status(viewer, now)

    # ---------- Minimal 2 suara ----------
    def test_single_vote_never_executes(self):
        self.game.vote("alice", "NOX")
        self.game.resolve_votes()
        self.assertTrue(self.game.players["NOX"].alive)
        self.assertEqual(
            self.game.events[-1],
            "Tribunal berakhir tanpa eksekusi: tersangka teratas hanya punya 1 suara (dianggap Skip; "
            f"eksekusi butuh minimal {MIN_EXECUTION_VOTES}).",
        )

    def test_two_votes_on_one_suspect_execute(self):
        self.game.vote("alice", "VEIL")
        self.game.vote("bob", "VEIL")
        self.game.vote("NOX", "ASH")
        self.game.resolve_votes()
        self.assertFalse(self.game.players["VEIL"].alive)
        self.assertTrue(self.game.events[-1].startswith("Tribunal mengeksekusi VEIL."))

    def test_tie_and_no_votes_are_announced_without_execution(self):
        self.game.vote("alice", "VEIL")
        self.game.vote("bob", "ASH")
        self.game.resolve_votes()
        self.assertEqual(self.game.events[-1], "Tribunal berakhir tanpa eksekusi: suara seri.")
        self.game.votes.clear()
        self.game.resolve_votes()
        self.assertEqual(self.game.events[-1], "Tribunal berakhir tanpa eksekusi: tidak ada suara.")
        self.assertTrue(all(p.alive for p in self.game.players.values()))

    def test_lone_vote_at_the_deadline_goes_to_night_without_extension(self):
        self.game.vote("alice", "NOX")
        self.game.tick(100.0)
        self.assertEqual(self.game.phase, "night")
        self.assertTrue(self.game.players["NOX"].alive)

    # ---------- Vote Skip ----------
    def test_skip_vote_with_the_most_votes_executes_no_one(self):
        self.game.vote("alice", SKIP_VOTE)
        self.game.vote("bob", SKIP_VOTE)
        self.game.vote("NOX", "VEIL")
        self.game.resolve_votes()
        self.assertTrue(all(p.alive for p in self.game.players.values()))
        self.assertEqual(self.game.events[-1], "Tribunal berakhir tanpa eksekusi: suara Skip terbanyak.")

    def test_suspect_beating_skip_with_two_votes_is_executed(self):
        self.game.vote("alice", SKIP_VOTE)
        self.game.vote("bob", "VEIL")
        self.game.vote("NOX", "VEIL")
        self.game.resolve_votes()
        self.assertFalse(self.game.players["VEIL"].alive)

    def test_skip_tied_with_a_suspect_gets_the_tie_extension(self):
        self.game.vote("alice", SKIP_VOTE)
        self.game.vote("bob", "VEIL")
        self.game.tick(100.0)
        self.assertTrue(self.game.tribunal_extra)
        self.game.tick(self.game.deadline)
        self.assertEqual(self.game.phase, "night")
        self.assertTrue(self.game.players["VEIL"].alive)

    def test_skip_vote_counts_as_locked_and_can_be_changed(self):
        self.game.vote("alice", SKIP_VOTE)
        snap = self.game.snapshot("bob")
        self.assertEqual(snap["tribunal_skip_votes"], ["alice"])
        self.assertEqual(snap["tribunal_skip"]["locked"], 1)
        self.assertNotIn(SKIP_VOTE, [baris["target"] for baris in snap["tribunal_votes"]])
        self.assertEqual(self.game.snapshot("alice")["me"]["vote"], SKIP_VOTE)
        self.game.cancel_vote("alice")
        self.game.vote("alice", "ASH")
        self.assertEqual(self.game.snapshot("bob")["tribunal_skip_votes"], [])

    def test_skip_vote_is_only_for_tribunal(self):
        self.game.phase = "day"
        with self.assertRaises(ValueError):
            self.game.vote("alice", SKIP_VOTE)

    # ---------- Role terbuka untuk pemain yang sudah mati ----------
    def test_dead_humans_see_every_role_but_not_who_is_a_bot(self):
        self.assertNotIn("role", self.game.snapshot("alice")["players"][2])
        self.game.players["alice"].alive = False
        pemain = {p["name"]: p for p in self.game.snapshot("alice")["players"]}
        self.assertEqual({nama: p["role"] for nama, p in pemain.items()}, ROLE)
        self.assertTrue(all("bot" not in p for p in pemain.values()))
        # Pemain hidup tetap tidak melihat role orang lain.
        self.assertTrue(all("role" not in p for p in self.game.snapshot("bob")["players"]))

    # ---------- Bubble mengetik ----------
    def test_typing_shows_for_humans_and_composing_bots_then_expires(self):
        self.assertTrue(self.game.tandai_mengetik("alice", now=10.0))
        self.game.bot_berpikir.add("NOX")
        self.assertTrue(self.game.sedang_mengetik("alice", now=10.0 + TYPING_SECONDS - 0.1))
        self.assertFalse(self.game.sedang_mengetik("alice", now=10.0 + TYPING_SECONDS))
        self.assertTrue(self.game.sedang_mengetik("NOX", now=99.0))
        self.assertFalse(self.game.sedang_mengetik("bob", now=10.0))

    def test_typing_needs_open_public_chat_and_clears_on_send(self):
        self.game.players["bob"].gagged = True
        self.assertFalse(self.game.tandai_mengetik("bob", now=10.0))
        self.game.tandai_mengetik("alice", now=10.0)
        self.game.add_message("alice", "Aku curiga VEIL.", now=11.0)
        self.assertFalse(self.game.sedang_mengetik("alice", now=11.0))
        self.game.tandai_mengetik("alice", now=12.0)
        self.game.phase = "night"
        self.assertFalse(self.game.sedang_mengetik("alice", now=12.0))

    # ---------- Skip ke 5 detik terakhir ----------
    def test_skip_needs_every_living_human_then_cuts_to_five_seconds(self):
        self.game.skip_tribunal("alice", now=10.0)
        self.assertEqual(self.game.deadline, 100.0)  # bob belum setuju
        alice, bob = self.status("alice", 10.0), self.status("bob", 10.0)
        self.assertEqual((alice["agreed"], alice["humans"]), (1, 2))
        self.assertEqual((alice["consented"], alice["can_skip"]), (True, False))
        self.assertEqual((bob["consented"], bob["can_skip"]), (False, True))
        self.game.skip_tribunal("bob", now=20.0)
        self.assertEqual(self.game.deadline, 20.0 + SKIP_TO_SECONDS)
        self.assertEqual(self.game.phase, "tribunal")  # belum selesai: vote masih bisa diubah
        self.assertIn(f"selesai dalam {SKIP_TO_SECONDS} detik", self.game.events[-1])
        self.assertFalse(self.game.events[-1].startswith("Tribunal"))  # bukan hasil Tribunal

    def test_votes_can_still_change_during_the_last_five_seconds(self):
        self.game.vote("alice", "ASH")
        self.game.vote("bob", "ASH")
        self.game.skip_tribunal("alice", now=10.0)
        self.game.skip_tribunal("bob", now=10.0)
        self.game.cancel_vote("bob")
        self.game.vote("bob", "VEIL")
        self.game.vote("NOX", "VEIL")
        self.game.vote("ECHO", "VEIL")
        self.game.tick(10.0 + SKIP_TO_SECONDS)
        self.assertEqual(self.game.phase, "night")
        self.assertFalse(self.game.players["VEIL"].alive)
        self.assertTrue(self.game.players["ASH"].alive)

    def test_bots_dead_players_and_other_phases_cannot_skip(self):
        with self.assertRaises(ValueError):
            self.game.skip_tribunal("NOX", now=10.0)
        self.game.players["bob"].alive = False
        with self.assertRaises(ValueError):
            self.game.skip_tribunal("bob", now=10.0)
        self.game.phase = "day"
        with self.assertRaises(ValueError):
            self.game.skip_tribunal("alice", now=10.0)

    def test_skip_is_closed_once_five_seconds_or_less_remain(self):
        self.assertFalse(self.status("alice", 95.0)["can_skip"])
        with self.assertRaises(ValueError):
            self.game.skip_tribunal("alice", now=95.0)

    def test_hostage_and_gagged_humans_may_still_agree(self):
        self.game.players["alice"].hostage = True
        self.game.players["bob"].gagged = True
        self.game.skip_tribunal("alice", now=10.0)
        self.game.skip_tribunal("bob", now=10.0)
        self.assertEqual(self.game.deadline, 10.0 + SKIP_TO_SECONDS)

    def test_last_human_leaving_completes_the_skip(self):
        self.game.skip_tribunal("alice", now=10.0)
        self.game.leave("bob", now=30.0)
        self.assertEqual(self.game.deadline, 30.0 + SKIP_TO_SECONDS)

    def test_tie_extension_asks_for_a_fresh_agreement(self):
        self.game.vote("alice", "VEIL")
        self.game.vote("bob", "ASH")
        self.game.skip_tribunal("alice", now=10.0)
        self.game.skip_tribunal("bob", now=10.0)
        self.game.tick(10.0 + SKIP_TO_SECONDS)
        self.assertTrue(self.game.tribunal_extra)
        status = self.status("alice", 15.0)
        self.assertEqual((status["agreed"], status["can_skip"]), (0, True))
        self.game.skip_tribunal("alice", now=16.0)
        self.game.skip_tribunal("bob", now=16.0)
        self.assertEqual(self.game.deadline, 16.0 + SKIP_TO_SECONDS)

    def test_next_tribunal_starts_with_no_agreement(self):
        self.game.skip_tribunal("alice", now=10.0)
        self.game.phase = "day"
        self.game.tick(self.game.deadline)  # siang ronde 2 → Tribunal baru
        self.assertEqual(self.game.phase, "tribunal")
        self.assertEqual(self.status("alice", self.game.deadline - 30)["agreed"], 0)

    def test_snapshot_carries_skip_status_for_the_viewer(self):
        view = self.game.snapshot("alice")["tribunal_skip"]
        self.assertEqual(
            set(view),
            {"locked", "required", "all_locked", "agreed", "humans", "consented", "can_skip",
             "seconds_left", "skip_to"},
        )
        self.assertEqual(view["skip_to"], SKIP_TO_SECONDS)


if __name__ == "__main__":
    unittest.main()
