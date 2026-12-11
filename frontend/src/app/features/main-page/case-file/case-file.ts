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

export type CaseFileTab = 'start' | 'phases' | 'roles' | 'status' | 'win';

// Sama dengan durasi .case-file-leave di case-file.css.
const LEAVE_MS = 160;

interface CaseFileTabOption {
  id: CaseFileTab;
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

// CASE FILE: panduan lengkap dalam map kulit (Mulai, Alur ronde, Role, Status, Menang), dibaca per tab
// atau berurutan lewat tombol Berikutnya. Dipakai di Main (lewat @defer) dan di room; induknya hanya
// membuka dan memulihkan fokus.
@Component({
  selector: 'app-case-file',
  imports: [RoleRevealCard],
  templateUrl: './case-file.html',
  styleUrls: ['./case-file.css', './case-file-panels.css'],
})
export class CaseFile {
  /** Dipancarkan saat pengguna menutup: tombol Tutup, klik latar, atau Escape. */
  @Output() readonly closed = new EventEmitter<void>();

  /** Jumlah peserta meja ini (dari room); baris komposisinya ditandai "Meja ini". */
  @Input() peserta?: number;

  /** Halaman pertama yang dibuka, mis. 'roles' dari pembatas Role di Main. */
  @Input() set tabAwal(tab: CaseFileTab | undefined) {
    if (tab) this.activeCaseTab = tab;
  }

  activeCaseTab: CaseFileTab = 'start';
  readonly komposisi = KOMPOSISI_PERAN;
  // Sedang memainkan animasi tutup; `closed` baru dipancarkan sesudahnya. animate.leave tidak bisa
  // dipakai di sini karena yang dilepas Main adalah komponen ini, bukan elemen di dalamnya.
  leaving = false;

  readonly caseFileTabs: readonly CaseFileTabOption[] = [
    { id: 'start', label: 'Mulai' },
    { id: 'phases', label: 'Alur ronde' },
    { id: 'roles', label: 'Role' },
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

  constructor(@Inject(PLATFORM_ID) private readonly platformId: object) {}

  close(): void {
    if (this.leaving) return;
    this.leaving = true;
    setTimeout(() => this.closed.emit(), LEAVE_MS);
  }

  // Halaman baru selalu dibaca dari atas, baik lewat tab maupun tombol Sebelumnya/Berikutnya.
  selectCaseTab(tab: CaseFileTab): void {
    if (tab === this.activeCaseTab) return;
    this.activeCaseTab = tab;
    this.caseFileBody?.nativeElement.scrollTo?.({ top: 0 });
  }

  get indeksTab(): number {
    return this.caseFileTabs.findIndex((tab) => tab.id === this.activeCaseTab);
  }

  // Tombol Sebelumnya/Berikutnya di kaki berkas: membaca panduan berurutan seperti buku.
  geserTab(langkah: number): void {
    const tujuan = this.caseFileTabs[this.indeksTab + langkah];
    if (tujuan) this.selectCaseTab(tujuan.id);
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
