"""Survei akhir pertandingan: pertanyaan, skala, dan arti skala diatur dari database/panel."""

from __future__ import annotations

import json
import logging
import re
import threading
import time

from sqlalchemy.exc import IntegrityError

from app.models import auth_queries
from app.models import survey_queries as queries
from app.config.database import PersistenceError, jalankan_transaksi
from app.services.room_service import room_service

logger = logging.getLogger("shadow_heist.survey")

JENIS = {"stars", "scale", "choice", "text"}
# Jenis pertanyaan yang dijawab dengan angka pada skala.
JENIS_BERSKALA = {"stars", "scale"}
NILAI_SKALA_MAKS = 10
PANJANG_TEKS = 1000
# Jarak position antarpertanyaan: pertanyaan baru = terbesar + jarak, susunan ulang = 10, 20, 30, …
JARAK_URUTAN = 10
# Pilihan ini membuka isian bebas; tetap disimpan di value_text agar snapshot dan CSV utuh.
PILIHAN_LAINNYA = "Lainnya"
AWAL_JAWABAN_LAINNYA = f"{PILIHAN_LAINNYA}:"
# Pemain yang sudah keluar room tetap bisa mengirim survei selama ini (hanya di memori).
BERLAKU_SELESAI_DETIK = 30 * 60
KODE_DUPLIKAT_MYSQL = 1062
PESAN_SUDAH_DIKIRIM = "Survei untuk pertandingan ini sudah dikirim. Terima kasih!"
KOLOM_PUBLIK = (
    "id",
    "code",
    "prompt",
    "kind",
    "scale_min",
    "scale_max",
    "label_min",
    "label_max",
    "options",
    "required",
)


class SurveyAlreadySubmitted(ValueError):
    """Satu akun hanya mengirim survei sekali untuk satu pertandingan."""


# Turunan LookupError, tetapi controller hanya menangkap kelas ini: KeyError/IndexError (bug) tidak lagi tersamar 404.
class PertanyaanTidakDitemukan(LookupError):
    """Pertanyaan survei dengan ID itu tidak ada (mungkin baru dihapus panel lain)."""


# Buang spasi berlebih dari teks yang diketik admin atau pemain.
def _rapikan_spasi(nilai) -> str:
    return " ".join(str(nilai).split())


# Bagian pertanyaan yang boleh dilihat pemain dan disalin ke setiap jawaban.
def public_question(pertanyaan: dict) -> dict:
    return {kolom: pertanyaan[kolom] for kolom in KOLOM_PUBLIK}


