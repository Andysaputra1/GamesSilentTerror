import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  Component,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  OnDestroy,
  Output,
  PLATFORM_ID,
  signal,
  ViewChild,
} from '@angular/core';
import { PengaturanService, UkuranChat } from '../../../core/pengaturan';

// Jenis lembar yang bisa dibuka. Updates dan Riset pindah ke berkas meja (case-file) sebagai tab.
export type JenisLembar = 'pengaturan';

// LEMBAR HUB: dialog kertas untuk Pengaturan di Main. Memakai <dialog> bawaan (showModal): fokus terkunci di dalam,
// Esc menutup, dan halaman di belakangnya tidak bisa diklik.
@Component({
  selector: 'app-hub-sheet',
  templateUrl: './hub-sheet.html',
  styleUrl: './hub-sheet.css',
})
export class HubSheet implements OnDestroy {
  @Input({ required: true }) jenis!: JenisLembar;
  /** Dipancarkan setelah dialog tertutup: tombol Tutup, klik latar, atau Esc. */
  @Output() readonly closed = new EventEmitter<void>();
  @ViewChild('lembar', { static: true }) private lembar!: ElementRef<HTMLDialogElement>;

  readonly pengaturan = inject(PengaturanService);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly pilihanChat: readonly { id: UkuranChat; label: string }[] = [
    { id: 'kecil', label: 'Kecil' },
    { id: 'sedang', label: 'Sedang' },
    { id: 'besar', label: 'Besar' },
  ];
  // Fullscreen API tidak ada di Safari iPhone: barisnya disembunyikan, bukan tombol mati.
  readonly layarPenuhDidukung =
    this.browser &&
    !!this.document.fullscreenEnabled &&
    typeof this.document.documentElement.requestFullscreen === 'function';
  readonly layarPenuh = signal(this.browser && !!this.document.fullscreenElement);
  private readonly ikutiLayarPenuh = () => this.layarPenuh.set(!!this.document.fullscreenElement);

  constructor() {
    afterNextRender(() => {
      this.document.addEventListener('fullscreenchange', this.ikutiLayarPenuh);
      const dialog = this.lembar.nativeElement;
      // Browser lama/jsdom tanpa showModal: tampil sebagai dialog biasa.
      if (dialog.open) return;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    });
  }

  ngOnDestroy(): void {
    if (this.browser) this.document.removeEventListener('fullscreenchange', this.ikutiLayarPenuh);
  }

  // close() memicu event 'close' -> closed. Tanpa close() (browser lama/jsdom) dipancarkan langsung.
  tutup(): void {
    const dialog = this.lembar.nativeElement;
    if (typeof dialog.close === 'function') dialog.close();
    else {
      dialog.removeAttribute('open');
      this.closed.emit();
    }
  }

  // Klik di latar (elemen <dialog> itu sendiri, di luar kartu) menutup lembar.
  klikLatar(event: MouseEvent): void {
    if (event.target === this.lembar.nativeElement) this.tutup();
  }

  ubahAnimasi(event: Event): void {
    this.pengaturan.ubah({ kurangiAnimasi: (event.target as HTMLInputElement).checked });
  }

  // Harus langsung dari klik (aturan browser). Ditolak perangkat: halaman tetap di jendela biasa.
  async alihkanLayarPenuh(): Promise<void> {
    try {
      if (this.document.fullscreenElement) await this.document.exitFullscreen();
      else await this.document.documentElement.requestFullscreen();
    } catch {}
  }
}
