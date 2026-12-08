import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Inject,
  Output,
  PLATFORM_ID,
  ViewChild,
} from '@angular/core';
import { RoleRevealCard } from '../../../core/role-reveal-card/role-reveal-card';

type CaseFileTab = 'phases' | 'roles' | 'win';

// Sama dengan durasi .case-file-leave di case-file.css.
const LEAVE_MS = 160;

interface CaseFileTabOption {
  id: CaseFileTab;
  label: string;
}

// CASE FILE di Main: panduan meja dalam map kulit (tab fase, role, kondisi menang). Dimuat lewat
// @defer agar gaya dan templatnya tidak menambah bundle awal; Main hanya membuka dan memulihkan fokus.
@Component({
  selector: 'app-case-file',
  imports: [RoleRevealCard],
  templateUrl: './case-file.html',
  styleUrl: './case-file.css',
})
export class CaseFile {
  /** Dipancarkan saat pengguna menutup: tombol Tutup, klik latar, atau Escape. */
  @Output() readonly closed = new EventEmitter<void>();

  activeCaseTab: CaseFileTab = 'phases';
  // Sedang memainkan animasi tutup; `closed` baru dipancarkan sesudahnya. animate.leave tidak bisa
  // dipakai di sini karena yang dilepas Main adalah komponen ini, bukan elemen di dalamnya.
  leaving = false;

  readonly caseFileTabs: readonly CaseFileTabOption[] = [
    { id: 'phases', label: 'Tiga fase' },
    { id: 'roles', label: 'Role' },
    { id: 'win', label: 'Kondisi menang' },
  ];

  @ViewChild('caseFileDialog') private caseFileDialog?: ElementRef<HTMLElement>;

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

  selectCaseTab(tab: CaseFileTab): void {
    this.activeCaseTab = tab;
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
