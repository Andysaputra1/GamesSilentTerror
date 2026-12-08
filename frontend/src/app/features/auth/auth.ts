import { backendUrl } from '../../core/backend-url';
import { ambilPemberitahuan, STORAGE } from '../../core/storage';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  Inject,
  PLATFORM_ID,
  OnInit,
  signal,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  catchError,
  exhaustMap,
  filter,
  finalize,
  firstValueFrom,
  fromEvent,
  interval,
  map,
  merge,
  of,
  TimeoutError,
  timeout,
} from 'rxjs';
import { BootLoader } from '../../core/boot-loader';
import { loadGoogleIdentity } from '../../core/google-identity';
import { namaTampilanBerhuruf, pesanNamaTampilanDitolak } from '../../core/nama-tampilan';
import { profileCountdown, PROFILE_COUNTDOWN_TARGET } from '../../core/profile-countdown';

// Respons login dan daftar dari API; nama field mengikuti backend (snake_case).
interface LoginResponse {
  access_token: string;
  expires_at: string;
  user: { username: string; display_name: string; skin_id?: string };
}

// Nonce Google berlaku lima menit di server (NonceStore.BERLAKU_DETIK); tombol disiapkan ulang sesudah empat menit.
const NONCE_GOOGLE_SEGAR_MS = 4 * 60_000;

// DECORATOR: sambungkan class Auth ke HTML/CSS login dan aktifkan binding form.
@Component({
  selector: 'app-auth',
  imports: [FormsModule],
  templateUrl: './auth.html',
  styleUrl: './auth.scss',
})
// CLASS KOMPONEN: mengatur perilaku halaman login, bukan memeriksa password di database.
export class Auth implements OnInit, AfterViewInit {
  readonly countdown = signal(['--', '--', '--', '--', '--']);
  readonly countdownEnded = signal(false);
  readonly countdownLabels = ['BULAN', 'HARI', 'JAM', 'MENIT', 'DETIK'];
  backendStatus: 'checking' | 'online' | 'offline' = 'checking';

  // KONTAK WA: link ke WhatsApp untuk menyalakan server jika halaman login offline.
  readonly serverContactUrlAndy =
    'https://wa.me/6281995247372?text=' +
    encodeURIComponent(
      'Bro Andy, tolong nyalakan server Silent Terror ya. Status di halaman login sedang offline. Terima kasih!',
    );
  readonly serverContactUrlKimberly =
    'https://wa.me/6281230242435?text=' +
    encodeURIComponent(
      'Hi Kim, offline nih server game Silent Terrornya. Tolong bantu nyalakan dong, thanks!',
    );
  // STATE/PROPERTY: data input dan status UI yang dibaca oleh auth.html.
  username = '';
  password = '';
  errorMessage = '';
  isSubmitting = false;
  passwordVisible = false;
  registerName = '';
  registerDisplayName = '';
  registerPassword = '';
  registerPasswordVerify = '';
  registerError = '';
  googleError = '';
  googleLoading = false;
  googleReady = false;
  // Waktu nonce tombol Google sekarang diambil (Date.now); dipakai untuk menyiapkan ulang sebelum kedaluwarsa.
  private nonceGoogleDiambil = 0;
  // Google memang tidak tersedia di sini (Client ID kosong / LAN HTTP): coba ulang tidak membantu,
  // jadi tampil sebagai catatan kecil, bukan galat merah dengan tombol "coba lagi".
  googleDisabled = false;
  @ViewChild('googleButton') googleButton!: ElementRef<HTMLElement>;

