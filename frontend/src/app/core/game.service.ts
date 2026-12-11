import { backendUrl } from './backend-url';
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, timeout } from 'rxjs';
import { Room } from './room.service';
import { authHeaders } from './storage';

export interface GameMessage {
  id: string;
  sender: string;
  message: string;
}
// Layar persiapan sebelum ronde 1: progres AI dan hitung mundur dari server.
export interface Preparation {
  ready: boolean;
  detail: string;
  progress: number;
  starts_in: number | null;
  max_wait: number;
  agreed: number;
  required: number;
  consented: boolean;
  // Status pembukaan role; tidak mempercepat countdown bersama (opsional untuk backend lama).
  revealed?: boolean;
}
// Komposisi role room (publik); jumlah Hitman dan Spy mengikuti jumlah pemain dan ditentukan backend.
export interface RoleComposition {
  hitman: number;
  spy: number;
  stalker: number;
  civilian: number;
}
export interface MatchView {
  id: string;
  phase: 'preparing' | 'day' | 'night' | 'tribunal' | 'finished';
  round: number;
  deadline: number;
  // Suara seri di Tribunal: waktu sudah ditambah sekali (opsional untuk backend lama).
  tribunal_extra?: boolean;
  server_time: number;
  winner: 'hitman' | 'civilians' | null;
  // Opsional: backend lama belum mengirimnya.
  composition?: RoleComposition | null;
  // Room dengan ≥ 2 Hitman: jumlah Hitman yang masih hidup, diumumkan setelah setiap eksekusi.
  hitman_remaining?: number | null;
  preparation?: Preparation | null;
  result?: {
    reason: 'hitman_executed' | 'all_survivors_hostage' | 'no_civilians_alive' | 'vote_control';
    team: 'hitman' | 'civilians';
    outcome: 'won' | 'lost';
    civilians_alive: number;
    civilians_hostage: number;
    civilians_eliminated: number;
    civilians_voters?: number;
  } | null;
  tribunal_votes: { target: string; voters: string[] }[];
  /** Pemilih Skip (tidak mengeksekusi siapa pun) selama Tribunal. */
  tribunal_skip_votes?: string[];
  discussion_skip: { agreed: number; required: number; consented: boolean; can_consent: boolean };
  // Skip Tribunal: progres vote terkunci, lalu persetujuan manusia hidup untuk memotong sisa waktu ke skip_to detik.
  tribunal_skip?: {
    locked: number;
    required: number;
    all_locked: boolean;
    agreed?: number;
    humans?: number;
    consented?: boolean;
    can_skip: boolean;
    seconds_left: number;
    skip_to?: number;
  };
  events: string[];
  players: {
    name: string;
    /** Nama tampilan akun; `name` (username) tetap dipakai untuk aksi dan vote. */
    label?: string;
    /** Pemain sedang mengetik atau bot sedang menyusun chat; ditampilkan sebagai bubble tiga titik. */
    typing?: boolean;
    bot?: boolean;
    alive: boolean;
    /** Keluar di tengah pertandingan: tidak hidup seperti dieksekusi, tetapi ditampilkan "Keluar". */
    left?: boolean;
    role?: string;
    /** Disandera: diumumkan ke semua pemain saat malam selesai dan tetap tampil sampai akhir. */
    hostage?: boolean;
    /** Ronde malam saat pemain disandera (ada bersama `hostage`). */
    hostage_round?: number;
    skin_id?: string;
  }[];
  messages: GameMessage[];
  me: {
    name: string;
    role: string;
    alive: boolean;
    muted: boolean;
    hostage?: boolean;
    gagged?: boolean;
    can_chat: boolean;
    can_vote: boolean;
    // Suara Tribunal boleh ditarik selama Tribunal (opsional agar cocok dengan backend versi lama).
    can_cancel_vote?: boolean;
    vote: string | null;
    ability: string | null;
    can_act: boolean;
    action: { ability: string; target: string } | null;
    // Aksi malam (Hostage/Guard/Peek) boleh ditarik selama malam; Gag tidak karena langsung berlaku.
    can_cancel_action?: boolean;
    // Cooldown Gag bersama Syndicate (sama untuk semua Hitman).
    next_gag: number;
    next_peek: number;
    last_guard: string | null;
    intel: { round: number; name: string; role: string }[];
    // Hanya untuk Hitman: rekan Syndicate dan pilihan Hostage mereka malam ini; selain itu kosong.
    allies?: string[];
    ally_actions?: { name: string; target: string }[];
    // Hanya untuk Hitman (opsional agar cocok dengan backend versi lama): target Gag ronde ini dan
    // korban Hostage tim malam ini.
    ally_gags?: string[];
    syndicate_target?: string | null;
    // Hanya untuk Hitman: hasil Hostage tim tiap malam (gagal = target dijaga Guard).
    syndicate_hostages?: { round: number; name: string; success: boolean }[];
    // Hanya untuk Spy di room yang sejak awal punya ≥ 2 Spy: rekan dan pilihan Guard mereka malam ini.
    spy_allies?: string[];
    spy_actions?: { name: string; target: string }[];
    // Chat tim malam: hanya pemain yang berhak, dan hanya pesan kanal timnya sendiri.
    can_team_chat?: boolean;
    team_messages?: GameMessage[];
  };
}
export interface GameSnapshot {
  room: Room;
  game: MatchView;
}
// Pertanyaan survei beserta jenis, skala, dan arti ujung skala; semuanya diatur backend.
export interface SurveyQuestion {
  id: number;
  code: string;
  prompt: string;
  kind: 'stars' | 'scale' | 'choice' | 'text';
  scale_min: number;
  scale_max: number;
  label_min: string | null;
  label_max: string | null;
  options: string[];
  required: boolean;
}
export interface SurveyStatus {
  match_id: string;
  submitted: boolean;
  questions: SurveyQuestion[];
}
// Pertandingan selesai yang surveinya belum diisi akun ini (pengingat di Main).
export interface PendingSurvey {
  match_id: string;
  room_code: string;
  display_name?: string;
  role: string;
  team: 'hitman' | 'civilians';
  outcome: 'won' | 'lost';
  finished_at: string;
}

