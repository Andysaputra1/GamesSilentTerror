import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Inject,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize, firstValueFrom } from 'rxjs';
import { Room, RoomService } from '../../core/room.service';
import { ProfileMenu } from '../../core/profile-menu';
import { AssetPreloader, SKIN_IDS, skinImageUrl } from '../../core/asset-preloader';
import { SessionService } from '../../core/session.service';
import { forgetRoom, STORAGE } from '../../core/storage';
import { saveRoomSession } from '../../shared/room-helpers';

// Jeda sesudah pilihan skin terakhir sebelum disimpan ke akun (ms).
const JEDA_SIMPAN_SKIN = 450;

// DECORATOR: hubungkan Lobby dengan template, CSS, navigasi, dan binding form.
@Component({
  selector: 'app-lobby',
  imports: [RouterLink, FormsModule, ProfileMenu],
  templateUrl: './lobby.html',
  styleUrls: [
    './lobby.css',
    './lobby-seats.css',
    './lobby-wardrobe.css',
    './lobby-responsive.css',
  ],
})
// CLASS KOMPONEN: mengatur ruangan aktif, roster, pilihan bot, dan masuk chat.
export class Lobby implements OnInit, OnDestroy {
  // STATE/PROPERTY: data ruangan dan status yang ditampilkan di lobby.html.
  username = 'Operative';
  room: Room | null = null;
  error = '';
  busy = false;
  memulai = false; // label PREPARING… hanya untuk permintaan start, bukan tombol bot
  copied = false;
  modeCepat = false;
  capacity = 6;
  helpOpen = false;
  skinSaving = false;
  skinAnnouncement = '';
  skinError = '';
  readonly skins = SKIN_IDS;
  // Lemari skin: skin terakhir yang sudah tersimpan di server, skin yang menunggu disimpan, dan
  // nomor request simpan (respons lama tidak boleh menutup penyimpanan yang lebih baru).
  private skinTersimpan = '';
  private skinMenunggu = '';
  private timerSimpanSkin?: ReturnType<typeof setTimeout>;
  private nomorSimpanSkin = 0;

  // Fokus kembali ke tombol yang membuka Case File setelah overlay ditutup.
  private helpReturnFocus?: HTMLElement;
  @ViewChild('helpClose') private helpClose?: ElementRef<HTMLButtonElement>;
  @ViewChild('helpDialog') private helpDialog?: ElementRef<HTMLElement>;

  // Pratinjau memakai durasi dari server; fallback hanya untuk backend lama sebelum deployment.
  get durations() {
    if (this.room?.match_durations) return this.room.match_durations;
    if (this.room?.phase_durations)
      return this.room.phase_durations[this.modeCepat ? 'quick' : 'standard'];
    const jumlahPemain = this.room
      ? Math.max(4, this.room.members.length + this.room.bots.length)
      : this.capacity;
    return this.modeCepat
      ? {
          day: Math.ceil((jumlahPemain * 10) / 3),
          night: Math.ceil(jumlahPemain * 2.5),
          tribunal: Math.ceil(jumlahPemain * 2.5),
        }
      : {
          day: jumlahPemain * 20,
          night: jumlahPemain * 5,
          tribunal: Math.ceil(jumlahPemain * 7.5) + 30,
        };
  }
  // PRIVATE PROPERTY: simpan timer polling agar dapat dihentikan ketika meninggalkan lobby.
  private timerPolling?: ReturnType<typeof setInterval>;
  // Polling latar tidak memakai `busy`: aplikasi zoneless tidak menggambar ulang tombol saat polling
  // dimulai, jadi klik yang jatuh di tengah polling dulu ditolak diam-diam (tombol bot harus ditekan
  // dua kali). Nomor aksi membuang respons polling yang lebih tua dari klik terakhir.
  private sedangPolling = false;
  private nomorAksiTerakhir = 0;

