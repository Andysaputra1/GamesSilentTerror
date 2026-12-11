import { afterNextRender, ChangeDetectorRef, Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  pengingatSurveiTersembunyi,
  sembunyikanPengingatSurvei,
  STORAGE,
} from '../../../core/storage';
import { GameService, googleSurveyUrl, PendingSurvey } from '../../../core/game.service';

const REMINDER_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

interface DatedSurvey extends PendingSurvey {
  finishedAt: number;
  expiresAt: number;
}

// PENGINGAT SURVEI di bawah menu profil Main: tumpukan kartu, hanya pertandingan terbaru yang tampil
// (sisanya terlihat sebagai tepi kertas di belakangnya). X atau "Isi survei" menyingkirkan kartu itu
// untuk seterusnya di browser ini (lihat sembunyikanPengingatSurvei); "Tutup semua" menyingkirkan
// seluruh tumpukan. Pengingat juga berhenti setelah survei terkirim atau pertandingan lewat tujuh hari.
@Component({
  selector: 'app-survey-reminder',
  templateUrl: './survey-reminder.html',
  styleUrl: './survey-reminder.css',
})
export class SurveyReminder {
  private readonly api = inject(GameService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  private expiryTimer?: ReturnType<typeof setTimeout>;
  private tersembunyi = new Set<string>();

  pending: DatedSurvey[] = [];

  get visiblePending(): DatedSurvey[] {
    return this.pending.filter((item) => !this.tersembunyi.has(item.match_id));
  }

  readonly roleLabel: Partial<Record<string, string>> = {
    hitman: 'Hitman',
    spy: 'Spy',
    stalker: 'Stalker',
    civilian: 'Civilian',
  };

  // Hanya di browser (token ada di localStorage, tidak tersedia saat prerender). Gagal memuat
  // (mis. server lama tanpa endpoint ini) cukup tanpa pengingat.
  constructor() {
    this.destroyRef.onDestroy(() => clearTimeout(this.expiryTimer));
    afterNextRender(() => {
      this.tersembunyi = pengingatSurveiTersembunyi();
      this.api
        .pendingSurveys()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (daftarSurvei) => {
            this.pending = daftarSurvei
              .flatMap((item) => {
                // MySQL menyimpan UTC; respons lama belum menyertakan penanda zona waktunya.
                const waktuServer = item.finished_at.trim();
                const finishedAt = Date.parse(
                  /(?:Z|[+-]\d{2}:?\d{2})$/i.test(waktuServer) ? waktuServer : waktuServer + 'Z',
                );
                // Tanggal yang tidak terbaca: baris ini dilewati.
                if (!Number.isFinite(finishedAt)) return [];
                return [{ ...item, finishedAt, expiresAt: finishedAt + REMINDER_LIFETIME_MS }];
              })
              // Terbaru di puncak tumpukan.
              .sort((a, b) => b.finishedAt - a.finishedAt);
            this.expireReminders();
          },
          error: () => {},
        });
    });
  }

  dismissReminder(item: DatedSurvey): void {
    this.sembunyikan([item.match_id]);
  }

  dismissAll(): void {
    this.sembunyikan(this.visiblePending.map((item) => item.match_id));
  }

  private sembunyikan(ids: string[]): void {
    for (const id of ids) this.tersembunyi.add(id);
    sembunyikanPengingatSurvei(...ids);
    this.changeDetector.markForCheck();
  }

  // Timer mengikuti pengingat terdekat agar daftar ikut hilang tanpa perlu memuat ulang halaman.
  private expireReminders(): void {
    clearTimeout(this.expiryTimer);
    const now = Date.now();
    this.pending = this.pending.filter((item) => now <= item.expiresAt);
    if (this.pending.length) {
      const nextExpiry = Math.min(...this.pending.map((item) => item.expiresAt));
      // 2_147_483_647 ms adalah batas setTimeout; nilai yang lebih besar akan langsung berjalan.
      this.expiryTimer = setTimeout(
        () => this.expireReminders(),
        Math.min(nextExpiry - now + 1, 2_147_483_647),
      );
    }
    this.changeDetector.markForCheck();
  }

  // Membuka Google Form tidak berarti jawaban sudah dikirim, tetapi pengingatnya tetap disingkirkan:
  // pemain sudah menanggapinya, dan Google Form tidak melaporkan kiriman kembali ke game.
  bukaSurvei(item: DatedSurvey): void {
    this.expireReminders();
    if (Date.now() > item.expiresAt) return;
    this.dismissReminder(item);
    window.open(
      googleSurveyUrl({ ...item, display_name: item.display_name || this.namaAkun() }),
      '_blank',
      'noopener,noreferrer',
    );
  }

  // Pending-surveys lama tidak menyertakan nama. Ambil profil akun yang sedang login
  // dari cache sesi; Google Form meminta nama tampilan, dengan username sebagai fallback.
  private namaAkun(): string | undefined {
    try {
      const user = JSON.parse(localStorage.getItem(STORAGE.user) ?? '{}') as {
        displayName?: unknown;
        username?: unknown;
      };
      if (typeof user.displayName === 'string' && user.displayName.trim())
        return user.displayName.trim();
      if (typeof user.username === 'string' && user.username.trim()) return user.username.trim();
    } catch {}
    return undefined;
  }
}