  // REGISTER: validasi konfirmasi; backend tetap memvalidasi dan menangani duplikat.
  register(): void {
    if (!isPlatformBrowser(this.platformId) || this.isSubmitting) return;
    this.registerError = '';

    // INPUT: isian form yang sudah dirapikan
    const username = this.registerName.trim();
    const displayName = this.registerDisplayName.trim();

    // PROSES: hentikan di browser bila isian belum memenuhi syarat
    if (!/^[A-Za-z0-9_]{3,40}$/.test(username)) {
      this.registerError = 'Username harus 3–40 huruf, angka, atau underscore.';
      return;
    }
    if (
      !displayName ||
      Array.from(displayName).length > 100 ||
      /[\p{Cc}\p{Cf}\p{Cs}]/u.test(displayName)
    ) {
      this.registerError = 'Isi nama lengkap 1–100 karakter tanpa karakter kontrol.';
      return;
    }
    if (!namaTampilanBerhuruf(displayName)) {
      this.registerError = 'Nama lengkap harus memuat huruf atau angka.';
      return;
    }
    if (
      this.registerPassword.length < 10 ||
      this.registerPassword.length > 128 ||
      this.registerPassword !== this.registerPasswordVerify
    ) {
      this.registerError = 'Password 10–128 karakter dan konfirmasinya harus sama.';
      return;
    }

    // OUTPUT: kirim ke backend; berhasil daftar langsung dianggap login
    this.isSubmitting = true;
    this.http
      .post<LoginResponse>(this.backendUrl + '/api/auth/register', {
        username,
        display_name: displayName,
        password: this.registerPassword,
        password_confirmation: this.registerPasswordVerify,
      })
      .pipe(
        timeout(15000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.isSubmitting = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (response) => {
          this.registerPassword = this.registerPasswordVerify = '';
          this.completeLogin(response);
        },
        error: (error: unknown) => {
          this.registerError =
            error instanceof HttpErrorResponse && error.status === 409
              ? 'Username sudah digunakan. Pilih username lain atau login.'
              : (pesanNamaTampilanDitolak(error) ?? this.describeLoginError(error));
        },
      });
  }

  // Gunakan resolver URL bersama untuk request login biasa dan Google.
  private get backendUrl(): string {
    return backendUrl();
  }

  // Siapkan satu tombol resmi Google yang langsung bisa diklik. Button flow
  // tidak boleh dipicu secara programatik oleh tombol custom, jadi tombol
  // resmi dirender otomatis sejak halaman login selesai dimuat.
  // `perbarui`: tombol yang sudah tampil disiapkan ulang dengan nonce baru; tombol lama tetap terlihat sampai selesai.
  async siapkanTombolGoogle(perbarui = false): Promise<void> {
    if (
      !isPlatformBrowser(this.platformId) ||
      this.googleLoading ||
      (this.googleReady && !perbarui) ||
      this.isSubmitting
    )
      return;
    this.googleError = '';
    this.googleDisabled = false;
    this.googleLoading = true;
    try {
      // INPUT: client ID dan nonce sekali pakai dari backend
      if (
        location.protocol !== 'https:' &&
        !['localhost', '127.0.0.1'].includes(location.hostname)
      ) {
        this.googleDisabled = true;
        throw new Error(
          'Login Google perlu localhost atau domain HTTPS. Untuk LAN HTTP gunakan login biasa.',
        );
      }
      const config = await firstValueFrom(
        this.http
          .get<{ client_id: string }>(this.backendUrl + '/api/auth/google/config')
          .pipe(timeout(15000)),
      );
      if (!config.client_id) {
        this.googleDisabled = true;
        throw new Error('Login Google belum diaktifkan pengelola.');
      }
      const challenge = await firstValueFrom(
        this.http
          .post<{ nonce: string }>(this.backendUrl + '/api/auth/google/challenge', {})
          .pipe(timeout(15000)),
      );

      // PROSES: muat library Google dan daftarkan penerima hasil login
      const identity = await loadGoogleIdentity();
      if (this.destroyRef.destroyed) return;
      identity.initialize({
        client_id: config.client_id,
        nonce: challenge.nonce,
        auto_select: false,
        callback: (result) => this.tukarKredensialGoogle(result.credential, challenge.nonce),
      });

      // OUTPUT: tombol resmi Google tampil di halaman
      const wadahTombol = this.googleButton?.nativeElement;
      if (!wadahTombol) {
        throw new Error('Tombol Google belum siap. Muat ulang halaman lalu coba lagi.');
      }
      wadahTombol.replaceChildren();
      // Tombol ikon saja: ringkas dan tidak mengubah lebar kartu saat pesan status muncul.
      identity.renderButton(wadahTombol, {
        theme: 'outline',
        size: 'large',
        type: 'icon',
        shape: 'pill',
      });
      this.googleReady = true;
      this.nonceGoogleDiambil = Date.now();
    } catch (error) {
      this.googleReady = false;
      this.googleError =
        error instanceof HttpErrorResponse
          ? this.describeLoginError(error)
          : error instanceof Error
            ? error.message
            : 'Login Google gagal disiapkan.';
    } finally {
      this.googleLoading = false;
      this.changeDetector.markForCheck();
    }
  }

