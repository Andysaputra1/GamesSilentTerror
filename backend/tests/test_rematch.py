"""Main lagi: room yang pertandingannya selesai dibuka lagi dengan kode, host, anggota, dan jumlah bot yang sama."""

import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, Header
from fastapi.testclient import TestClient

import tests.test_survey as survei_tes
from app.controllers.rooms import router
from app.middleware.auth import require_authenticated_user
from app.services.room_service import RoomService
from app.services.survey_service import SurveyService
from tests.palsu.bot_lobby import isi_kursi_bot


class RematchTests(unittest.TestCase):
    def setUp(self):
        # Profil akun dan arsip survei memakai tiruan: tes tidak bergantung pada database.
        self.enterContext(
            patch("app.services.room_service.auth_queries.account_profiles", return_value=[])
        )
        self.rooms = RoomService()
        self.room = self.rooms.create("alice")
        self.code = self.room.code
        self.rooms.join(self.code, "bob")
        isi_kursi_bot(self.rooms, self.code, "alice")
        self.rooms.start(self.code, "alice")
        self.match = self.room.match
        self.match.begin()
        self.fake = survei_tes.FakeQueries()
        self.survei = SurveyService()
        self.enterContext(patch("app.services.survey_service.survey_service", self.survei))
        self.enterContext(patch("app.services.survey_service.room_service", self.rooms))
        self.enterContext(patch("app.services.survey_service.queries", self.fake))
        self.enterContext(patch("app.services.survey_service.jalankan_transaksi",
                                side_effect=lambda operation: operation(None)))  # fmt: skip
        langsung = lambda target, args, daemon: SimpleNamespace(
            start=lambda: target(*args)
        )  # noqa: E731
        # Hanya nama `threading` di room_service yang diganti: TestClient tetap memakai thread sungguhan.
        self.enterContext(
            patch(
                "app.services.room_service.threading",
                SimpleNamespace(Thread=langsung, RLock=threading.RLock),
            )
        )

    def selesaikan(self):
        self.match.finish("civilians", "hitman_executed", "Tes.")

    def test_running_match_cannot_be_reopened(self):
        with self.assertRaises(ValueError):
            self.rooms.rematch(self.code, "bob")
        self.assertIs(self.room.match, self.match)

    def test_rematch_reopens_the_same_room_with_host_members_and_bots(self):
        bot_sebelum = len(self.match.players) - 2
        self.selesaikan()
        room = self.rooms.rematch(self.code, "bob")
        self.assertIs(room, self.room)
        snapshot = self.rooms.snapshot(room)
        self.assertEqual(
            (snapshot["code"], snapshot["owner"], snapshot["phase"]), (self.code, "alice", "lobby")
        )
        self.assertEqual([m["name"] for m in snapshot["members"]], ["alice", "bob"])
        self.assertEqual(snapshot["bot_count"], bot_sebelum)
        self.assertEqual(snapshot["away"], ["alice"])  # bob yang menekan Main lagi
        # Peserta manusia pertandingan lama tetap dicatat untuk survei.
        self.assertEqual(sorted(p["username"] for p in self.fake.participants), ["alice", "bob"])

    def test_result_screen_still_reads_the_finished_match_after_reopen(self):
        self.selesaikan()
        self.rooms.rematch(self.code, "bob")
        view = self.rooms.state(self.code, "alice")
        self.assertEqual((view["game"]["id"], view["game"]["winner"]), (self.match.id, "civilians"))
        self.assertEqual(view["room"]["phase"], "lobby")

    def test_second_click_and_lobby_visit_mark_members_as_back(self):
        self.selesaikan()
        self.rooms.rematch(self.code, "bob")
        self.rooms.rematch(self.code, "bob")  # klik ulang: tidak mengubah apa pun
        self.assertEqual(self.room.belum_kembali, {"alice"})
        self.rooms.lihat_lobby(self.code, "alice")
        self.assertEqual(self.room.belum_kembali, set())

    def test_start_leaves_out_members_still_on_the_result_screen(self):
        self.selesaikan()
        self.rooms.rematch(self.code, "alice")
        self.rooms.start(self.code, "alice")
        baru = self.room.match
        self.assertNotEqual(baru.id, self.match.id)
        self.assertNotIn("bob", baru.players)
        self.assertEqual(self.room.members, ["alice"])
        self.assertIsNone(self.room.match_lalu)
        # Bob tidak ditarik ke pertandingan baru; survei pertandingan lamanya tetap bisa dikirim.
        with self.assertRaises(ValueError):
            self.rooms.state(self.code, "bob")
        status = self.survei.status(self.code, "bob", self.match.id)
        self.assertEqual((status["match_id"], status["submitted"]), (self.match.id, False))

    def test_member_in_the_reopened_lobby_can_still_answer_the_previous_survey(self):
        self.selesaikan()
        self.rooms.rematch(self.code, "alice")
        status = self.survei.status(self.code, "alice")
        self.assertEqual(status["match_id"], self.match.id)
        jawaban = [{"question_id": 1, "value": 5}, {"question_id": 2, "value": 7},
                   {"question_id": 3, "text": "Fuzzy"}, {"question_id": 4, "text": "Seru!"}]  # fmt: skip
        self.survei.submit(self.code, "alice", self.match.id, jawaban)
        self.assertEqual(self.fake.answers[0]["match_id"], self.match.id)

    def test_member_who_has_not_come_back_is_free_to_start_another_room(self):
        self.selesaikan()
        self.rooms.rematch(self.code, "bob")
        self.assertIsNone(self.rooms.snapshot_room_saat_ini("alice"))
        lain = self.rooms.create("alice")
        self.assertNotEqual(lain.code, self.code)
        self.assertEqual(self.room.members, ["bob"])
        self.assertEqual(self.room.owner, "bob")

    def test_http_rematch_returns_the_lobby_snapshot(self):
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[require_authenticated_user] = lambda x_user=Header(
            "alice"
        ): SimpleNamespace(username=x_user)
        base = f"/api/rooms/{self.code}"
        with patch("app.controllers.rooms.room_service", self.rooms), TestClient(app) as client:
            belum = client.post(base + "/rematch", headers={"x-user": "alice"})
            self.assertEqual(belum.status_code, 400)
            self.selesaikan()
            dibuka = client.post(base + "/rematch", headers={"x-user": "alice"}).json()
            self.assertEqual((dibuka["phase"], dibuka["away"]), ("lobby", ["bob"]))
            lobby = client.get(base, headers={"x-user": "bob"}).json()
            self.assertEqual(lobby["away"], [])


if __name__ == "__main__":
    unittest.main()
