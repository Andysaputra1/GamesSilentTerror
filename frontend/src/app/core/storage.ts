import { HttpHeaders } from '@angular/common/http';

// Kunci penyimpanan browser milik aplikasi. Satu sumber, karena salah ketik satu kunci memutus sesi
// atau pemulihan room tanpa error apa pun.
export const STORAGE = {
  // localStorage: sesi login (dibagi semua tab).
  token: 'shadow_heist_access_token',
  tokenExpiresAt: 'shadow_heist_access_token_expires_at',
  user: 'shadow_heist_user',
  // sessionStorage: pointer room tab ini; role dan izin tetap dari backend.
  room: 'shadow_heist_room',
  roomSnapshot: 'shadow_heist_room_snapshot',
  gameEntry: 'shadow_heist_game_entry',
  // sessionStorage: undangan layar penuh sudah dijawab di tab ini.
  fullscreenAsked: 'shadow_heist_fullscreen_asked',
  // sessionStorage: pesan untuk halaman Login/Main berikutnya di tab ini (bertahan saat halaman dimuat ulang).
  notice: 'shadow_heist_notice',
  // localStorage: pengingat survei yang sudah ditutup (X) atau dibuka, per akun.
  surveyHidden: 'shadow_heist_survey_hidden',
  // localStorage: pengaturan perangkat (animasi, ukuran teks chat), bukan per akun.
  settings: 'shadow_heist_settings',
  // localStorage: versi catatan "Updates" terakhir yang sudah dibuka di perangkat ini.
  notesSeen: 'shadow_heist_notes_seen',
  // localStorage: berkas meja sudah terbuka sendiri sesudah login pertama, per akun (kunci + ':' + username).
  guideShown: 'shadow_heist_guide_shown',
} as const;

// Header Bearer untuk API backend; bawaannya token sesi yang sedang tersimpan.
export function authHeaders(token = localStorage.getItem(STORAGE.token)): HttpHeaders {
  return new HttpHeaders({ Authorization: 'Bearer ' + (token ?? '') });
}

// Lepas room di tab ini: kode, snapshot lobby, dan izin masuk layar game.
export function forgetRoom(): void {
  for (const key of [STORAGE.room, STORAGE.roomSnapshot, STORAGE.gameEntry])
    sessionStorage.removeItem(key);
}

// Titip pesan untuk halaman Login atau Main berikutnya di tab ini, mis. sesi berakhir atau akun berganti di tab lain.
export function titipPemberitahuan(pesan: string): void {
  sessionStorage.setItem(STORAGE.notice, pesan);
}

// Ambil pesan titipan sekali lalu hapus; kosong bila tidak ada.
export function ambilPemberitahuan(): string {
  const pesan = sessionStorage.getItem(STORAGE.notice) ?? '';
  sessionStorage.removeItem(STORAGE.notice);
  return pesan;
}

// PENGINGAT SURVEI: pertandingan yang pengingatnya ditutup atau surveinya sudah dibuka tidak muncul lagi
// di Main, walau server masih menganggap surveinya belum diisi (jawaban Google Form tidak dilaporkan
// balik). Disimpan per akun sebagai id pertandingan -> batas simpan; pengingat sendiri hilang sesudah
// tujuh hari, jadi catatan yang lewat delapan hari dibuang.
const SIMPAN_PENGINGAT_MS = 8 * 24 * 60 * 60 * 1000;

function kunciPengingat(): string {
  try {
    const user = JSON.parse(localStorage.getItem(STORAGE.user) ?? '{}') as { username?: unknown };
    return `${STORAGE.surveyHidden}:${typeof user.username === 'string' ? user.username : ''}`;
  } catch {
    return STORAGE.surveyHidden;
  }
}

function bacaPengingat(kunci: string): Record<string, number> {
  try {
    const data = JSON.parse(localStorage.getItem(kunci) ?? '{}') as Record<string, unknown>;
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(data).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > now,
      ),
    );
  } catch {
    return {};
  }
}

export function pengingatSurveiTersembunyi(): Set<string> {
  return new Set(Object.keys(bacaPengingat(kunciPengingat())));
}

export function sembunyikanPengingatSurvei(...matchIds: string[]): void {
  const kunci = kunciPengingat();
  const data = bacaPengingat(kunci);
  for (const id of matchIds) data[id] = Date.now() + SIMPAN_PENGINGAT_MS;
  try {
    localStorage.setItem(kunci, JSON.stringify(data));
  } catch {
    // Penyimpanan penuh atau diblokir: pengingat tetap tersembunyi selama halaman ini terbuka.
  }
}