  // Tukar credential dan nonce Google menjadi sesi aplikasi, lalu bersihkan tombol login.
  private tukarKredensialGoogle(credential: string, nonce: string): void {
    if (this.destroyRef.destroyed || this.isSubmitting) return;
    this.isSubmitting = true;
    let perluSiapkanUlang = false;
    this.http
      .post<LoginResponse>(this.backendUrl + '/api/auth/google', { credential, nonce })
      .pipe(
        timeout(20000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.isSubmitting = false;
          this.googleReady = false;
          this.googleButton?.nativeElement.replaceChildren();
          this.changeDetector.markForCheck();
          if (perluSiapkanUlang && !this.destroyRef.destroyed) void this.siapkanTombolGoogle();
        }),
      )
      .subscribe({
        next: (response) => this.completeLogin(response),
        error: (error: unknown) => {
          perluSiapkanUlang = true;
          this.googleError =
            error instanceof HttpErrorResponse && error.status === 409
              ? 'Email sudah terdaftar. Gunakan metode login awal.'
              : 'Login Google gagal atau kedaluwarsa. Silakan coba lagi.';
        },
      });
  }

  // CONSTANT MILIK INSTANCE: batas tunggu login; private berarti dipakai di dalam class.
  private readonly loginTimeoutMs = 15_000;

  // CONSTRUCTOR: Angular menyediakan HTTP, lifecycle, pembaruan view, layar loading, dan platform.
  constructor(
    private readonly http: HttpClient,
    private readonly destroyRef: DestroyRef,
    private readonly changeDetector: ChangeDetectorRef,
    private readonly bootLoader: BootLoader,
    @Inject(PLATFORM_ID) private readonly platformId: object,
  ) {}

  // Mulai hitung mundur, lalu periksa kesiapan backend saat halaman dibuka, tiap 30 detik, dan saat
  // koneksi/fokus kembali. Request tidak ditumpuk; teardown komponen membatalkan polling dan request
  // yang masih berjalan.
  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const updateCountdown = () => {
      const now = Date.now();
      this.countdown.set(profileCountdown(now));
      this.countdownEnded.set(now >= PROFILE_COUNTDOWN_TARGET);
    };
    updateCountdown();
    // Hitung ulang dari waktu absolut; hentikan timer saat halaman login ditinggalkan.
    const countdownTimer = setInterval(updateCountdown, 1000);
    this.destroyRef.onDestroy(() => clearInterval(countdownTimer));
    merge(
      of(null),
      interval(30_000),
      fromEvent(window, 'online'),
      fromEvent(window, 'offline'),
      fromEvent(window, 'focus'),
    )
      .pipe(
        exhaustMap(() =>
          this.http
            .get<{ ready?: boolean }>(`${this.backendUrl}/ready`, {
              params: { check: Date.now() },
            })
            .pipe(
              timeout(8_000),
              map((response) => response?.ready === true),
              catchError(() => of(false)),
            ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((ready) => {
        this.backendStatus = ready ? 'online' : 'offline';
        this.changeDetector.markForCheck();
      });
    // Nonce Google kedaluwarsa lima menit setelah diambil: siapkan ulang tombol yang sudah berumur empat menit, dicek
    // tiap 30 detik dan saat tab kembali fokus. Tidak saat jendela kehilangan fokus, karena pop-up Google mungkin
    // sedang terbuka dan masih memakai nonce lama.
    merge(interval(30_000), fromEvent(window, 'focus'))
      .pipe(
        filter(
          () =>
            this.googleReady &&
            document.hasFocus() &&
            Date.now() - this.nonceGoogleDiambil >= NONCE_GOOGLE_SEGAR_MS,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => void this.siapkanTombolGoogle(true));
    // Pesan titipan dari halaman sebelumnya, mis. sesi berakhir atau logout saat server mati.
    this.errorMessage = ambilPemberitahuan();
  }

  ngAfterViewInit(): void {
    // Jalankan setelah siklus render selesai agar spinner/button tidak memicu
    // perubahan state di tengah pemeriksaan Angular.
    queueMicrotask(() => {
      if (!this.destroyRef.destroyed) void this.siapkanTombolGoogle();
    });
  }

  // Status koneksi hanya mengikuti respons readiness, bukan hasil validasi akun pengguna.
  get statusLabel(): string {
    if (this.backendStatus === 'checking') return 'MEMERIKSA SERVER…';
    return this.backendStatus === 'online' ? 'SYSTEM ONLINE' : 'SYSTEM OFFLINE';
  }

  // METHOD EVENT FORM: validasi input, kirim POST login, lalu tangani sukses/gagal.
  // Form dikunci selama request dan selalu dibuka kembali melalui finalize.
  kirimLogin(): void {
    if (!isPlatformBrowser(this.platformId) || this.isSubmitting) return;

    this.username = this.username.trim();
    this.errorMessage = this.validateCredentials();
    if (this.errorMessage) return;

    this.isSubmitting = true;
    const baseUrl = backendUrl();
    this.http
      .post<LoginResponse>(`${baseUrl}/api/auth/login`, {
        username: this.username,
        password: this.password,
      })
      .pipe(
        timeout({ first: this.loginTimeoutMs }),
        takeUntilDestroyed(this.destroyRef),
        // FINALIZER CALLBACK: buka kembali form saat sukses, error, timeout,
        // maupun pembatalan subscription ketika komponen dilepas.
        finalize(() => {
          this.isSubmitting = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: (response) => this.completeLogin(response),
        error: (error: unknown) => (this.errorMessage = this.describeLoginError(error)),
      });
  }

  // METHOD EVENT TOMBOL: tampilkan atau sembunyikan teks password.
  togglePasswordVisibility(): void {
    this.passwordVisible = !this.passwordVisible;
  }

  // METHOD EVENT INPUT: hapus pesan error lama ketika pengguna mengubah input.
  hapusErrorLogin(): void {
    if (this.errorMessage) this.errorMessage = '';
  }

  // PRIVATE METHOD: periksa input wajib di browser; keabsahan akun diperiksa backend.
  private validateCredentials(): string {
    if (!this.username && !this.password) return 'MASUKKAN USERNAME DAN PASSWORD TERLEBIH DAHULU.';
    if (!this.username) return 'USERNAME WAJIB DIISI.';
    if (!this.password) return 'PASSWORD WAJIB DIISI.';
    return '';
  }

  // PRIVATE METHOD: periksa respons, simpan sesi lokal, lalu buka main page di balik layar loading yang baru
  // ditutup setelah tampilan Main selesai dirender.
  private completeLogin(response: LoginResponse): void {
    if (!response.access_token || !response.expires_at || !response.user?.username) {
      this.errorMessage = 'RESPONS LOGIN TIDAK LENGKAP. COBA LAGI.';
      return;
    }

    try {
      localStorage.setItem(STORAGE.token, response.access_token);
      localStorage.setItem(STORAGE.tokenExpiresAt, response.expires_at);
      // Simpan dengan camelCase untuk konsistensi TypeScript.
      localStorage.setItem(
        STORAGE.user,
        JSON.stringify({
          username: response.user.username,
          displayName: response.user.display_name,
          skinId: response.user.skin_id,
        }),
      );
      sessionStorage.removeItem(STORAGE.gameEntry);
    } catch {
      this.errorMessage = 'BROWSER MENOLAK PENYIMPANAN SESI. IZINKAN STORAGE LALU COBA LAGI.';
      return;
    }

    this.password = '';
    void this.bootLoader.bukaSesudahLogin('/main').catch(() => {
      this.errorMessage = 'LOGIN BERHASIL, NAMUN MAIN PAGE GAGAL DIBUKA.';
    });
  }

  // PRIVATE METHOD: ubah jenis error HTTP/timeout menjadi pesan yang bisa dipahami pengguna.
  private describeLoginError(error: unknown): string {
    if (error instanceof TimeoutError) return 'SERVER TERLALU LAMA MERESPONS. COBA LAGI.';
    if (!(error instanceof HttpErrorResponse)) return 'TERJADI GANGGUAN TAK TERDUGA. COBA LAGI.';
    if (error.status === 0) return 'TIDAK BISA TERHUBUNG KE SERVER. CEK KONEKSI LALU COBA LAGI.';
    if (error.status === 400 || error.status === 422)
      return 'DATA LOGIN BELUM VALID. PERIKSA KEMBALI.';
    if (error.status === 401) return 'USERNAME ATAU PASSWORD SALAH.';
    if (error.status === 429) return 'TERLALU BANYAK PERCOBAAN. TUNGGU SEBENTAR LALU COBA LAGI.';
    if (error.status >= 500) return 'SERVER SEDANG BERMASALAH. COBA LAGI SEBENTAR LAGI.';
    return 'LOGIN GAGAL. SILAKAN COBA LAGI.';
  }
}