  // CONSTRUCTOR: Angular menyediakan service ruangan, router, platform, dan fasilitas lifecycle.
  constructor(
    @Inject(PLATFORM_ID) private readonly platformId: object,
    private readonly router: Router,
    private readonly rooms: RoomService,
    private readonly changeDetector: ChangeDetectorRef,
    private readonly destroyRef: DestroyRef,
    private readonly session: SessionService,
    preloader: AssetPreloader,
  ) {
    afterNextRender(() => void preloader.preload(SKIN_IDS.map(skinImageUrl)));
  }

  // LIFECYCLE METHOD: baca sesi browser, ambil kembali ruangan, lalu perbarui roster tiap 3 detik.
  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      this.username =
        JSON.parse(localStorage.getItem(STORAGE.user) ?? '{}').username || this.username;
    } catch {}
    const kodeRoom = sessionStorage.getItem(STORAGE.room);
    // Tampilkan dulu snapshot dari Main (respons create/join barusan) agar layar room tidak
    // menunggu satu round trip; request berikutnya tetap menggantinya dengan data server.
    this.room = this.bacaSnapshotRoom(kodeRoom);
    if (localStorage.getItem(STORAGE.token)) this.restoreRoom();
    else if (kodeRoom) this.kirimPermintaanRoom('GET', '/' + encodeURIComponent(kodeRoom));
    // Tab tersembunyi tidak polling; saat tab tampil lagi, monitor /active di App yang memindahkan ke game bila
    // pertandingan sudah dimulai.
    this.timerPolling = setInterval(() => {
      if (this.room && !this.busy && !this.skinSaving && !this.sedangPolling && !document.hidden)
        this.kirimPermintaanRoom('GET', '/' + this.room.code, undefined, true);
    }, 3000);
  }

  // Nama tampilan host; username hanya cadangan untuk snapshot lama tanpa label.
  get ownerLabel(): string {
    const owner = this.room?.members.find((member) => member.name === this.room?.owner);
    return owner?.label || this.room?.owner || '';
  }

  // Foto skin pemain untuk roster; skin kosong memakai skin bawaan yang sama dengan game.
  skinUrl(skinId: string | undefined): string {
    return skinImageUrl(skinId || 'dexter');
  }

  skinLabel(skinId: string): string {
    return skinId[0]!.toUpperCase() + skinId.slice(1);
  }

  get currentMember() {
    return this.room?.members.find((member) => member.name === this.username);
  }

  // Kursi kosong di grid roster (kapasitas dikurangi manusia dan bot).
  get kursiKosong(): number[] {
    const room = this.room;
    if (!room) return [];
    const terisi = room.members.length + room.bots.length;
    return Array.from({ length: Math.max(0, (room.capacity ?? this.capacity) - terisi) }, (_, i) => i);
  }

  // Kolom grid kursi: kapasitas 4 jadi 2x2, 5-6 jadi 3 kolom, 7 ke atas 4 kolom, jadi kursi tetap
  // cukup besar untuk potret dan nama di halaman binder yang sempit.
  get kolomKursi(): number {
    const kapasitas = this.room?.capacity ?? this.capacity;
    return Math.min(4, Math.max(2, Math.ceil(kapasitas / 2)));
  }

  // Skin yang sedang dipakai pemain ini di roster (berubah langsung saat dipilih di lemari).
  get mySkin(): string {
    return this.currentMember?.skin_id || 'dexter';
  }

  // Lemari hanya bisa dipakai di lobby; saat pertandingan berjalan skin sudah dibekukan server.
  get wardrobeLocked(): boolean {
    return !this.room || this.room.phase !== 'lobby' || !this.currentMember;
  }

  // LEMARI SKIN: klik atau panah langsung memakaikan skin di roster (optimistis), lalu simpan sekali ke
  // akun sesudah pemain berhenti memilih JEDA_SIMPAN_SKIN ms, jadi menggulir enam skin hanya satu request.
  // Selama itu polling ditahan (skinSaving) dan nomor aksi dinaikkan supaya snapshot lama yang sedang
  // dalam perjalanan tidak mengembalikan avatar sebelumnya.
  // Alur: 1 boleh ganti? -> 2 pakai di roster -> 3 tunda simpan -> 4 PUT /auth/skin
  //                                                            \> 4.1 gagal: kembali ke skin tersimpan
  pilihSkin(skinId: string): void {
    if (this.wardrobeLocked || this.busy || skinId === this.mySkin) return;
    if (!this.skinSaving) this.skinTersimpan = this.mySkin;
    this.pakaiSkin(skinId);
    this.skinSaving = true;
    this.skinError = '';
    this.skinAnnouncement = '';
    ++this.nomorAksiTerakhir;
    clearTimeout(this.timerSimpanSkin);
    this.skinMenunggu = skinId;
    this.timerSimpanSkin = setTimeout(() => this.simpanSkin(), JEDA_SIMPAN_SKIN);
  }

  // Panah kiri/kanan (atau atas/bawah), Home, dan End berpindah skin seperti grup radio biasa.
  onWardrobeKeydown(event: KeyboardEvent): void {
    const langkah: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const sekarang = SKIN_IDS.findIndex((id) => id === this.mySkin);
    let indeks: number;
    if (event.key in langkah)
      indeks = (sekarang + langkah[event.key]! + SKIN_IDS.length) % SKIN_IDS.length;
    else if (event.key === 'Home') indeks = 0;
    else if (event.key === 'End') indeks = SKIN_IDS.length - 1;
    else return;
    event.preventDefault();
    const skin = SKIN_IDS[indeks]!;
    this.pilihSkin(skin);
    document.getElementById('wardrobe-' + skin)?.focus();
  }

  private simpanSkin(): void {
    const skinId = this.skinMenunggu;
    this.timerSimpanSkin = undefined;
    this.skinMenunggu = '';
    const nomor = ++this.nomorSimpanSkin;
    this.session
      .updateSkin(skinId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.skinTersimpan = saved;
          // Pilihan yang lebih baru masih menunggu: biarkan yang terakhir yang mengakhiri penyimpanan.
          if (nomor !== this.nomorSimpanSkin || this.timerSimpanSkin) return;
          this.skinSaving = false;
          if (this.room) saveRoomSession(this.room);
          this.skinAnnouncement = `Skin ${this.skinLabel(saved)} tersimpan di akunmu.`;
          this.changeDetector.markForCheck();
        },
        error: () => {
          if (nomor !== this.nomorSimpanSkin || this.timerSimpanSkin) return;
          this.skinSaving = false;
          this.pakaiSkin(this.skinTersimpan);
          this.skinError = 'Gagal menyimpan skin. Coba lagi.';
          this.changeDetector.markForCheck();
        },
      });
  }

  // Ganti skin pemain ini saja di roster; pemain lain tidak disentuh.
  private pakaiSkin(skinId: string): void {
    if (!this.room || !skinId) return;
    this.room = {
      ...this.room,
      members: this.room.members.map((member) =>
        member.name === this.username ? { ...member, skin_id: skinId } : member,
      ),
    };
  }

  // Snapshot room tab ini hanya dipakai bila kodenya sama dengan pointer room yang aktif.
  private bacaSnapshotRoom(code: string | null): Room | null {
    if (!code) return null;
    try {
      const room = JSON.parse(sessionStorage.getItem(STORAGE.roomSnapshot) ?? 'null');
      const valid = room?.code === code && Array.isArray(room.members) && Array.isArray(room.bots);
      return valid ? (room as Room) : null;
    } catch {
      return null;
    }
  }

  // LIFECYCLE METHOD: hentikan polling saat komponen dilepas agar tidak berjalan di belakang.
  ngOnDestroy(): void {
    if (this.timerPolling) clearInterval(this.timerPolling);
    // Pindah halaman sebelum jeda simpan habis: kirim pilihan terakhir tanpa menunggu jawabannya.
    if (this.timerSimpanSkin) {
      clearTimeout(this.timerSimpanSkin);
      this.session.updateSkin(this.skinMenunggu).subscribe({ error: () => {} });
    }
  }

  // Case File adalah overlay agar aturan lengkap tidak mengambil tinggi waiting room.
  openHelp(event?: Event): void {
    this.helpReturnFocus =
      event?.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
    this.helpOpen = true;
    queueMicrotask(() => this.helpClose?.nativeElement.focus());
  }

  closeHelp(): void {
    if (!this.helpOpen) return;
    this.helpOpen = false;
    queueMicrotask(() => this.helpReturnFocus?.focus());
  }

  @HostListener('document:keydown.escape')
  closeHelpOnEscape(): void {
    this.closeHelp();
  }

  // Case File bersifat modal: Tab dan Shift+Tab tetap berputar di dalam dialog.
  @HostListener('document:keydown', ['$event'])
  jagaFokusDalamPanduan(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !this.helpOpen || !this.helpDialog) return;
    const focusable = Array.from(
      this.helpDialog.nativeElement.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const elemenAktif = document.activeElement;
    if (event.shiftKey && elemenAktif === first) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (elemenAktif === last || !this.helpDialog.nativeElement.contains(elemenAktif))
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  // Jumlah bot yang ikut dan batasnya (BOT_MAKS di backend); snapshot lama tanpa angka ini memakai daftar bot.
  get jumlahBot(): number {
    return this.room?.bot_count ?? this.room?.bots.length ?? 0;
  }

  get batasBot(): number {
    return this.room?.bot_max ?? 5;
  }

  // Tombol bot aktif hanya untuk host di lobby dan selama tidak ada permintaan yang berjalan.
  // Alur: 1 host, lobby, tidak sibuk? -> 2.1.1 tambah: di bawah batas dan masih ada kursi kosong
  //                                   \> 2.2.1 kurangi: masih ada bot
  bisaUbahBot(aksi: 'tambah' | 'kurangi'): boolean {
    const room = this.room;
    if (!room || this.busy || this.skinSaving || room.owner !== this.username || room.phase !== 'lobby') return false;
    if (aksi === 'kurangi') return this.jumlahBot > 0;
    const kursiTerisi = room.members.length + this.jumlahBot;
    return this.jumlahBot < this.batasBot && kursiTerisi < (room.capacity ?? this.capacity);
  }

  // METHOD EVENT TOMBOL: sekali tekan menambah atau mengurangi satu bot. `busy` menahan klik kedua sampai respons
  // datang; izin host, batas, dan kursi kosong tetap dicek backend.
  // Alur: 1 tombol boleh dipakai? -> 2 POST /bot {aksi} -> 3 snapshot baru menggantikan room
  ubahBot(aksi: 'tambah' | 'kurangi'): void {
    if (!this.room || !this.bisaUbahBot(aksi)) return;
    this.memulai = false;
    this.kirimPermintaanRoom('POST', '/' + this.room.code + '/bot', { aksi });
  }

  // Isi kursi yang tersedia dengan bot berurutan sampai penuh, tanpa mengirim request bersamaan.
  async isiBotCepat(): Promise<void> {
    const awal = this.room;
    if (!awal || !this.bisaUbahBot('tambah')) return;

    this.busy = true;
    this.memulai = false;
    this.error = '';
    const nomorAksi = ++this.nomorAksiTerakhir;
    try {
      let roomAktif = awal;
      while (
        roomAktif.bots.length < (roomAktif.bot_max ?? 5) &&
        roomAktif.members.length + roomAktif.bots.length < (roomAktif.capacity ?? this.capacity)
      ) {
        roomAktif = await firstValueFrom(
          this.rooms.request('POST', '/' + roomAktif.code + '/bot', { aksi: 'tambah' }),
        );
        if (nomorAksi !== this.nomorAksiTerakhir) return;
        this.room = roomAktif;
        sessionStorage.setItem(STORAGE.room, roomAktif.code);
      }
    } catch (error) {
      const httpError = error as HttpErrorResponse;
      this.error = httpError.error?.detail || 'Server belum bisa dihubungi. Coba lagi.';
      if (httpError.status === 401) {
        localStorage.removeItem(STORAGE.token);
        void this.router.navigateByUrl('/login');
      }
    } finally {
      this.busy = false;
      this.changeDetector.markForCheck();
    }
  }

  // START: backend memeriksa host/jumlah peserta lalu mengacak role.
  startGame(): void {
    if (!this.room || this.busy || this.skinSaving) return;
    this.memulai = true;
    this.kirimPermintaanRoom('POST', '/' + this.room.code + '/start', { quick: this.modeCepat });
  }

  // Keluar hanya dari lobby atau game selesai; tidak mengeluarkan pemain lain.
  leaveRoom(): void {
    if (!this.room || this.busy || this.skinSaving) return;
    this.busy = true;
    this.rooms
      .request('POST', '/' + this.room.code + '/leave')
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.busy = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: () => {
          this.room = null;
          this.error = '';
          this.copied = false;
          forgetRoom();
          void this.router.navigateByUrl('/main');
        },
        error: (error: HttpErrorResponse) => {
          this.error = error.error?.detail || 'Gagal keluar ruangan.';
        },
      });
  }

  // Ambil keanggotaan terbaru dari server dan pulihkan tampilan lobby setelah login ulang.
  restoreRoom(): void {
    if (this.busy || this.skinSaving) return;
    this.busy = true;
    this.rooms
      .current()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.busy = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (room) => {
          this.room = room;
          this.error = '';
          if (room) saveRoomSession(room);
          else forgetRoom();
        },
        error: (error: HttpErrorResponse) => {
          this.error = 'Ruangan belum bisa dipulihkan. Coba muat ulang.';
          if (error.status === 401) void this.router.navigateByUrl('/login');
        },
      });
  }

  // ASYNC METHOD: tunggu penyalinan kode ke clipboard; berikan pesan jika browser menolaknya.
  async copyCode(): Promise<void> {
    if (!this.room) return;
    try {
      await navigator.clipboard.writeText(this.room.code);
      this.copied = true;
    } catch {
      this.error = 'Salin kode ruangan secara manual.';
    }
    this.changeDetector.markForCheck();
  }

  // METHOD EVENT TOMBOL: simpan ruangan dan tanda navigasi pada tab ini, lalu buka /game.
  // Tanda lokal bukan otorisasi backend; koneksi chat tetap memeriksa token dan keanggotaan.
  enterGame(): void {
    if (!this.room || this.busy || this.skinSaving) return;
    saveRoomSession(this.room);
    sessionStorage.setItem(STORAGE.gameEntry, 'allowed');
    void this.router.navigateByUrl('/game');
  }

  // PRIVATE METHOD: jalankan Observable dari RoomService, kelola loading dan hasil/error.
  // takeUntilDestroyed membatalkan subscription saat komponen dilepas; finalize membuka UI.
  private kirimPermintaanRoom(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    pollingLatar = false,
  ): void {
    const nomorAksi = pollingLatar ? this.nomorAksiTerakhir : ++this.nomorAksiTerakhir;
    if (pollingLatar) this.sedangPolling = true;
    else this.busy = true;
    this.rooms
      .request(method, path, body)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          if (pollingLatar) this.sedangPolling = false;
          else this.busy = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (room) => {
          // Pengguna menekan tombol saat polling berjalan: snapshot polling sudah basi.
          if (nomorAksi !== this.nomorAksiTerakhir) return;
          // Tab di latar bisa melewatkan layar persiapan yang singkat: fase apa pun selain lobby berarti mulai.
          const baruDimulai = this.room?.phase === 'lobby' && room.phase !== 'lobby';
          this.room = room;
          this.error = '';
          sessionStorage.setItem(STORAGE.room, room.code);
          // Host maupun anggota lain langsung masuk ke layar persiapan begitu pertandingan dimulai.
          if (path.endsWith('/start') || baruDimulai) {
            this.busy = false;
            this.enterGame();
          }
        },
        error: (error: HttpErrorResponse) => {
          this.error = error.error?.detail || 'Server belum bisa dihubungi. Coba lagi.';
          if (error.status === 401) {
            localStorage.removeItem(STORAGE.token);
            void this.router.navigateByUrl('/login');
          }
          if (method === 'GET' && error.status === 400) {
            this.room = null;
            sessionStorage.removeItem(STORAGE.room);
          }
        },
      });
  }
}
