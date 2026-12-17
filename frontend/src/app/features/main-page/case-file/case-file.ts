import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Inject,
  Input,
  Output,
  PLATFORM_ID,
  ViewChild,
} from '@angular/core';
import { RoleRevealCard } from '../../../core/role-reveal-card/role-reveal-card';
import { STORAGE } from '../../../core/storage';
import { CaseFileNotes } from './case-file-notes';
import { VERSI_CATATAN } from './catatan';

// Empat tab berkas, sama dengan empat pembatas binder di lobby.
export type CaseFileTab = 'panduan' | 'roles' | 'updates' | 'riset';
// Halaman di dalam tab Panduan, dibaca berurutan lewat kaki berkas.
export type HalamanPanduan = 'start' | 'phases' | 'status' | 'win';

// Sama dengan durasi .case-file-leave di case-file.css.
const LEAVE_MS = 160;

interface PilihanTab<T> {
  id: T;
  label: string;
}

// Komposisi role per jumlah peserta: sama dengan KOMPOSISI_PERAN di backend/app/game/match_engine.py
// (Civilian mengisi kursi sisanya).
export const KOMPOSISI_PERAN: readonly {
  peserta: number;
  hitman: number;
  spy: number;
  stalker: number;
  civilian: number;
}[] = [4, 5, 6, 7, 8, 9, 10].map((peserta) => {
  const hitman = peserta >= 7 ? 2 : 1;
  const spy = peserta >= 7 ? 2 : 1;
  return { peserta, hitman, spy, stalker: 1, civilian: peserta - hitman - spy - 1 };
});

// CASE FILE (berkas meja): satu pop-up dengan empat tab, Panduan, Role, Updates, dan Riset, supaya pemain bisa
// berpindah tanpa menutup dan membuka lagi. Panduan berisi empat halaman (Mulai, Alur ronde, Status, Menang) yang
// dibaca berurutan lewat kaki berkas. Dipakai di room (pembatas binder) dan di Main (terbuka sendiri sesudah login
// pertama, lewat @defer); induknya hanya membuka dan memulihkan fokus.
@Component({
  selector: 'app-case-file',
  imports: [RoleRevealCard, CaseFileNotes],
  templateUrl: './case-file.html',
  styleUrls: ['./case-file.css', './case-file-panels.css'],
})
export class CaseFile {
  /** Dipancarkan saat pengguna menutup: tombol Tutup, klik latar, atau Escape. */
  @Output() readonly closed = new EventEmitter<void>();

  /** Jumlah peserta meja ini (dari room); baris komposisinya ditandai "Meja ini". */
  @Input() peserta?: number;

  /** Tab pertama yang dibuka, mis. 'roles' dari pembatas Role di lobby. */
  @Input() set tabAwal(tab: CaseFileTab | undefined) {
    if (!tab) return;
    this.activeCaseTab = tab;
    if (tab === 'updates') this.tandaiCatatanDibaca();
  }

  activeCaseTab: CaseFileTab = 'panduan';
  halaman: HalamanPanduan = 'start';
  // Titik merah di tab Updates sampai catatan versi ini dibuka di perangkat ini.
  adaCatatanBaru = false;
  readonly komposisi = KOMPOSISI_PERAN;
  // Sedang memainkan animasi tutup; `closed` baru dipancarkan sesudahnya. animate.leave tidak bisa
  // dipakai di sini karena yang dilepas Main adalah komponen ini, bukan elemen di dalamnya.
  leaving = false;

  readonly caseFileTabs: readonly PilihanTab<CaseFileTab>[] = [
    { id: 'panduan', label: 'Panduan' },
    { id: 'roles', label: 'Role' },
    { id: 'updates', label: 'Updates' },
    { id: 'riset', label: 'Riset' },
  ];

  readonly halamanPanduan: readonly PilihanTab<HalamanPanduan>[] = [
    { id: 'start', label: 'Mulai' },
    { id: 'phases', label: 'Alur ronde' },
    { id: 'status', label: 'Status' },
    { id: 'win', label: 'Menang' },
  ];