# VALIDASI PANEL: bentuk pertanyaan harus konsisten dengan jenis jawabannya.
def validate_question(data: dict) -> dict:
    # INPUT: kode, teks, dan jenis yang sudah dirapikan
    kode = str(data.get("code", "")).strip().lower()
    teks_pertanyaan = _rapikan_spasi(data.get("prompt", ""))
    jenis = data.get("kind")

    # PROSES: pemeriksaan pertama yang gagal menentukan pesan error yang dilihat admin
    if not re.fullmatch(r"[a-z0-9_]{2,40}", kode):
        raise ValueError("Kode pertanyaan 2–40 karakter: huruf kecil, angka, atau garis bawah.")
    if not 3 <= len(teks_pertanyaan) <= 300:
        raise ValueError("Teks pertanyaan harus 3–300 karakter.")
    if jenis not in JENIS:
        raise ValueError("Jenis pertanyaan harus stars, scale, choice, atau text.")
    try:
        skala_minimum = int(data.get("scale_min", 1))
        skala_maksimum = int(data.get("scale_max", 6))
    except (TypeError, ValueError) as error:
        raise ValueError("Skala harus berupa angka bulat.") from error
    if jenis == "stars" and skala_minimum != 1:
        raise ValueError("Pertanyaan bintang selalu dimulai dari 1.")
    if jenis in JENIS_BERSKALA and not 0 <= skala_minimum < skala_maksimum <= NILAI_SKALA_MAKS:
        raise ValueError(f"Skala harus 0 ≤ minimum < maksimum ≤ {NILAI_SKALA_MAKS}.")
    label_skala = {}
    for kolom_label in ("label_min", "label_max"):
        label = data.get(kolom_label)
        label = _rapikan_spasi(label) if label not in (None, "") else None
        if label is not None and len(label) > 80:
            raise ValueError("Label arti skala maksimal 80 karakter.")
        label_skala[kolom_label] = label
    pilihan = []
    if jenis == "choice":
        pilihan = [_rapikan_spasi(item) for item in (data.get("options") or [])]
        if not 2 <= len(pilihan) <= 8 or len(set(pilihan)) != len(pilihan):
            raise ValueError("Pilihan ganda membutuhkan 2–8 pilihan berbeda.")
        if any(not 1 <= len(item) <= 80 for item in pilihan):
            raise ValueError("Setiap pilihan 1–80 karakter.")

    # OUTPUT: data siap simpan; jenis tanpa skala memakai skala bawaan 1–6. Posisi ditentukan server
    # (pertanyaan baru di paling bawah, susunan ulang lewat reorder_questions).
    return {
        "code": kode,
        "prompt": teks_pertanyaan,
        "kind": jenis,
        "scale_min": skala_minimum if jenis in JENIS_BERSKALA else 1,
        "scale_max": skala_maksimum if jenis in JENIS_BERSKALA else 6,
        **label_skala,
        "options": pilihan,
        "required": bool(data.get("required", True)),
        "active": bool(data.get("active", True)),
    }


# VALIDASI PEMAIN: setiap jawaban cocok dengan pertanyaan aktif; pertanyaan wajib harus dijawab.
def validate_answers(pertanyaan_aktif: dict[int, dict], daftar_jawaban: list[dict]) -> list[tuple]:
    # INPUT: jawaban per pertanyaan; setiap pertanyaan aktif hanya boleh dijawab sekali
    jawaban_per_pertanyaan = {}
    for jawaban in daftar_jawaban:
        id_pertanyaan = jawaban.get("question_id")
        if id_pertanyaan not in pertanyaan_aktif:
            raise ValueError("Pertanyaan survei tidak dikenal atau sudah tidak aktif.")
        if id_pertanyaan in jawaban_per_pertanyaan:
            raise ValueError("Setiap pertanyaan hanya boleh dijawab sekali.")
        jawaban_per_pertanyaan[id_pertanyaan] = jawaban

    # PROSES: periksa jawaban menurut jenis pertanyaan; yang opsional dan kosong dilewati
    baris_jawaban = []
    for pertanyaan in pertanyaan_aktif.values():
        jawaban = jawaban_per_pertanyaan.get(pertanyaan["id"], {})
        nilai, teks = jawaban.get("value"), jawaban.get("text")
        if pertanyaan["kind"] in JENIS_BERSKALA:
            if nilai is None:
                if pertanyaan["required"]:
                    raise ValueError(f"Jawab pertanyaan: {pertanyaan['prompt']}")
                continue
            if isinstance(nilai, bool) or not isinstance(nilai, int):
                raise ValueError("Nilai skala harus berupa angka bulat.")
            if not pertanyaan["scale_min"] <= nilai <= pertanyaan["scale_max"]:
                raise ValueError(
                    f"Nilai untuk '{pertanyaan['prompt']}' harus "
                    f"{pertanyaan['scale_min']}–{pertanyaan['scale_max']}."
                )
            baris_jawaban.append((pertanyaan, nilai, None))
        else:
            teks = _rapikan_spasi(teks or "")
            if not teks:
                if pertanyaan["required"]:
                    raise ValueError(f"Jawab pertanyaan: {pertanyaan['prompt']}")
                continue
            if pertanyaan["kind"] == "choice":
                pilihan = pertanyaan["options"]
                if PILIHAN_LAINNYA in pilihan and (
                    teks == PILIHAN_LAINNYA or teks.startswith(AWAL_JAWABAN_LAINNYA)
                ):
                    rincian = teks.removeprefix(AWAL_JAWABAN_LAINNYA).strip()
                    if teks == PILIHAN_LAINNYA or not rincian:
                        raise ValueError(
                            f"Tuliskan jawaban lainnya untuk '{pertanyaan['prompt']}'."
                        )
                    teks = f"{AWAL_JAWABAN_LAINNYA} {rincian}"
                elif teks not in pilihan:
                    raise ValueError(f"Pilihan untuk '{pertanyaan['prompt']}' tidak tersedia.")
            if len(teks) > PANJANG_TEKS:
                raise ValueError(f"Jawaban teks maksimal {PANJANG_TEKS} karakter.")
            baris_jawaban.append((pertanyaan, None, teks))

    # OUTPUT: tiap baris berisi (pertanyaan, nilai angka, teks)
    return baris_jawaban


