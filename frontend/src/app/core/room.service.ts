import { backendUrl } from './backend-url';
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, timeout } from 'rxjs';
import { authHeaders } from './storage';

// INTERFACE: bentuk data ruangan dari API; hanya tipe TypeScript, bukan class atau tabel DB.
export interface PhaseDurations {
  day: number;
  night: number;
  tribunal: number;
}

export interface RoomMember {
  name: string;
  label?: string;
  skin_id: string;
}

export interface Room {
  code: string;
  owner: string;
  members: RoomMember[];
  bots: string[];
  // Anggota yang masih di layar hasil sesudah "Main lagi"; tidak ikut bila host memulai sekarang.
  away?: string[];
  // Jumlah bot yang ikut dan batas pilihan host; snapshot lama di sessionStorage belum membawanya.
  bot_count?: number;
  bot_max?: number;
  phase: string;
  capacity?: number;
  match_durations?: PhaseDurations | null;
  phase_durations?: { standard: PhaseDurations; quick: PhaseDurations };
}

// DECORATOR: daftarkan service agar Angular dapat menyuntikkannya ke komponen.
@Injectable({ providedIn: 'root' })
// CLASS SERVICE: pusat request HTTP ruangan agar komponen tidak mengulang URL dan header.
export class RoomService {
  // CONSTRUCTOR: Angular menyediakan HttpClient melalui dependency injection.
  constructor(private readonly http: HttpClient) {}
  // Pulihkan keanggotaan ruangan dari server tanpa mengandalkan cache tab.
  current() {
    return this.http
      .get<{ room: Room | null }>(backendUrl() + '/api/rooms/current', {
        headers: authHeaders(),
      })
      .pipe(
        timeout(10000),
        map((response) => response.room),
      );
  }
  // METHOD: siapkan request ber-token dengan timeout 10 detik.
  // Mengembalikan Observable; request dikirim ketika pemanggil melakukan subscribe.
  // Hanya dipanggil di browser karena menggunakan window dan localStorage.
  request(method: 'GET' | 'POST', path: string, body?: unknown) {
    const base = backendUrl() + '/api/rooms';
    return this.http
      .request<Room>(method, base + path, { body, headers: authHeaders() })
      .pipe(timeout(10000));
  }
}