const GOOGLE_SURVEY_FORM =
  'https://docs.google.com/forms/d/e/1FAIpQLSdKMMabZkLZiykyBrbPt1z0dIMMfwdirwSz21cdKuu2J7v2xA/viewform';
const GOOGLE_SURVEY_ENTRIES = {
  name: 'entry.1310013643',
  role: 'entry.271246658',
  outcome: 'entry.448884314',
  room: 'entry.705098317',
} as const;

// Isi jawaban GForm dari hasil pertandingan; nama field/ID disalin dari prefilled link pemilik form.
export function googleSurveyUrl(item: {
  display_name?: string;
  role: string;
  outcome: 'won' | 'lost';
  room_code: string;
}): string {
  const roleLabels: Record<string, string> = {
    hitman: 'Hitman',
    spy: 'Spy',
    stalker: 'Stalker',
    civilian: 'Civilian',
  };
  const params = new URLSearchParams({
    usp: 'pp_url',
    [GOOGLE_SURVEY_ENTRIES.name]: item.display_name?.trim() || 'Pemain',
    [GOOGLE_SURVEY_ENTRIES.role]: roleLabels[item.role] ?? item.role,
    [GOOGLE_SURVEY_ENTRIES.outcome]: item.outcome === 'won' ? 'WIN DONGGG' : 'Kalah :(',
    [GOOGLE_SURVEY_ENTRIES.room]: item.room_code,
  });
  return `${GOOGLE_SURVEY_FORM}?${params.toString()}`;
}
export interface SurveyAnswer {
  question_id: number;
  value?: number | null;
  text?: string | null;
}

// ADAPTER HTTP: backend memutuskan izin, role, dan hasil aksi.
@Injectable({ providedIn: 'root' })
export class GameService {
  constructor(private readonly http: HttpClient) {}

  // Kirim aksi atau ambil snapshot privat pertandingan dengan token sesi dan timeout (ms).
  request(code: string, body?: unknown, action = 'play', batasWaktuMs = 10000) {
    const urlRoom = `${backendUrl()}/api/rooms/${encodeURIComponent(code)}`;
    return this.http
      .request<GameSnapshot>(body ? 'POST' : 'GET', urlRoom + (body ? '/' + action : '/game'), {
        body,
        headers: authHeaders(),
      })
      .pipe(timeout(batasWaktuMs));
  }

  // Keluar dari room. Di tengah pertandingan server menganggap pemain tereliminasi (status `left`);
  // permintaan ulang tetap dijawab berhasil.
  leave(code: string) {
    return this.http
      .post<{ left: boolean }>(
        `${backendUrl()}/api/rooms/${encodeURIComponent(code)}/leave`,
        null,
        { headers: authHeaders() },
      )
      .pipe(timeout(10000));
  }

  // Survei akhir: pertanyaan aktif dan status pengiriman untuk pertandingan yang sudah selesai.
  // matchId dipakai pengingat di Main agar tepat ke pertandingan yang dimaksud.
  survey(code: string, matchId?: string) {
    return this.http
      .get<SurveyStatus>(`${backendUrl()}/api/rooms/${encodeURIComponent(code)}/survey`, {
        headers: authHeaders(),
        params: matchId ? { match_id: matchId } : {},
      })
      .pipe(timeout(10000));
  }

  // Survei pertandingan selesai yang belum diisi (terbaru dulu), untuk pengingat di Main.
  pendingSurveys() {
    return this.http
      .get<{ surveys: PendingSurvey[] }>(`${backendUrl()}/api/survey/pending`, {
        headers: authHeaders(),
      })
      .pipe(
        timeout(10000),
        map((response) => response.surveys),
      );
  }

  // Kirim jawaban survei sekali; validasi skala tetap dilakukan backend.
  submitSurvey(code: string, matchId: string, answers: SurveyAnswer[]) {
    return this.http
      .post<{
        submitted: boolean;
        answers: number;
      }>(
        `${backendUrl()}/api/rooms/${encodeURIComponent(code)}/survey`,
        { match_id: matchId, answers },
        { headers: authHeaders() },
      )
      .pipe(timeout(10000));
  }
}
