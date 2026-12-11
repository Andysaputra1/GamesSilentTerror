"""Aturan game diuji tanpa LLM/DB agar hasil deterministik dan cepat."""

import random
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, Header
from fastapi.testclient import TestClient
from app.controllers.rooms import router
from app.middleware.auth import require_authenticated_user
from app.sockets import chat
from tests.palsu.socket_palsu import socket_palsu
from app.game.match_engine import KOMPOSISI_PERAN, Match, label_unik, snapshot_berlabel
from app.config.skins import ALL_SKINS
from app.services.room_service import RoomService
from tests.palsu.bot_lobby import isi_kursi_bot


class EngineTests(unittest.TestCase):
    # FIXTURE: nama sama dengan role supaya setiap skenario mudah dibaca.
    def setUp(self):
        self.game = Match(
            ["hitman", "spy", "stalker", "civilian", "civilian2", "civilian3"],
            [],
            now=0,
            rng=random.Random(7),
        )
        for name, player in self.game.players.items():
            player.role = name if name in {"hitman", "spy", "stalker"} else "civilian"

    def night(self):
        self.game.phase = "night"
        self.game.actions.clear()

    def test_idle_match_keeps_running_without_a_round_limit(self):
        # Ronde 1: siang → malam (2 tick sampai siang ronde 2); ronde berikutnya siang → Tribunal → malam (3 tick).
        for _ in range(2 + 3 * 19):
            self.game.tick(self.game.deadline)
        self.assertEqual((self.game.round, self.game.phase, self.game.winner), (21, "day", None))
        self.assertTrue(all("role" not in p for p in self.game.snapshot("spy")["players"]))
        self.assertTrue(self.game.can_chat("spy"))
        self.assertIsNone(self.game.snapshot("spy")["result"])

    def test_execution_wins_even_after_many_rounds(self):
        self.game.round = 25
        self.game.phase = "tribunal"
        self.game.vote("spy", "hitman")
        self.game.vote("stalker", "hitman")
        self.game.tick(self.game.deadline)
        self.assertEqual(self.game.winner, "civilians")

    def test_role_distribution_and_size(self):
        for count in range(4, 11):
            game = Match([str(i) for i in range(count)], [])
            roles = [p.role for p in game.players.values()]
            hitman, spy, stalker = KOMPOSISI_PERAN[count]
            self.assertEqual(
                (roles.count("hitman"), roles.count("spy"), roles.count("stalker")),
                (hitman, spy, stalker),
            )
            self.assertEqual(roles.count("civilian"), count - hitman - spy - stalker)
            self.assertGreaterEqual(roles.count("civilian"), 1)
            # Komposisi publik sama untuk semua viewer; siapa pemegang role tetap rahasia.
            for viewer in game.players:
                self.assertEqual(
                    game.snapshot(viewer)["composition"],
                    {role: roles.count(role) for role in ("hitman", "spy", "stalker", "civilian")},
                )
        # Jumlah Hitman, Spy, dan Stalker tidak pernah menyusut saat pemain bertambah.
        for count in range(4, 10):
            smaller, larger = KOMPOSISI_PERAN[count], KOMPOSISI_PERAN[count + 1]
            self.assertTrue(all(a <= b for a, b in zip(smaller, larger)), count)
        for humans in [[], ["a"] * 4, list("abcdefghijk")]:
            with self.assertRaises(ValueError):
                Match(humans, [])

    # SKIN: pilihan akun dipakai bila belum diambil pemain lain; bentrokan diberi skin kosong.
    def test_skins_follow_preference_without_duplicates(self):
        game = Match(
            ["host", "tamu", "baru"],
            ["NOX", "ECHO"],
            skin_map={"host": "kiera", "tamu": "kiera", "baru": "dexter"},
        )
        skins = {name: p.skin_id for name, p in game.players.items()}
        # tamu kalah cepat dari host untuk kiera; NOX (arthur) dan ECHO (dexter) ikut bergeser.
        self.assertEqual(
            skins,
            {"host": "kiera", "tamu": "arthur", "baru": "dexter", "NOX": "eloise", "ECHO": "jenny"},
        )
        # Skin bersifat publik (bukan rahasia role) dan dikirim ke semua viewer.
        self.assertEqual({p["name"]: p["skin_id"] for p in game.snapshot("tamu")["players"]}, skins)
        # Lebih dari 6 peserta: semua skin terpakai, sisanya boleh kembar.
        crowded = Match(list("abcdefgh"), [])
        self.assertEqual({crowded.players[name].skin_id for name in "abcdef"}, set(ALL_SKINS))

    def test_four_player_mode_and_roster_based_timers(self):
        for count in range(4, 11):
            game = Match([str(i) for i in range(count)], [], now=0)
            self.assertEqual(game.durations["day"], count * 20)
            self.assertEqual(game.durations["night"], count * 5)
            self.assertEqual(game.deadline, count * 20)
            durations = dict(game.durations)
            next(iter(game.players.values())).hostage = True
            game.tick(game.deadline)
            self.assertEqual(game.durations, durations)
            self.assertEqual(game.deadline, count * 25)
            fast = Match(list(game.players), [], quick=True, now=0)
            self.assertTrue(all(fast.durations[p] < durations[p] for p in durations))
        rooms = RoomService()
        room = rooms.create("solo", capacity=4)
        isi_kursi_bot(rooms, room.code, "solo")
        self.assertEqual(len(rooms.bot_names(room)), 3)
        preview = rooms.snapshot(room)["phase_durations"]["standard"]
        rooms.start(room.code, "solo")
        self.assertEqual(len(room.match.players), 4)
        self.assertEqual(room.match.durations, preview)

    def test_tied_votes_continue_into_next_round_without_a_winner(self):
        self.game.tick(self.game.deadline)
        self.assertEqual((self.game.phase, self.game.round), ("night", 1))  # ronde 1 tanpa Tribunal
        self.game.tick(self.game.deadline)
        for round_number in range(2, 27):
            self.game.tick(self.game.deadline)
            self.assertEqual((self.game.phase, self.game.round), ("tribunal", round_number))
            self.game.vote("spy", "hitman")
            self.game.vote("hitman", "spy")
            self.game.tick(self.game.deadline)  # seri: waktu ditambah sekali
            self.assertEqual((self.game.phase, self.game.round), ("tribunal", round_number))
            self.game.tick(self.game.deadline)  # masih seri: tanpa eksekusi
            self.assertEqual((self.game.phase, self.game.round), ("night", round_number))
            self.game.tick(self.game.deadline)
            self.assertEqual((self.game.phase, self.game.round), ("day", round_number + 1))
            self.assertIsNone(self.game.winner)
            self.assertTrue(all(p.alive for p in self.game.players.values()))

    def test_blind_actions_and_guard_priority(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.act("spy", "guard", "civilian")
        self.assertFalse(self.game.players["civilian"].hostage)
        self.assertIsNone(self.game.snapshot("stalker")["me"]["action"])
        self.game.resolve_night()
        self.assertFalse(self.game.players["civilian"].hostage)
        self.assertEqual(self.game.players["spy"].last_guard, "civilian")

    # Hostage yang berhasil diumumkan ke semua pemain dan menempel di roster sampai akhir.
    def test_hostage_is_announced_to_everyone_and_stays_on_the_roster(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.assertEqual(
            self.game.events[-1],
            "Malam selesai. civilian disandera: tidak bisa chat, vote, atau memakai skill sampai "
            "permainan selesai.",
        )
        self.game.round, self.game.phase = 2, "day"
        for viewer in self.game.players:
            roster = {p["name"]: p for p in self.game.snapshot(viewer)["players"]}
            korban = roster.pop("civilian")
            self.assertEqual((korban["hostage"], korban["hostage_round"]), (True, 1))
            self.assertTrue(all("hostage" not in p for p in roster.values()))
        # Korban lama tidak bisa di-Gag atau disandera lagi.
        with self.assertRaisesRegex(ValueError, "sudah disandera"):
            self.game.act("hitman", "gag", "civilian")
        self.night()
        with self.assertRaisesRegex(ValueError, "sudah disandera"):
            self.game.act("hitman", "hostage", "civilian")

    # Hostage gagal (dijaga Guard) dan malam tanpa pilihan diumumkan sama; targetnya tidak dibuka.
    def test_failed_or_missing_hostage_announces_nobody(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.act("spy", "guard", "civilian")
        self.game.resolve_night()
        self.assertEqual(self.game.events[-1], "Malam selesai. Malam ini tidak ada yang disandera.")
        self.night()
        self.game.resolve_night()
        self.assertEqual(self.game.events[-1], "Malam selesai. Malam ini tidak ada yang disandera.")
        self.assertTrue(all("hostage" not in p for p in self.game.snapshot("stalker")["players"]))

    # Bot aturan tidak menarget korban Hostage (pasti warga, tidak bisa disandera lagi).
    def test_rule_bots_never_target_public_hostages(self):
        names = ["hitman", "spy", "stalker", "civilian", "civilian2", "civilian3"]
        for seed in range(10):
            game = Match([], names, now=0, rng=random.Random(seed))
            for name, player in game.players.items():
                player.role = name if name in {"hitman", "spy", "stalker"} else "civilian"
            for name in ("civilian", "civilian2"):
                game.players[name].hostage = True
            game.phase = "night"
            game.run_bots()
            game.phase = "tribunal"
            game.run_bots()
            pilihan = [a["target"] for a in game.actions.values()] + list(game.votes.values())
            self.assertTrue(pilihan, seed)
            self.assertFalse({"civilian", "civilian2"} & set(pilihan), seed)

    # Sejak 3 Nov 2026 Spy bebas menjaga siapa pun, termasuk target malam sebelumnya dan diri sendiri.
    def test_guard_may_repeat_the_same_target_and_self(self):
        for target in ("civilian", "spy"):
            self.game.round += 1
            self.night()
            self.game.act("spy", "guard", target)
            self.game.resolve_night()
            self.game.round += 1
            self.night()
            self.assertEqual(self.game.snapshot("spy")["me"]["last_guard"], target)
            self.game.act("spy", "guard", target)
            self.assertEqual(self.game.actions["spy"]["target"], target)

    # Guard berulang tetap melindungi target dari Hostage pada malam kedua.
    def test_repeated_guard_still_blocks_the_hostage(self):
        self.night()
        self.game.act("spy", "guard", "civilian")
        self.game.resolve_night()
        self.game.round = 2
        self.night()
        self.game.act("spy", "guard", "civilian")
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.assertFalse(self.game.players["civilian"].hostage)
        self.assertEqual(self.game.players["spy"].last_guard_round, 2)

    # Cadangan engine mengikuti aturan yang sama dengan manusia: Guard boleh ke target yang sama berturut-turut.
    def test_rule_bot_fallback_may_repeat_its_guard_target(self):
        names = ["hitman", "spy", "stalker", "civilian", "civilian2", "civilian3"]
        target = set()
        for seed in range(30):
            game = Match([], names, now=0, rng=random.Random(seed))
            for name, player in game.players.items():
                player.role = name if name in {"hitman", "spy", "stalker"} else "civilian"
            game.round, game.phase = 2, "night"
            game.players["spy"].last_guard, game.players["spy"].last_guard_round = "stalker", 1
            game.run_bots()
            target.add(game.actions["spy"]["target"])
        self.assertIn("stalker", target)

    def test_peek_private_and_cooldown(self):
        self.night()
        self.game.act("stalker", "peek", "hitman")
        self.assertEqual(self.game.snapshot("stalker")["me"]["intel"], [])
        self.game.resolve_night()
        self.assertEqual(self.game.snapshot("stalker")["me"]["intel"][0]["role"], "hitman")
        self.assertEqual(self.game.snapshot("spy")["me"]["intel"], [])
        self.game.round = 2
        self.game.actions.clear()
        with self.assertRaises(ValueError):
            self.game.act("stalker", "peek", "spy")
        self.game.round = 3
        self.game.act("stalker", "peek", "spy")

    def test_gag_blocks_chat_only_expires_and_skips_one_round(self):
        self.game.act("hitman", "gag", "civilian")
        self.assertFalse(self.game.can_chat("civilian"))
        with self.assertRaises(ValueError):
            self.game.act("hitman", "gag", "spy")
        self.game.phase = "tribunal"
        self.game.vote("civilian", "spy")
        self.game.vote("hitman", "civilian")
        self.game.tick(self.game.deadline)  # seri: waktu Tribunal ditambah, Gag masih berlaku
        self.assertFalse(self.game.can_chat("civilian"))
        self.game.tick(self.game.deadline)  # Tribunal → malam
        self.game.tick(self.game.deadline)  # malam → siang ronde 2: Gag berakhir
        self.assertEqual(self.game.round, 2)
        self.assertTrue(self.game.can_chat("civilian"))
        with self.assertRaises(ValueError):
            self.game.act("hitman", "gag", "civilian")
        self.game.round = 3
        self.game.act("hitman", "gag", "civilian")

    def test_hostage_silent_alive_permanent(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.game.phase = "tribunal"
        self.assertTrue(self.game.players["civilian"].alive)
        self.assertFalse(self.game.can_chat("civilian"))
        with self.assertRaises(ValueError):
            self.game.vote("civilian", "hitman")
        self.game.tick(self.game.deadline)
        self.assertFalse(self.game.can_chat("civilian"))
        # Korban Hostage publik untuk semua viewer; aksi dan vote orang lain tetap tidak dikirim.
        for viewer in self.game.players:
            snapshot = self.game.snapshot(viewer)
            for player in snapshot["players"]:
                sandera = {"hostage", "hostage_round"} if player["name"] == "civilian" else set()
                self.assertEqual(set(player), {"name", "label", "alive", "skin_id"} | sandera)
            self.assertIn("civilian disandera", " ".join(snapshot["events"]))
            self.assertNotIn("actions", snapshot)
            self.assertNotIn("votes", snapshot)

    def test_hostage_loses_every_action(self):
        self.night()
        self.game.act("hitman", "hostage", "spy")
        self.game.resolve_night()
        self.game.round = 2
        self.night()
        me = self.game.snapshot("spy")["me"]
        self.assertEqual((me["ability"], me["can_act"], me["can_chat"]), ("guard", False, False))
        with self.assertRaises(ValueError):
            self.game.act("spy", "guard", "civilian")

    def test_wrong_role_phase_target_and_duplicate_rejected(self):
        for name, ability, target in [
            ("spy", "gag", "civilian"),
            ("hitman", "hostage", "spy"),
            ("hitman", "gag", "hitman"),
            ("hitman", "gag", "unknown"),
        ]:
            with self.assertRaises(ValueError):
                self.game.act(name, ability, target)
        self.night()
        for ability in [None, "peek", "guard"]:
            with self.assertRaises(ValueError):
                self.game.act("civilian", ability, "hitman")
        self.game.act("hitman", "hostage", "spy")
        with self.assertRaises(ValueError):
            self.game.act("hitman", "hostage", "stalker")
        self.assertFalse(self.game.can_chat("hitman"))

    def test_vote_unique_tie_and_civilian_victory(self):
        self.game.phase = "tribunal"
        self.game.vote("civilian", "hitman")
        with self.assertRaises(ValueError):
            self.game.vote("civilian", "spy")
        self.game.vote("hitman", "civilian")
        self.game.resolve_votes()
        self.assertTrue(all(p.alive for p in self.game.players.values()))
        self.game.votes.clear()
        self.game.vote("spy", "hitman")
        self.game.vote("stalker", "hitman")
        self.game.vote("hitman", "civilian")
        self.game.resolve_votes()
        self.assertEqual(self.game.winner, "civilians")
        self.assertEqual(self.game.phase, "finished")
        self.assertTrue(all("role" in p for p in self.game.snapshot("spy")["players"]))
        self.assertFalse(self.game.can_chat("spy"))

    def test_hitman_victory_when_remaining_citizens_hostage(self):
        self.game.players["civilian2"].alive = False
        self.game.players["civilian3"].alive = False
        self.game.players["spy"].alive = False
        self.game.players["stalker"].hostage = True
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.assertEqual(self.game.winner, "hitman")

    def test_timer_and_bots_complete_games_without_browser(self):
        for seed in range(30):
            game = Match([], list("abcdef"), now=0, quick=True, rng=random.Random(seed))
            game.tick(1)
            self.assertFalse(game.bot_day_done)
            phases = set()
            for _ in range(300):
                phases.add(game.phase)
                if game.winner:
                    break
                game.tick(game.deadline)
            self.assertIsNotNone(game.winner, f"seed={seed}")
            self.assertTrue({"day", "night", "tribunal"} <= phases)


class SyndicateTests(unittest.TestCase):
    # FIXTURE: 10 pemain (3 Hitman, 2 Spy, 1 Stalker, 4 Civilian); nama = role agar skenario mudah dibaca.
    NAMES = ["hitman", "hitman2", "hitman3", "spy", "spy2", "stalker"] + [
        "civilian",
        "civilian2",
        "civilian3",
        "civilian4",
    ]

    def setUp(self, bots=False):
        self.game = Match(
            [] if bots else self.NAMES, self.NAMES if bots else [], now=0, rng=random.Random(3)
        )
        for name, player in self.game.players.items():
            player.role = name.rstrip("234")
        self.game.npc_decisions = set()

    def night(self):
        self.game.phase = "night"
        self.game.actions.clear()

    def test_one_hostage_per_night_follows_most_chosen_target(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.act("hitman2", "hostage", "civilian2")
        self.game.act("hitman3", "hostage", "civilian2")
        self.game.resolve_night()
        self.assertTrue(self.game.players["civilian2"].hostage)
        self.assertFalse(self.game.players["civilian"].hostage)

    def test_hostage_tie_keeps_earliest_choice_and_any_spy_guard_blocks_it(self):
        self.night()
        self.game.act("hitman2", "hostage", "civilian3")
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.assertTrue(self.game.players["civilian3"].hostage)
        self.assertFalse(self.game.players["civilian"].hostage)
        self.game.round = 2
        self.night()
        self.game.act("hitman", "hostage", "civilian4")
        self.game.act("spy2", "guard", "civilian4")
        self.game.resolve_night()
        self.assertFalse(self.game.players["civilian4"].hostage)

    def test_hostage_results_per_night_are_private_to_the_syndicate(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()
        self.game.round = 2
        self.night()
        self.game.act("hitman2", "hostage", "civilian4")
        self.game.act("spy", "guard", "civilian4")
        self.game.resolve_night()
        hasil = [
            {"round": 1, "name": "civilian", "success": True},
            {"round": 2, "name": "civilian4", "success": False},
        ]
        self.game.phase = "day"
        for hitman in ("hitman", "hitman2", "hitman3"):
            self.assertEqual(self.game.snapshot(hitman)["me"]["syndicate_hostages"], hasil)
        for viewer in ("spy", "stalker", "civilian", "civilian4"):
            self.assertEqual(self.game.snapshot(viewer)["me"]["syndicate_hostages"], [])
        # Malam tanpa pilihan Hostage tidak menambah catatan.
        self.game.round = 3
        self.night()
        self.game.resolve_night()
        self.assertEqual(len(self.game.syndicate_log), 2)

    def test_syndicate_cannot_hostage_or_gag_allies_but_may_vote_them(self):
        for phase, ability in (("day", "gag"), ("night", "hostage")):
            self.game.phase = phase
            with self.assertRaisesRegex(ValueError, "rekan Syndicate"):
                self.game.act("hitman", ability, "hitman2")
        self.game.phase = "tribunal"
        self.game.vote("hitman", "hitman2")
        self.assertEqual(self.game.votes["hitman"], "hitman2")

    def test_vote_can_be_cancelled_and_recast_during_tribunal(self):
        self.game.phase = "tribunal"
        self.game.vote("civilian", "spy")
        me = self.game.snapshot("civilian")["me"]
        self.assertEqual((me["can_vote"], me["can_cancel_vote"], me["vote"]), (False, True, "spy"))
        self.game.cancel_vote("civilian")
        me = self.game.snapshot("civilian")["me"]
        self.assertEqual((me["can_vote"], me["can_cancel_vote"], me["vote"]), (True, False, None))
        self.game.vote("civilian", "hitman")
        self.game.vote("civilian2", "hitman")
        self.game.resolve_votes()
        self.assertFalse(self.game.players["hitman"].alive)
        self.assertTrue(self.game.players["spy"].alive)

    def test_cancel_vote_needs_own_vote_in_tribunal_and_a_voice(self):
        self.game.phase = "tribunal"
        with self.assertRaisesRegex(ValueError, "Tidak ada suara"):
            self.game.cancel_vote("civilian")
        self.game.vote("civilian", "spy")
        self.game.phase = "day"
        with self.assertRaisesRegex(ValueError, "Tidak ada suara"):
            self.game.cancel_vote("civilian")
        self.game.phase = "tribunal"
        self.game.players["civilian"].hostage = True
        with self.assertRaisesRegex(ValueError, "Tidak ada suara"):
            self.game.cancel_vote("civilian")
        self.assertFalse(self.game.snapshot("civilian")["me"]["can_cancel_vote"])

    # Aksi malam bisa ditarik lalu dipilih ulang; yang diresolusikan pilihan saat malam habis.
    def test_night_action_can_be_cancelled_and_rechosen(self):
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.act("spy", "guard", "civilian")
        me = self.game.snapshot("hitman")["me"]
        self.assertEqual((me["can_act"], me["can_cancel_action"]), (False, True))
        self.assertEqual(me["action"], {"ability": "hostage", "target": "civilian"})
        with self.assertRaisesRegex(ValueError, "sudah dikunci"):
            self.game.act("hitman", "hostage", "civilian2")
        self.game.cancel_action("hitman")
        me = self.game.snapshot("hitman")["me"]
        self.assertEqual((me["can_act"], me["can_cancel_action"], me["action"]), (True, False, None))
        self.assertEqual(self.game.snapshot("hitman2")["me"]["ally_actions"], [])
        self.game.act("hitman", "hostage", "civilian2")
        self.game.resolve_night()
        self.assertTrue(self.game.players["civilian2"].hostage)
        self.assertFalse(self.game.players["civilian"].hostage)

    def test_cancel_action_needs_own_night_action_and_no_hostage(self):
        self.night()
        with self.assertRaisesRegex(ValueError, "Tidak ada aksi malam"):
            self.game.cancel_action("spy")
        self.game.act("spy", "guard", "civilian")
        self.game.players["spy"].hostage = True
        with self.assertRaisesRegex(ValueError, "Tidak ada aksi malam"):
            self.game.cancel_action("spy")
        self.assertFalse(self.game.snapshot("spy")["me"]["can_cancel_action"])
        # Gag Order langsung berlaku, jadi tidak ada yang bisa dibatalkan di siang hari.
        self.game.phase = "day"
        self.game.act("hitman", "gag", "civilian")
        with self.assertRaisesRegex(ValueError, "Tidak ada aksi malam"):
            self.game.cancel_action("hitman")

    def test_gag_order_is_shared_by_the_syndicate(self):
        self.game.act("hitman", "gag", "civilian")
        with self.assertRaises(ValueError):
            self.game.act("hitman2", "gag", "spy")
        ally = self.game.snapshot("hitman2")["me"]
        self.assertEqual((ally["can_act"], ally["next_gag"]), (False, 3))
        # Warga tidak boleh tahu dari snapshot bahwa Gag sudah dipakai.
        self.assertEqual(self.game.snapshot("spy")["me"]["next_gag"], 1)
        self.game.round = 2
        with self.assertRaises(ValueError):
            self.game.act("hitman3", "gag", "spy")
        self.game.round = 3
        self.game.act("hitman3", "gag", "spy")
        self.assertTrue(self.game.players["spy"].gagged)

    # Target Gag terlihat oleh seluruh Syndicate (juga setelah refresh), tidak oleh warga.
    def test_gag_target_is_visible_to_the_syndicate_only(self):
        self.game.act("hitman", "gag", "civilian")
        for hitman in ("hitman", "hitman2"):
            self.assertEqual(self.game.snapshot(hitman)["me"]["ally_gags"], ["civilian"])
        self.assertEqual(self.game.snapshot("spy")["me"]["ally_gags"], [])
        self.assertTrue(self.game.snapshot("civilian")["me"]["gagged"])

    def test_allies_and_their_hostage_choices_are_private_to_the_syndicate(self):
        self.night()
        self.game.act("hitman", "hostage", "stalker")
        me = self.game.snapshot("hitman2")["me"]
        self.assertEqual(me["allies"], ["hitman", "hitman3"])
        self.assertEqual(me["ally_actions"], [{"name": "hitman", "target": "stalker"}])
        self.assertEqual(self.game.snapshot("hitman")["me"]["ally_actions"], [])
        # Pilihan berbeda: korban tim tetap satu (seri → yang dipilih paling awal), sama bagi semua Hitman.
        self.game.act("hitman2", "hostage", "spy")
        for hitman in ("hitman", "hitman2", "hitman3"):
            self.assertEqual(self.game.snapshot(hitman)["me"]["syndicate_target"], "stalker")
        for viewer in ("spy", "stalker", "civilian"):
            snapshot = self.game.snapshot(viewer)
            self.assertEqual((snapshot["me"]["allies"], snapshot["me"]["ally_actions"]), ([], []))
            self.assertIsNone(snapshot["me"]["syndicate_target"])
            self.assertNotIn("hitman", " ".join(snapshot["events"]))
        self.game.players["hitman3"].alive = False
        self.game.phase = "day"
        me = self.game.snapshot("hitman")["me"]
        self.assertEqual((me["allies"], me["ally_actions"]), (["hitman2", "hitman3"], []))

    def test_hitman_count_is_public_and_announced_after_each_execution(self):
        def remaining():
            counts = {self.game.snapshot(name)["hitman_remaining"] for name in self.game.players}
            self.assertEqual(len(counts), 1)  # sama untuk semua viewer, termasuk Hitman
            return counts.pop()

        self.assertEqual(remaining(), 3)
        self.night()
        self.game.act("hitman", "hostage", "civilian")
        self.game.resolve_night()  # Hostage tidak mengubah hitungan: hanya eksekusi yang mengubahnya.
        self.assertEqual(remaining(), 3)
        for executed, expected in (("civilian2", 3), ("hitman2", 2)):
            self.game.phase = "tribunal"
            self.game.votes = {"spy": executed, "stalker": executed}  # minimal 2 suara
            self.game.resolve_votes()
            self.assertEqual(
                self.game.events[-1],
                f"Tribunal mengeksekusi {executed}. Hitman tersisa: {expected}. "
                "Role tetap dirahasiakan sampai permainan selesai.",
            )
            for phase in ("day", "night", "tribunal"):
                self.game.phase = phase
                self.assertEqual(remaining(), expected)
            # Role korban tetap rahasia; roster lawan tetap nama, status hidup, dan Hostage (publik).
            view = self.game.snapshot("spy")
            self.assertTrue(
                all(
                    set(p) - {"hostage", "hostage_round"} == {"name", "label", "alive", "skin_id"}
                    for p in view["players"]
                )
            )

    def test_hitman_count_is_available_during_preparation(self):
        game = Match([], self.NAMES, now=0, rng=random.Random(3), preparing=True)
        for name, player in game.players.items():
            player.role = name.rstrip("234")
        view = game.snapshot("civilian")
        self.assertEqual((view["phase"], view["hitman_remaining"]), ("preparing", 3))

    def test_single_hitman_room_does_not_announce_hitman_count(self):
        game = Match(["hitman", "spy", "stalker", "civilian", "civilian2", "civilian3"], [], now=0)
        for name, player in game.players.items():
            player.role = name if name in {"hitman", "spy", "stalker"} else "civilian"
        self.assertIsNone(game.snapshot("spy")["hitman_remaining"])
        game.phase = "tribunal"
        game.vote("spy", "civilian")
        game.vote("stalker", "civilian")
        game.resolve_votes()
        self.assertEqual(
            game.events[-1],
            "Tribunal mengeksekusi civilian. Role tetap dirahasiakan sampai permainan selesai.",
        )
        self.assertIsNone(game.snapshot("hitman")["hitman_remaining"])

    def test_last_hitman_execution_does_not_promise_secret_roles(self):
        self.game.players["hitman2"].alive = False
        self.game.players["hitman3"].alive = False
        self.game.phase = "tribunal"
        self.game.votes = {"spy": "hitman", "stalker": "hitman"}
        self.game.resolve_votes()
        # Permainan langsung selesai dan semua role dibuka, jadi tidak ada kalimat "dirahasiakan".
        self.assertEqual(self.game.events[-2], "Tribunal mengeksekusi hitman. Hitman tersisa: 0.")
        self.assertEqual(self.game.winner, "civilians")

    def test_game_continues_until_every_hitman_is_executed(self):
        self.game.phase = "tribunal"
        self.game.vote("spy", "hitman")
        self.game.vote("stalker", "hitman")
        self.game.tick(self.game.deadline)
        self.assertIsNone(self.game.winner)
        self.game.players["hitman2"].alive = False
        self.game.players["hitman3"].alive = False
        self.game.check_winner()
        self.assertEqual(self.game.winner_reason, "hitman_executed")
        self.assertIn("Semua Hitman dieksekusi", self.game.events[-1])
        for name, player in self.game.players.items():
            expected = "lost" if player.role == "hitman" else "won"
            self.assertEqual(self.game.result(name)["outcome"], expected)

    def test_syndicate_wins_when_free_citizens_no_longer_outnumber_living_hitmen(self):
        for name in ("spy", "spy2", "stalker"):
            self.game.players[name].hostage = True
        self.game.check_winner()
        self.assertIsNone(self.game.winner)  # Empat warga bebas masih melampaui tiga Hitman.
        self.game.players["hitman3"].alive = False
        self.game.players["civilian4"].alive = False
        self.game.check_winner()
        self.assertIsNone(self.game.winner)  # Tiga warga bebas melawan dua Hitman hidup.
        self.game.players["civilian3"].hostage = True
        self.game.check_winner()
        self.assertEqual((self.game.winner, self.game.winner_reason), ("hitman", "vote_control"))
        self.assertEqual(self.game.result("hitman")["civilians_voters"], 2)

    def test_rule_bots_follow_ally_hostage_target_and_never_target_allies(self):
        for seed in range(20):
            self.setUp(bots=True)
            self.game.rng = random.Random(seed)
            self.night()
            self.game.npc_decisions.add((1, "night", "hitman"))
            self.game.act("hitman", "hostage", "civilian2")
            self.game.run_bots()
            chosen = {
                self.game.actions[name]["target"] for name in ("hitman", "hitman2", "hitman3")
            }
            self.assertEqual(chosen, {"civilian2"}, seed)
            self.game.phase = "day"
            self.game.bot_day_done = False
            self.game.run_bots()
            gagged = [name for name, p in self.game.players.items() if p.gagged]
            self.assertEqual(len(gagged), 1)
            self.assertNotIn(self.game.players[gagged[0]].role, {"hitman"})

    def test_rule_bots_finish_every_room_size(self):
        for count in range(4, 11):
            for seed in range(10):
                game = Match([], self.NAMES[:count], now=0, quick=True, rng=random.Random(seed))
                for _ in range(300):
                    if game.winner:
                        break
                    game.tick(game.deadline)
                self.assertIsNotNone(game.winner, (count, seed))


class RoomGameTests(unittest.TestCase):
    def setUp(self):
        self.rooms = RoomService()
        self.room = self.rooms.create("alice")
        isi_kursi_bot(self.rooms, self.room.code, "alice")

    # Room 10 kursi: bot paling banyak 5; manusia baru mengambil kursi bot hanya saat kursi sudah penuh.
    def test_room_options_capacity_and_bot_replacement(self):
        room = self.rooms.create("host", capacity=10)
        isi_kursi_bot(self.rooms, room.code, "host")
        self.assertEqual(self.rooms.bot_names(room), ["NOX", "ECHO", "VEIL", "RAVEN", "ASH"])
        for i in range(4):
            self.rooms.join(room.code, f"guest{i}")
        self.assertEqual(len(self.rooms.bot_names(room)), 5)
        for i in range(4, 9):
            self.rooms.join(room.code, f"guest{i}")
        self.assertEqual(self.rooms.bot_names(room), [])
        with self.assertRaises(ValueError):
            self.rooms.join(room.code, "overflow")
        self.rooms.start(room.code, "host")
        self.assertEqual(len(room.match.players), 10)
        self.assertNotIn("max_rounds", self.rooms.snapshot(room))

    def test_create_api_validates_gdd_options(self):
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[require_authenticated_user] = lambda: SimpleNamespace(
            username="host"
        )
        with (
            patch("app.controllers.rooms.room_service", self.rooms),
            patch("app.services.room_service.PersistenceService"),
            TestClient(app) as client,
        ):
            for body in [{"capacity": 3}, {"capacity": 11}]:
                self.assertEqual(client.post("/api/rooms", json=body).status_code, 422)
            response = client.post("/api/rooms", json={"capacity": 9, "max_rounds": 6})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["capacity"], 9)
            # Payload frontend lama boleh diterima, tetapi tidak menetapkan batas ronde.
            self.assertNotIn("max_rounds", response.json())

    def test_bot_fill_host_start_rejoin_and_roster_lock(self):
        self.assertEqual(len(self.rooms.snapshot(self.room)["bots"]), 5)
        self.rooms.join(self.room.code, "bob")
        self.assertEqual(len(self.rooms.snapshot(self.room)["bots"]), 4)
        with self.assertRaises(ValueError):
            self.rooms.start(self.room.code, "bob")
        self.rooms.start(self.room.code, "alice")
        self.rooms.join(self.room.code, "bob")
        # Keluar saat pertandingan aktif kini diizinkan (tereliminasi); lihat test_leave_match.py.
        for operation in [
            lambda: self.rooms.join(self.room.code, "outsider"),
            lambda: self.rooms.ubah_bot(self.room.code, "alice", "kurangi"),
            lambda: self.rooms.start(self.room.code, "alice"),
        ]:
            with self.assertRaises(ValueError):
                operation()
        self.assertEqual(
            self.rooms.state(self.room.code, "alice")["game"]["me"]["role"],
            self.room.match.players["alice"].role,
        )

    def test_stale_phase_and_nonmember(self):
        self.rooms.start(self.room.code, "alice")
        with self.assertRaises(ValueError):
            self.rooms.play(
                self.room.code,
                "alice",
                match_id="old",
                round_number=1,
                phase="day",
                target="NOX",
                ability="gag",
            )
        with self.assertRaisesRegex(ValueError, "Fase sudah berubah"):
            self.rooms.cancel_vote(
                self.room.code, "alice", match_id="old", round_number=1, phase="tribunal"
            )
        with self.assertRaisesRegex(ValueError, "Fase sudah berubah"):
            self.rooms.cancel_action(
                self.room.code, "alice", match_id="old", round_number=1, phase="night"
            )
        with self.assertRaises(ValueError):
            self.rooms.state(self.room.code, "outsider")

    def test_leave_transfers_owner_and_cleans_empty_room(self):
        self.rooms.join(self.room.code, "bob")
        self.rooms.leave(self.room.code, "alice")
        self.assertEqual(self.room.owner, "bob")
        self.rooms.leave(self.room.code, "bob")
        self.assertNotIn(self.room.code, self.rooms.rooms)

    # HTTP integration dengan identitas fixture; otorisasi room tetap service sungguhan.
    def test_http_membership_checker_and_play_validation(self):
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[require_authenticated_user] = lambda x_user=Header(
            "alice"
        ): SimpleNamespace(username=x_user)
        with patch("app.controllers.rooms.room_service", self.rooms), TestClient(app) as client:
            base = "/api/rooms/" + self.room.code
            self.assertEqual(
                client.post(
                    base + "/start", json={"quick": True}, headers={"x-user": "outsider"}
                ).status_code,
                400,
            )
            self.assertEqual(client.post(base + "/start", json={"quick": True}).status_code, 200)
            response = client.get(base + "/game")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(response.json()["game"]["players"]), 6)
            self.assertEqual(
                client.get(base + "/game", headers={"x-user": "outsider"}).status_code, 400
            )
            self.assertEqual(client.post(base + "/play", json={"ability": "kill"}).status_code, 422)
            self.room.match.players[
                next(n for n, p in self.room.match.players.items() if p.role == "hitman")
            ].alive = False
            self.room.match.check_winner()


class SocketGameTests(unittest.IsolatedAsyncioTestCase):
    async def test_revoked_socket_token_cannot_send(self):
        from app.services.auth_service import SessionValidationError

        sambungan = {"sid": {"username": "alice", "token": "revoked-test-token"}}
        with socket_palsu(RoomService(), sambungan, SessionValidationError()) as sio:
            await chat.send_chat("sid", {"username": "alice", "message": "halo"})
        self.assertEqual(sio.emit.call_args.args[0], "system_alert")
        self.assertIn("login", sio.emit.call_args.args[1]["msg"])

    async def test_night_hostage_gag_malformed_and_spoof_never_echo(self):
        rooms = RoomService()
        room = rooms.create("alice")
        isi_kursi_bot(rooms, room.code, "alice")
        rooms.start(room.code, "alice")
        sambungan = {"sid": {"username": "alice", "token": "alice", "room": room.code}}
        with (
            socket_palsu(rooms, sambungan) as sio,
            patch("app.services.chat_service.PersistenceService"),
        ):
            for data in [
                None,
                [],
                {"username": "alice", "message": {}},
                {"username": "NOX", "message": "spoof"},
            ]:
                await chat.send_chat("sid", data)
            room.match.phase = "night"
            await chat.send_chat("sid", {"username": "alice", "message": "night"})
            room.match.phase = "day"
            room.match.players["alice"].gagged = True
            await chat.send_chat("sid", {"username": "alice", "message": "gag"})
            room.match.players["alice"].gagged = False
            room.match.players["alice"].hostage = True
            await chat.send_chat("sid", {"username": "alice", "message": "hostage"})
        self.assertFalse(any(c.args[0] == "receive_chat" for c in sio.emit.call_args_list))
        self.assertEqual(room.match.messages, [])


class ChatOrderTests(unittest.TestCase):
    # Chat yang terbaca bot dalam satu langkah harus tetap kronologis (audit AI 1 Okt: ID UUID mengacak urutan).
    def test_bot_memory_keeps_chat_order_within_one_snapshot(self):
        from app.bot import ingatan as ingatan_bot
        from app.bot.nlu import baca_chat_baru

        class NLUTiruan:
            ambang = 0.0

            def intent(self, teks, daftar=()):
                return "offend", 0.99

            def target(self, pengirim, teks, konteks, daftar, label):
                return [{"pemain": p, "relasi": "offend", "prob": 0.99}
                        for p in daftar if p != pengirim and p in teks]  # fmt: skip

        for _ in range(20):
            match = Match(["Andi", "Budi", "Citra", "Dodi"], [])
            match.add_message("Andi", "Aku curiga sama Budi")
            match.add_message("Budi", "Justru Citra yang aneh")
            ingatan = ingatan_bot.Ingatan("Dodi")
            view = ingatan.sinkron_snapshot(match.snapshot("Dodi"), match.deadline - 60)
            baca_chat_baru(NLUTiruan(), ingatan, [p["nama"] for p in view["pemain"]], 0)
            tabel, _ = ingatan_bot.hitung_bukti(ingatan, view)
            budi = tabel[tabel["pemain"] == "Budi"].iloc[0]
            self.assertEqual(budi["alihkan_tuduhan"], 1.0)  # dituduh lalu hanya menuduh pihak ketiga


class ChatTimeTests(unittest.TestCase):
    # Waktu chat dari server; simulasi berjam buatan mengirim sendiri waktunya.
    def test_message_records_server_time_or_the_given_clock(self):
        match = Match(["Andi", "Budi", "Citra", "Dodi"], [])
        sebelum = time.time()
        pesan = match.add_message("Andi", "Halo.")
        self.assertTrue(sebelum <= pesan["time"] <= time.time())
        self.assertEqual(match.add_message("Budi", "Hai.", now=12.5)["time"], 12.5)
        self.assertEqual(match.snapshot("Citra")["messages"][1]["time"], 12.5)

    def test_bot_reads_server_time_and_keeps_order_on_equal_times(self):
        from app.bot import ingatan as ingatan_bot

        match = Match(["Andi", "Budi", "Citra", "Dodi"], [], now=0.0)
        match.add_message("Andi", "Halo.", now=5.0)
        match.add_message("Budi", "Hai.", now=5.0)
        ingatan = ingatan_bot.Ingatan("Dodi")
        ingatan.sinkron_snapshot(match.snapshot("Dodi"), 30.0)
        self.assertEqual([c["waktu"] for c in ingatan.chat], [5.0, 5.0])
        self.assertEqual([c["pengirim"] for c in ingatan_bot._chat_urut(ingatan)], ["Andi", "Budi"])


class DisplayNameTests(unittest.TestCase):
    # Nama tampilan dipakai di layar dan oleh bot; username tetap ID engine.
    def test_labels_are_unique_and_never_copy_a_bot_name(self):
        labels = label_unik(
            {
                "andy88": "Andy Saputra",
                "andy99": "andy saputra",
                "budi": "Budi",
                "x": " ",
                "nox1": "NOX",
            },
            ["NOX", "ECHO"],
        )
        self.assertEqual(labels["budi"], "Budi")
        self.assertEqual(
            labels["andy88"], "Andy Saputra (andy88)"
        )  # bentrok beda huruf besar/kecil
        self.assertEqual(labels["andy99"], "andy saputra (andy99)")
        self.assertEqual(labels["x"], "x")  # nama tampilan kosong → username
        self.assertEqual(labels["nox1"], "NOX (nox1)")  # tidak boleh menyamar jadi bot
        self.assertEqual((labels["NOX"], labels["ECHO"]), ("NOX", "ECHO"))

    # Nama tampilan yang sama persis dengan label berpenanda pemain lain tidak membuat label kembar; username yang
    # hanya beda huruf besar/kecil diberi nomor.
    def test_display_name_copying_a_marked_label_stays_unique(self):
        labels = label_unik(
            {"alice": "NOX", "bob": "NOX (alice)", "carol": "nox (ALICE)"}, ["NOX", "ECHO"]
        )
        self.assertEqual(labels["alice"], "NOX (alice)")
        self.assertEqual(labels["bob"], "NOX (alice) (bob)")
        self.assertEqual(labels["carol"], "nox (ALICE) (carol)")
        self.assertEqual(len({label.casefold() for label in labels.values()}), len(labels))
        kembar = label_unik({"Ab": "X", "ab": "X"})
        self.assertEqual(kembar, {"Ab": "X (Ab) 2", "ab": "X (ab) 3"})

    def test_bot_snapshot_uses_labels_and_targets_map_back(self):
        labels = {"andy88": "Andy Saputra", "budi": "Budi", "citra": "Citra", "NOX": "NOX"}
        match = Match(["andy88", "budi", "citra"], ["NOX"], labels=labels)
        match.add_message("andy88", "Aku curiga sama Budi")
        bot = snapshot_berlabel(match.snapshot("NOX"), match.labels)
        self.assertEqual(
            {p["name"] for p in bot["players"]}, {"Andy Saputra", "Budi", "Citra", "NOX"}
        )
        self.assertEqual(bot["messages"][0]["sender"], "Andy Saputra")
        self.assertEqual(
            match.snapshot("NOX")["players"][0]["name"], "andy88"
        )  # snapshot asli tidak berubah
        self.assertEqual(match.username("Andy Saputra"), "andy88")
        match.phase = "tribunal"
        match.vote("NOX", match.username("Budi"))
        self.assertEqual(match.votes["NOX"], "budi")
        match.vote("andy88", "budi")  # eksekusi butuh minimal 2 suara
        match.resolve_votes()
        self.assertTrue(any(e.startswith("Tribunal mengeksekusi Budi.") for e in match.events))

    def test_snapshot_hides_bot_method(self):
        match = Match(["alice", "budi", "citra"], ["NOX", "ECHO"])
        self.assertTrue(all("metode" not in p for p in match.snapshot("alice")["players"]))
