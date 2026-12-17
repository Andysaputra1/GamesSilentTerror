import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  effect,
  Inject,
  inject,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Router } from '@angular/router';
import { finalize, firstValueFrom } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { AssetPreloader, MAIN_PAGE_IMAGES } from '../../core/asset-preloader';
import { BootLoader } from '../../core/boot-loader';
import { StatusUndanganLayarPenuh } from '../../core/fullscreen-invite';
import { ProfileMenu } from '../../core/profile-menu';
import { RoleRevealCard } from '../../core/role-reveal-card/role-reveal-card';
import { CaseFile } from './case-file/case-file';
import { HubSheet, type JenisLembar } from './hub-sheet/hub-sheet';
import { PengaturanService } from '../../core/pengaturan';
import { Room, RoomService } from '../../core/room.service';
import { SessionService } from '../../core/session.service';
import { ambilPemberitahuan, STORAGE } from '../../core/storage';
import { validateRoomCode, saveRoomSession, DEFAULT_CAPACITY } from '../../shared/room-helpers';
import { SurveyReminder } from './survey-reminder/survey-reminder';

type RoleId = 'hitman' | 'spy' | 'stalker' | 'civilian';

// Main dengan bot: satu pemain + 5 bot (BOT_MAKS di backend).
const KURSI_SOLO = 6;

interface RoleCardPreview {
  id: RoleId;
  label: string;
  description: string;
}

// HALAMAN UTAMA (hub): deck kartu role (satu skin tetap per role, SKIN_PER_ROLE), buat/gabung room, main dengan bot,
// dan Pengaturan di header. Pembatas Panduan/Role/Updates/Riset ada di binder lobby.
// Skin pemain sendiri dipilih di lemari skin halaman room, bukan di sini.
@Component({
  selector: 'app-main-page',
  imports: [
    RouterLink,
    ProfileMenu,
    RoleRevealCard,
    FormsModule,
    SurveyReminder,
    HubSheet,
    CaseFile,
  ],
  templateUrl: './main-page.html',
  styleUrls: ['./main-page.css', './main-page-responsive.css', './main-page-hub.css'],
})
export class MainPage implements OnInit, OnDestroy {
  username = 'guest';
  // Lembar Pengaturan yang terbuka; null = tidak ada. Panduan, Role, Updates, dan Riset ada di berkas meja (lobby).
  lembar: JenisLembar | null = null;
  // Berkas meja terbuka sendiri sekali per akun di perangkat ini, sesudah login pertama. Menunggu layar loading
  // memudar dan undangan layar penuh dijawab, supaya tidak bertumpuk dengan pop-up itu.
  readonly perluBerkasPertama = signal(false);
  readonly berkasTerbuka = signal(false);
  private readonly bootLoader = inject(BootLoader);
  private readonly undanganLayarPenuh = inject(StatusUndanganLayarPenuh);
  menyiapkanSolo = false;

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
    private readonly pengaturan: PengaturanService,
    preloader: AssetPreloader,
  ) {
    // Setelah render pertama di browser: unduh + decode skin, kartu, dan aset Main.
    // Tidak dijalankan saat SSR dan tidak menahan render.
    afterNextRender(() => void preloader.preload(MAIN_PAGE_IMAGES));
    effect(() => {
      if (
        this.perluBerkasPertama() &&
        this.bootLoader.done() &&
        this.undanganLayarPenuh.selesai()
      ) {
        untracked(() => this.bukaBerkasPertama());
      }
    });
  }

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const storedUser = localStorage.getItem(STORAGE.user);
      const user = storedUser ? (JSON.parse(storedUser) as { username?: string }) : null;
      this.username = user?.username || this.username;
    } catch {}
    try {
      this.perluBerkasPertama.set(!localStorage.getItem(this.kunciBerkasPertama));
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

  // Kocokan otomatis berhenti bila animasi dikurangi (Pengaturan atau setelan sistem); tombol ‹ › tetap jalan.
  private startRoleDeckShuffle(): void {
    this.stopRoleDeckShuffle();
    if (this.pengaturan.animasiDikurangi) return;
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

  private get kunciBerkasPertama(): string {
    return `${STORAGE.guideShown}:${this.username}`;
  }

  // Dicatat begitu terbuka: menutup halaman sebelum membaca tidak membuat berkas muncul lagi di kunjungan berikutnya.
  private bukaBerkasPertama(): void {
    this.perluBerkasPertama.set(false);
    try {
      localStorage.setItem(this.kunciBerkasPertama, '1');
    } catch {}
    this.berkasTerbuka.set(true);
  }

  tutupBerkas(): void {
    this.berkasTerbuka.set(false);
  }

  // Buka lembar hub (di halaman ini: Pengaturan dari tombol roda gigi).
  bukaLembar(jenis: JenisLembar, event: Event): void {
    const trigger = event.currentTarget;
    if (trigger instanceof HTMLElement) this.lastFocusedElement = trigger;
    this.lembar = jenis;
  }

  tutupLembar(): void {
    if (!this.lembar) return;
    const dariPengaturan = this.lembar === 'pengaturan';
    this.lembar = null;
    // Pengaturan animasi mungkin berubah: jalankan atau hentikan kocokan deck sesuai nilai baru.
    if (dariPengaturan) this.startRoleDeckShuffle();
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

  // MAIN DENGAN BOT: buat meja 6 kursi lalu isi 5 bot satu per satu (satu request per bot, seperti "isi cepat"
  // di lobby), kemudian ke lobby untuk memilih skin dan menekan Start. Bila pengisian bot gagal di tengah,
  // room tetap ada: pemain tetap dibawa ke lobby, tempat bot bisa ditambah lagi.
  // Alur: 1 POST /rooms {capacity: 6} -> 2 POST /{code}/bot sampai batas bot atau kursi penuh -> 3 ke /lobby
  async mainDenganBot(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menyiapkanSolo = true;
    this.error = '';
    let room: Room | undefined;
    try {
      room = await firstValueFrom(this.rooms.request('POST', '', { capacity: KURSI_SOLO }));
      saveRoomSession(room);
      while (
        (room.bot_count ?? room.bots.length) < (room.bot_max ?? 5) &&
        room.members.length + (room.bot_count ?? room.bots.length) < (room.capacity ?? KURSI_SOLO)
      ) {
        room = await firstValueFrom(
          this.rooms.request('POST', `/${room.code}/bot`, { aksi: 'tambah' }),
        );
      }
      saveRoomSession(room);
      void this.router.navigateByUrl('/lobby');
    } catch (error) {
      if (room) {
        void this.router.navigateByUrl('/lobby');
      } else {
        this.error =
          (error as HttpErrorResponse).error?.detail || 'Gagal menyiapkan meja dengan bot.';
      }
    } finally {
      this.busy = false;
      this.menyiapkanSolo = false;
      this.changeDetector.markForCheck();
    }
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