class SurveyService:
    def __init__(self):
        # Registri pertandingan selesai: match_id → room, batas berlaku, dan konteks tiap pemain manusia.
        self._selesai: dict[str, dict] = {}
        self._kunci = threading.Lock()

    # Role, kubu, dan hasil setiap peserta manusia pertandingan yang sudah selesai.
    @staticmethod
    def _ambil_peserta_manusia(pertandingan) -> dict[str, dict]:
        peserta = {}
        for pemain in pertandingan.players.values():
            if not pemain.bot:
                hasil = pertandingan.result(pemain.name)
                peserta[pemain.name] = {
                    "role": pemain.role,
                    "team": hasil["team"],
                    "outcome": hasil["outcome"],
                }
        return peserta

    # Baris arsip peserta (tabel match_participants) untuk room yang pertandingannya baru selesai.
    def baris_peserta(self, room) -> list[dict]:
        return [
            {"match_id": room.match.id, "room_code": room.code, "username": nama, **data_peserta}
            for nama, data_peserta in self._ambil_peserta_manusia(room.match).items()
        ]

    # Simpan peserta ke arsip (dipanggil di thread latar oleh RoomService saat pertandingan selesai).
    # Gagal simpan (mis. migrasi V10 belum dijalankan) hanya dicatat: survei tetap jalan lewat memori.
    def catat_peserta(self, daftar_peserta: list[dict]) -> None:
        try:
            jalankan_transaksi(
                lambda database: queries.record_participants(database, daftar_peserta)
            )
        except PersistenceError:
            logger.warning("Peserta pertandingan tidak tersimpan (migrasi V10?).")

    # Dipanggil saat anggota keluar dari room pertandingan yang sudah selesai: survei tetap bisa dikirim
    # sesudahnya walau room sudah dibersihkan (cadangan memori bila arsip peserta belum tersedia).
    def ingat_pertandingan(self, room):
        pertandingan = room.match
        if not pertandingan or not pertandingan.winner:
            return
        peserta = self._ambil_peserta_manusia(pertandingan)
        with self._kunci:
            self._buang_pertandingan_kedaluwarsa()
            self._selesai[pertandingan.id] = {
                "room_code": room.code,
                "pemain": peserta,
                "sampai": time.monotonic() + BERLAKU_SELESAI_DETIK,
            }

    # Keluarkan pertandingan yang masa berlakunya sudah lewat dari registri memori.
    def _buang_pertandingan_kedaluwarsa(self):
        waktu_sekarang = time.monotonic()
        id_kedaluwarsa = [
            id_pertandingan
            for id_pertandingan, data in self._selesai.items()
            if data["sampai"] <= waktu_sekarang
        ]
        for id_pertandingan in id_kedaluwarsa:
            del self._selesai[id_pertandingan]

    # KONTEKS: survei hanya untuk manusia peserta pertandingan yang sudah selesai.
    # Arsip peserta dibaca dari MySQL di luar lock room, supaya query yang lambat tidak menahan jam permainan
    # (event loop) yang juga memakai lock itu.
    # Alur: 1 sudah keluar room atau room dibuka lagi: registri memori -> 2 arsip peserta di MySQL -> 3 pertandingan di room
    def _context(self, kode_room, username, id_pertandingan=None):
        kode_rapi = kode_room.strip().upper()
        with room_service.lock:
            room_hidup = room_service.rooms.get(kode_rapi)
            pertandingan_room = room_hidup.match if room_hidup else None
            # Sudah keluar room, atau room sudah dibuka lagi lewat "Main lagi" (pertandingan yang dimaksud bukan lagi
            # pertandingan room): pertandingan itu dicari di registri dan arsip.
            sudah_keluar = (
                room_hidup is None
                or username not in room_hidup.members
                or pertandingan_room is None
                or (id_pertandingan is not None and pertandingan_room.id != id_pertandingan)
            )
            if sudah_keluar:
                # Cari dulu di registri memori: pertandingan selesai terbaru di room itu yang diikuti akun ini.
                with self._kunci:
                    self._buang_pertandingan_kedaluwarsa()
                    cocok = [
                        (id_selesai, data)
                        for id_selesai, data in self._selesai.items()
                        if data["room_code"] == kode_rapi
                        and username in data["pemain"]
                        and id_pertandingan in (None, id_selesai)
                    ]
                if cocok:
                    id_terbaru, data_terbaru = cocok[-1]
                    return {
                        "match_id": id_terbaru,
                        "room_code": data_terbaru["room_code"],
                        **data_terbaru["pemain"][username],
                    }
        if sudah_keluar:
            # Lalu arsip peserta di database: berlaku juga setelah server dinyalakan ulang.
            try:
                konteks_arsip = jalankan_transaksi(
                    lambda database: queries.participant(
                        database, kode_rapi, username, id_pertandingan
                    )
                )
            except PersistenceError:
                konteks_arsip = None
            if konteks_arsip is not None:
                return konteks_arsip

        with room_service.lock:
            # Masih anggota room, atau konteks tidak ditemukan: baca pertandingan di room.
            # Room yang hilang atau akun bukan anggota ditolak dengan pesan standar room_service.
            room = room_service.get(kode_room, username)
            pertandingan = room.match
            if not pertandingan or not pertandingan.winner:
                raise ValueError("Survei tersedia setelah pertandingan selesai.")
            if id_pertandingan is not None and pertandingan.id != id_pertandingan:
                raise ValueError("Pertandingan sudah berganti. Perbarui halaman.")
            pemain = pertandingan.players.get(username)
            if not pemain or pemain.bot:
                raise ValueError("Survei hanya untuk pemain manusia di pertandingan ini.")
            hasil = pertandingan.result(username)
            return {
                "match_id": pertandingan.id,
                "room_code": room.code,
                "role": pemain.role,
                "team": hasil["team"],
                "outcome": hasil["outcome"],
            }

    # PENGINGAT MAIN: pertandingan selesai yang surveinya belum dijawab akun ini (terbaru dulu). Kosong bila
    # tidak ada pertanyaan aktif atau arsip peserta belum tersedia (migrasi V10).
    def pending(self, username) -> list[dict]:
        def ambil_survei_tertunda(database):
            if not queries.list_questions(database):
                return []
            return queries.pending_surveys(database, username)

        try:
            survei_tertunda = jalankan_transaksi(ambil_survei_tertunda)
        except PersistenceError:
            return []
        return [
            {**survei, "finished_at": survei["finished_at"].isoformat()}
            for survei in survei_tertunda
        ]

    # STATUS: pertanyaan aktif dan apakah akun sudah mengirim survei pertandingan ini.
    def status(self, kode_room, username, id_pertandingan=None):
        konteks = self._context(kode_room, username, id_pertandingan)

        def ambil_pertanyaan_dan_jumlah_jawaban(database):
            return (
                queries.list_questions(database),
                queries.count_answers(database, konteks["match_id"], username),
            )

        pertanyaan_aktif, jumlah_jawaban = jalankan_transaksi(ambil_pertanyaan_dan_jumlah_jawaban)
        return {
            "match_id": konteks["match_id"],
            "submitted": jumlah_jawaban > 0,
            "questions": [public_question(pertanyaan) for pertanyaan in pertanyaan_aktif],
        }

    # KIRIM: validasi terhadap pertanyaan aktif, simpan semua jawaban dalam satu transaksi. Kiriman tanpa satu jawaban
    # pun ditolak: tidak ada baris yang tersimpan, jadi survei itu akan tetap dianggap belum dikirim.
    def submit(self, kode_room, username, id_pertandingan, daftar_jawaban):
        konteks = self._context(kode_room, username, id_pertandingan)

        def simpan_jawaban(database):
            if queries.count_answers(database, konteks["match_id"], username):
                raise SurveyAlreadySubmitted(PESAN_SUDAH_DIKIRIM)
            pertanyaan_aktif = {
                pertanyaan["id"]: pertanyaan for pertanyaan in queries.list_questions(database)
            }
            baris_jawaban = validate_answers(pertanyaan_aktif, daftar_jawaban)
            if not baris_jawaban:
                raise ValueError("Isi minimal satu jawaban sebelum mengirim survei.")
            for pertanyaan, nilai, teks in baris_jawaban:
                queries.insert_answer(
                    database,
                    {
                        **konteks,
                        "username": username,
                        "question_id": pertanyaan["id"],
                        "question_snapshot": public_question(pertanyaan),
                        "value_number": nilai,
                        "value_text": teks,
                    },
                )
            return len(baris_jawaban)

        try:
            return {"submitted": True, "answers": jalankan_transaksi(simpan_jawaban)}
        except PersistenceError as error:
            # Kiriman bersamaan melanggar UNIQUE (uq_survey_answer): sama dengan "sudah dikirim".
            penyebab = error.__cause__
            if isinstance(penyebab, IntegrityError) and (
                getattr(penyebab.orig, "args", (None,))[:1] == (KODE_DUPLIKAT_MYSQL,)
            ):
                raise SurveyAlreadySubmitted(PESAN_SUDAH_DIKIRIM) from error
            raise

    # Tambah pertanyaan dari panel. Kode harus unik, dan pertanyaan baru selalu masuk paling bawah.
    # Alur: 1 validasi -> 2 baca pertanyaan -> 3 tolak kode kembar -> 4 posisi maks+10 -> 5 simpan
    def create_question(self, data):
        # 1 validasi
        pertanyaan = validate_question(data)

        def simpan_pertanyaan_baru(database):
            # 2 baca semua pertanyaan, termasuk yang nonaktif
            tersimpan = queries.list_questions(database, active_only=False)
            # 3 tolak kode kembar
            if any(item["code"] == pertanyaan["code"] for item in tersimpan):
                raise ValueError("Kode pertanyaan sudah dipakai.")
            # 4 posisi dihitung di transaksi yang sama dengan INSERT; posisi kembar (dua panel
            # menyimpan bersamaan) tetap berurutan karena list_questions juga mengurutkan menurut id
            posisi = max((item["position"] for item in tersimpan), default=0) + JARAK_URUTAN
            # 5 simpan
            return queries.insert_question(database, {**pertanyaan, "position": posisi}), posisi

        id_baru, posisi = jalankan_transaksi(simpan_pertanyaan_baru)
        return {"id": id_baru, **pertanyaan, "position": posisi}

    # Ubah pertanyaan dari panel tanpa menggeser posisinya; jawaban lama tetap memakai salinan
    # pertanyaan saat dijawab.
    # Alur: 1 validasi -> 2 cari pertanyaan -> 3 tolak kode kembar -> 4 simpan (posisi tetap)
    def update_question(self, id_pertanyaan, data):
        # 1 validasi
        pertanyaan = validate_question(data)

        def simpan_perubahan(database):
            # 2 cari pertanyaan
            tersimpan = queries.list_questions(database, active_only=False)
            lama = next((item for item in tersimpan if item["id"] == id_pertanyaan), None)
            if lama is None:
                raise PertanyaanTidakDitemukan("Pertanyaan tidak ditemukan.")
            # 3 tolak kode kembar
            if any(
                item["code"] == pertanyaan["code"] and item["id"] != id_pertanyaan
                for item in tersimpan
            ):
                raise ValueError("Kode pertanyaan sudah dipakai.")
            # 4 simpan; kolom position tidak ikut diubah
            queries.update_question(database, id_pertanyaan, pertanyaan)
            return lama["position"]

        posisi = jalankan_transaksi(simpan_perubahan)
        return {"id": id_pertanyaan, **pertanyaan, "position": posisi}

    # Simpan urutan baru dari panel (seret atau ▲▼). Daftar memuat semua pertanyaan, termasuk yang
    # nonaktif, tepat sekali; posisinya ditulis ulang 10, 20, 30, … dalam satu transaksi.
    # Alur: 1 tolak id dobel -> 2 baca semua id -> 3 tolak id asing/kurang -> 4 tulis posisi baru
    def reorder_questions(self, daftar_id: list[int]):
        # 1 tolak id dobel
        if len(set(daftar_id)) != len(daftar_id):
            raise ValueError("Urutan memuat pertanyaan yang sama lebih dari sekali.")

        def simpan_urutan(database):
            # 2 baca semua id, termasuk pertanyaan nonaktif
            id_tersimpan = {
                item["id"] for item in queries.list_questions(database, active_only=False)
            }
            # 3 tolak id asing atau kurang (biasanya panel lain baru menambah/menghapus pertanyaan)
            if set(daftar_id) - id_tersimpan:
                raise ValueError(
                    "Urutan memuat pertanyaan yang tidak ada. "
                    "Muat ulang menu Survei lalu coba lagi."
                )
            if id_tersimpan - set(daftar_id):
                raise ValueError(
                    "Urutan harus memuat semua pertanyaan, termasuk yang nonaktif. "
                    "Muat ulang menu Survei lalu coba lagi."
                )
            # 4 tulis posisi baru
            posisi_baru = [
                {"id": id_pertanyaan, "position": (indeks + 1) * JARAK_URUTAN}
                for indeks, id_pertanyaan in enumerate(daftar_id)
            ]
            queries.update_positions(database, posisi_baru)
            return posisi_baru

        return {"questions": jalankan_transaksi(simpan_urutan)}

    # PANEL: hapus permanen semua jawaban dan arsip peserta; pertanyaan tetap ada.
    def clear_responses(self):
        jumlah_terhapus = jalankan_transaksi(queries.clear_responses)
        logger.warning("Panel menghapus %s jawaban survei.", jumlah_terhapus)
        return {"deleted": jumlah_terhapus}

    # PANEL: hapus pertanyaan yang belum punya jawaban. Yang masih punya ditolak, karena pemain yang
    # jawabannya habis terhapus akan diminta mengisi lagi survei pertandingan lamanya.
    def delete_question(self, id_pertanyaan):
        def hapus_bila_belum_dijawab(database):
            tersimpan = queries.list_questions(database, active_only=False)
            if not any(item["id"] == id_pertanyaan for item in tersimpan):
                raise PertanyaanTidakDitemukan("Pertanyaan tidak ditemukan.")
            if queries.count_question_answers(database, id_pertanyaan):
                raise ValueError("Pertanyaan ini masih punya jawaban. Bersihkan jawaban dulu.")
            queries.delete_question(database, id_pertanyaan)

        jalankan_transaksi(hapus_bila_belum_dijawab)

    # PANEL: ringkasan jawaban per pertanyaan, dari kiriman terbaru tiap akun.
    def summary(self):
        def ambil_pertanyaan_dan_ringkasan(database):
            return queries.list_questions(database, active_only=False), queries.summary(database)

        semua_pertanyaan, ringkasan = jalankan_transaksi(ambil_pertanyaan_dan_ringkasan)
        return {"questions": semua_pertanyaan, **ringkasan}

    # PANEL: baris CSV untuk analisis penelitian: kiriman terbaru tiap akun, atau semua kiriman.
    def export_rows(self, *, hanya_terbaru=True):
        return jalankan_transaksi(
            lambda database: queries.export_rows(database, hanya_terbaru=hanya_terbaru)
        )

    # PANEL: pengisi survei, satu entri per orang memakai kiriman terbarunya (kiriman lama tetap tersimpan,
    # hanya dihitung di total_submissions_all). Teks pertanyaan diambil dari salinan saat dijawab; nama yang
    # tampil adalah nama tampilan akun (username bila akunnya sudah tidak ada).
    # Alur: 1 jawaban kiriman terbaru, nama tampilan, dan jumlah semua kiriman dalam satu transaksi -> 2 satu
    #       entri per kiriman -> 3 jawaban dengan salinan pertanyaannya -> 4 terbaru dulu -> 5 jumlah orang,
    #       pertandingan, dan semua kiriman
    def respondents(self):
        def ambil_jawaban_dan_nama(database):
            daftar_baris = queries.export_rows(database)
            daftar_username = sorted({baris["username"] for baris in daftar_baris})
            profil = (
                auth_queries.account_profiles(database, daftar_username) if daftar_username else []
            )
            nama_tampilan = {baris.username: baris.display_name for baris in profil}
            return daftar_baris, nama_tampilan, queries.count_submissions(database)

        daftar_baris, nama_tampilan, semua_kiriman = jalankan_transaksi(ambil_jawaban_dan_nama)
        kolom_kiriman = ("match_id", "room_code", "username", "role", "team", "outcome")
        kolom_salinan = ("prompt", "kind", "scale_min", "scale_max", "label_min", "label_max")
        kiriman = {}
        for baris in daftar_baris:
            waktu = baris["created_at"]
            waktu = waktu.isoformat() if hasattr(waktu, "isoformat") else str(waktu)
            satu_kiriman = kiriman.setdefault(
                (baris["match_id"], baris["username"]),
                {**{kolom: baris[kolom] for kolom in kolom_kiriman},
                 "display_name": nama_tampilan.get(baris["username"]) or baris["username"],
                 "created_at": waktu, "bots": baris.get("bots") or "", "answers": []},
            )  # fmt: skip
            satu_kiriman["created_at"] = min(satu_kiriman["created_at"], waktu)
            salinan = baris.get("question_snapshot")
            salinan = json.loads(salinan) if isinstance(salinan, str) else (salinan or {})
            satu_kiriman["answers"].append(
                {"question_id": baris["question_id"], "code": baris["code"],
                 **{kolom: salinan.get(kolom) for kolom in kolom_salinan},
                 "value_number": baris["value_number"], "value_text": baris["value_text"]}
            )  # fmt: skip
        daftar_kiriman = sorted(kiriman.values(), key=lambda item: item["created_at"], reverse=True)
        return {
            "total_submissions_all": semua_kiriman,
            "total_people": len({item["username"] for item in daftar_kiriman}),
            "total_matches": len({item["match_id"] for item in daftar_kiriman}),
            "respondents": daftar_kiriman,
        }

    # NPC: catat metode dan persona bot pertandingan (gagal simpan tidak menghentikan game).
    def record_match_bots(self, daftar_bot):
        def simpan_daftar_bot(database):
            for bot in daftar_bot:
                queries.record_match_bot(database, bot)

        jalankan_transaksi(simpan_daftar_bot)


survey_service = SurveyService()
