import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { STORAGE } from './storage';

export type UkuranChat = 'kecil' | 'sedang' | 'besar';

export interface Pengaturan {
  kurangiAnimasi: boolean;
  ukuranChat: UkuranChat;
}

const BAWAAN: Pengaturan = { kurangiAnimasi: false, ukuranChat: 'sedang' };
const UKURAN_CHAT: readonly UkuranChat[] = ['kecil', 'sedang', 'besar'];

// PENGATURAN PERANGKAT: disimpan di localStorage (bukan akun) lalu dipasang sebagai atribut <html>, jadi semua
// halaman ikut lewat styles.css tanpa menyuntik service ini: data-animasi="kurangi" mematikan animasi dan
// transisi, data-chat mengatur --chat-skala teks chat di meja.
@Injectable({ providedIn: 'root' })
export class PengaturanService {
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly nilai = signal<Pengaturan>(this.baca());

  // Dipanggil App saat mulai dan oleh ubah(); SSR tidak menyentuh <html>.
  terapkan(): void {
    if (!this.browser) return;
    const { kurangiAnimasi, ukuranChat } = this.nilai();
    const data = this.document.documentElement.dataset;
    if (kurangiAnimasi) data['animasi'] = 'kurangi';
    else delete data['animasi'];
    if (ukuranChat === 'sedang') delete data['chat'];
    else data['chat'] = ukuranChat;
  }

  ubah(perubahan: Partial<Pengaturan>): void {
    this.nilai.update((lama) => ({ ...lama, ...perubahan }));
    this.terapkan();
    if (!this.browser) return;
    try {
      localStorage.setItem(STORAGE.settings, JSON.stringify(this.nilai()));
    } catch {
      // Penyimpanan diblokir: pengaturan tetap berlaku sampai halaman dimuat ulang.
    }
  }

  // Animasi dikurangi lewat pengaturan ini atau setelan sistem (prefers-reduced-motion).
  get animasiDikurangi(): boolean {
    if (this.nilai().kurangiAnimasi) return true;
    return this.browser && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }

  // Nilai tersimpan yang rusak atau dari versi lain jatuh ke bawaan per kolom.
  private baca(): Pengaturan {
    if (!this.browser) return BAWAAN;
    try {
      const data = JSON.parse(
        localStorage.getItem(STORAGE.settings) ?? '{}',
      ) as Partial<Pengaturan>;
      return {
        kurangiAnimasi: data.kurangiAnimasi === true,
        ukuranChat: UKURAN_CHAT.includes(data.ukuranChat as UkuranChat)
          ? (data.ukuranChat as UkuranChat)
          : BAWAAN.ukuranChat,
      };
    } catch {
      return BAWAAN;
    }
  }
}