  @ViewChild('caseFileDialog') private caseFileDialog?: ElementRef<HTMLElement>;
  @ViewChild('caseFileBody') private caseFileBody?: ElementRef<HTMLElement>;

  // Fokus awal ke tombol Tutup agar keyboard dan pembaca layar langsung berada di dalam dialog.
  @ViewChild('caseFileClose')
  set caseFileClose(button: ElementRef<HTMLButtonElement> | undefined) {
    if (!button || !isPlatformBrowser(this.platformId)) return;
    queueMicrotask(() => button.nativeElement.focus());
  }

  constructor(@Inject(PLATFORM_ID) private readonly platformId: object) {
    if (!isPlatformBrowser(platformId)) return;
    try {
      this.adaCatatanBaru = localStorage.getItem(STORAGE.notesSeen) !== VERSI_CATATAN;
    } catch {}
  }

  close(): void {
    if (this.leaving) return;
    this.leaving = true;
    setTimeout(() => this.closed.emit(), LEAVE_MS);
  }

  // Tab atau halaman baru selalu dibaca dari atas. Panduan dibuka lagi di halaman terakhir yang dibaca.
  selectCaseTab(tab: CaseFileTab): void {
    if (tab === this.activeCaseTab) return;
    this.activeCaseTab = tab;
    if (tab === 'updates') this.tandaiCatatanDibaca();
    this.gulirKeAtas();
  }

  pilihHalaman(halaman: HalamanPanduan): void {
    if (halaman === this.halaman) return;
    this.halaman = halaman;
    this.gulirKeAtas();
  }

  get indeksHalaman(): number {
    return this.halamanPanduan.findIndex((halaman) => halaman.id === this.halaman);
  }

  // Tombol Sebelumnya/Berikutnya di kaki berkas: membaca panduan berurutan seperti buku.
  geserHalaman(langkah: number): void {
    const tujuan = this.halamanPanduan[this.indeksHalaman + langkah];
    if (tujuan) this.pilihHalaman(tujuan.id);
  }

  private gulirKeAtas(): void {
    this.caseFileBody?.nativeElement.scrollTo?.({ top: 0 });
  }

  // Updates yang sudah dibuka dianggap terbaca untuk versi catatan ini (pembatas lobby membaca kunci yang sama).
  private tandaiCatatanDibaca(): void {
    this.adaCatatanBaru = false;
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem(STORAGE.notesSeen, VERSI_CATATAN);
    } catch {}
  }

  @HostListener('document:keydown.escape', ['$event'])
  closeWithEscape(event: Event): void {
    event.preventDefault();
    this.close();
  }

  // Panah/Home/End berpindah tab (pola tablist WAI-ARIA); fokus ikut ke tab yang baru dipilih.
  onTabKeydown(event: KeyboardEvent, currentIndex: number): void {
    let nextIndex: number | undefined;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % this.caseFileTabs.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + this.caseFileTabs.length) % this.caseFileTabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = this.caseFileTabs.length - 1;
    }

    if (nextIndex === undefined) return;
    event.preventDefault();
    const nextTab = this.caseFileTabs[nextIndex];
    this.selectCaseTab(nextTab.id);

    if (isPlatformBrowser(this.platformId)) {
      queueMicrotask(() => document.getElementById(`case-file-tab-${nextTab.id}`)?.focus());
    }
  }

  // Jebakan fokus: Tab/Shift+Tab berputar di dalam dialog selama terbuka.
  onDialogKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;

    const dialog = this.caseFileDialog?.nativeElement;
    if (!dialog) return;

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
      ),
    );
    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const target = event.target as HTMLElement | null;

    if (event.shiftKey && (target === first || !dialog.contains(target))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (target === last || !dialog.contains(target))) {
      event.preventDefault();
      first.focus();
    }
  }
}
