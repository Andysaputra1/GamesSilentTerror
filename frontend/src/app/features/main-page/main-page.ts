import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  Inject,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { AssetPreloader, MAIN_PAGE_IMAGES } from '../../core/asset-preloader';
import { ProfileMenu } from '../../core/profile-menu';
import { RoleRevealCard } from '../../core/role-reveal-card/role-reveal-card';
import { CaseFile } from './case-file/case-file';
import { RoomService } from '../../core/room.service';
import { SessionService } from '../../core/session.service';
import { ambilPemberitahuan, STORAGE } from '../../core/storage';
import { validateRoomCode, saveRoomSession, DEFAULT_CAPACITY } from '../../shared/room-helpers';
import { SurveyReminder } from './survey-reminder/survey-reminder';

type RoleId = 'hitman' | 'spy' | 'stalker' | 'civilian';

interface RoleCardPreview {
  id: RoleId;
  label: string;
  description: string;
}

// HALAMAN UTAMA: deck kartu role (satu skin tetap per role, SKIN_PER_ROLE) serta buat/gabung room.
// Skin pemain sendiri dipilih di lemari skin halaman room, bukan di sini.
@Component({
  selector: 'app-main-page',
  imports: [RouterLink, ProfileMenu, RoleRevealCard, FormsModule, SurveyReminder, CaseFile],
  templateUrl: './main-page.html',
  styleUrls: ['./main-page.css', './main-page-responsive.css'],
})
export class MainPage implements OnInit, OnDestroy {
  username = 'guest';
  caseFileOpen = false;

  // Status form buat dan gabung room.
  capacity = DEFAULT_CAPACITY;
  createSetupOpen = false;
  joinCode = '';
  error = '';
  busy = false;

  roleDeck: RoleCardPreview[] = [
    {
      id: 'hitman',
      label: 'Hitman',
      description: 'Kuasai malam dengan menyandera warga, lalu bungkam mereka saat siang.',
    },
    {
      id: 'stalker',
      label: 'Stalker',
      description: 'Intai identitas pemain secara privat untuk membaca siapa yang bersembunyi.',
    },
    {
      id: 'spy',
      label: 'Spy',
      description: 'Lindungi satu pemain dari aksi malam dan pilih targetmu dengan cermat.',
    },
    {
      id: 'civilian',
      label: 'Civilian',
      description: 'Tanpa aksi malam—baca alibi, bangun kepercayaan, lalu gunakan suaramu.',
    },
  ];
  readonly capacities = [4, 5, 6, 7, 8, 9, 10] as const;
  deckAnnouncement = '';

  private lastFocusedElement?: HTMLElement;
  private roleDeckShuffleTimer?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(PLATFORM_ID) private readonly platformId: object,
    private readonly router: Router,
    private readonly rooms: RoomService,
    private readonly session: SessionService,
    private readonly destroyRef: DestroyRef,
    private readonly changeDetector: ChangeDetectorRef,
    preloader: AssetPreloader,
  ) {
    // Setelah render pertama di browser: unduh + decode skin, kartu, dan aset Main.
    // Tidak dijalankan saat SSR dan tidak menahan render.
    afterNextRender(() => void preloader.preload(MAIN_PAGE_IMAGES));
  }

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const storedUser = localStorage.getItem(STORAGE.user);
      const user = storedUser ? (JSON.parse(storedUser) as { username?: string }) : null;
      this.username = user?.username || this.username;
    } catch {}
    // Pesan titipan, mis. akun berganti di tab lain sebelum halaman ini dimuat ulang.
    this.error = ambilPemberitahuan();
    this.startRoleDeckShuffle();
    // Profil di browser bisa basi bila diganti dari perangkat lain (nama, skin); server yang menentukan,
    // dan token yang sudah ditolak server langsung dikeluarkan oleh interceptor.
    this.session
      .refreshProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => {} });
  }

  ngOnDestroy(): void {
    this.stopRoleDeckShuffle();
  }

  get activeRole(): RoleCardPreview {
    return this.roleDeck[0]!;
  }

  shuffleRoleDeck(direction: 'previous' | 'next'): void {
    this.rotateRoleDeck(direction);
    this.deckAnnouncement = `Kartu ${this.activeRole.label} sekarang di depan.`;
    this.startRoleDeckShuffle();
  }

  private rotateRoleDeck(direction: 'previous' | 'next'): void {
    if (this.roleDeck.length < 2) return;

    if (direction === 'next') {
      this.roleDeck = [...this.roleDeck.slice(1), this.roleDeck[0]!];
      return;
    }

    this.roleDeck = [this.roleDeck[this.roleDeck.length - 1]!, ...this.roleDeck.slice(0, -1)];
  }

  private startRoleDeckShuffle(): void {
    this.stopRoleDeckShuffle();
    this.roleDeckShuffleTimer = setInterval(() => {
      this.rotateRoleDeck('next');
      this.deckAnnouncement = '';
      this.changeDetector.markForCheck();
    }, 3000);
  }

  private stopRoleDeckShuffle(): void {
    if (!this.roleDeckShuffleTimer) return;
    clearInterval(this.roleDeckShuffleTimer);
    this.roleDeckShuffleTimer = undefined;
  }

  openCaseFile(event: Event): void {
    const trigger = event.currentTarget;
    if (trigger instanceof HTMLElement) this.lastFocusedElement = trigger;
    this.caseFileOpen = true;
  }

  closeCaseFile(): void {
    if (!this.caseFileOpen) return;
    this.caseFileOpen = false;

    if (isPlatformBrowser(this.platformId) && this.lastFocusedElement) {
      queueMicrotask(() => this.lastFocusedElement?.focus());
    }
  }

  openCreateSetup(): void {
    if (this.busy) return;
    this.error = '';
    this.createSetupOpen = true;
  }

  cancelCreateSetup(): void {
    if (this.busy) return;
    this.error = '';
    this.createSetupOpen = false;
  }

  // Buat room dengan kapasitas terpilih, lalu pindah ke lobby.
  onCreateRoom(): void {
    if (this.busy) return;
    this.busy = true;
    this.error = '';

    this.rooms
      .request('POST', '', { capacity: this.capacity })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.busy = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (room) => {
          saveRoomSession(room);
          void this.router.navigateByUrl('/lobby');
        },
        error: (error: HttpErrorResponse) => {
          this.error = error.error?.detail || 'Gagal membuat ruangan.';
        },
      });
  }

  // Gabung lewat kode room, lalu pindah ke lobby. Kode yang salah ditolak sebelum request.
  onJoinRoom(): void {
    if (this.busy) return;

    const hasilValidasi = validateRoomCode(this.joinCode);
    if (!hasilValidasi.valid) {
      this.error = hasilValidasi.error;
      return;
    }

    this.busy = true;
    this.error = '';

    this.rooms
      .request('POST', '/join', { code: hasilValidasi.code })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.busy = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (room) => {
          saveRoomSession(room);
          void this.router.navigateByUrl('/lobby');
        },
        error: (error: HttpErrorResponse) => {
          this.error = error.error?.detail || 'Gagal bergabung ke ruangan.';
        },
      });
  }
}
