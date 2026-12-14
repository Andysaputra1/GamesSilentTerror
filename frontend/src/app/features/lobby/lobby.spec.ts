import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of, Subject } from 'rxjs';
import { Room, RoomService } from '../../core/room.service';

import { Lobby } from './lobby';

// TEST SUITE: kelompok pengujian otomatis, bukan logika yang dijalankan halaman production.
// Callback () => { ... } berisi setup dan skenario yang dipanggil oleh test runner.
describe('Lobby', () => {
  // INSTANCE TES: component adalah class halaman; fixture membungkus komponen untuk pengujian.
  let component: Lobby;
  let fixture: ComponentFixture<Lobby>;
  const member = (name: string) => ({ name, skin_id: 'dexter' });

  // SETUP CALLBACK: siapkan lingkungan/instance baru sebelum setiap skenario tes.
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await TestBed.configureTestingModule({
      imports: [Lobby],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(Lobby);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  // TES: pastikan komponen halaman dapat dibuat; belum menguji seluruh interaksinya.
  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders the binder room page and opens the table file in a dismissible pop-up', () => {
    expect(fixture.nativeElement.querySelector('.room-binder')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.room-code-block')).toBeNull();

    fixture.nativeElement.querySelector('.binder-tab').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeTruthy();

    // Berkas yang sama dengan Main: empat tab, dan tabel komposisi menandai kapasitas meja ini.
    expect(fixture.nativeElement.querySelectorAll('[role="tab"]').length).toBe(4);
    fixture.nativeElement.querySelector('#case-file-tab-roles').click();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('.composition__table tr.is-current th')?.textContent,
    ).toContain(String(component.capacity));

    vi.useFakeTimers();
    try {
      fixture.nativeElement.querySelector('[aria-label="Tutup berkas"]').click();
      vi.advanceTimersByTime(200);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the file at the tab of the bookmark pressed and clears the "Updates" dot once read', () => {
    fixture.detectChanges();
    const tabs = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.binder-tab') as NodeListOf<HTMLElement>);
    expect(tabs().map((tab) => tab.textContent!.trim().split(/\s|,/)[0])).toEqual([
      'Panduan',
      'Role',
      'Updates',
      'Riset',
    ]);

    const tabTerpilih = () =>
      fixture.nativeElement.querySelector('[role="tab"][aria-selected="true"]')?.id;
    // Tutup lewat tombol berkas, seperti pemain: animasi tutup 160 ms, lalu lobby melepas berkas.
    const tutupBerkas = () => {
      vi.useFakeTimers();
      try {
        fixture.nativeElement.querySelector('[aria-label="Tutup berkas"]').click();
        vi.advanceTimersByTime(200);
        fixture.detectChanges();
      } finally {
        vi.useRealTimers();
      }
    };

    tabs()[1].click();
    fixture.detectChanges();
    expect(component.helpOpen).toBe(true);
    expect(tabTerpilih()).toBe('case-file-tab-roles');
    tutupBerkas();

    expect(fixture.nativeElement.querySelector('.binder-tab__dot')).not.toBeNull();
    tabs()[2].click();
    fixture.detectChanges();
    expect(tabTerpilih()).toBe('case-file-tab-updates');
    expect(localStorage.getItem('shadow_heist_notes_seen')).toBeTruthy();

    // Pindah ke Riset di pop-up yang sama, tanpa menutupnya dulu.
    fixture.nativeElement.querySelector('#case-file-tab-riset').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#case-file-panel-riset')).not.toBeNull();

    tutupBerkas();
    expect(fixture.nativeElement.querySelector('app-case-file')).toBeNull();
    expect(fixture.nativeElement.querySelector('.binder-tab__dot')).toBeNull();
  });

  // Main lagi: room yang selesai kembali ke lobby; anggota yang masih di layar hasil ditandai.
  it('plays again in the same room from a finished lobby and marks members still on the results', () => {
    const room: Room = {
      code: 'ABC123',
      owner: 'Operative', // nama bawaan komponen tanpa sesi tersimpan = host
      members: [member('Operative'), member('bob')],
      bots: ['NOX', 'ECHO'],
      bot_count: 2,
      bot_max: 5,
      phase: 'finished',
    };
    component.room = room;
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const request = vi
      .spyOn(TestBed.inject(RoomService), 'request')
      .mockReturnValue(of({ ...room, phase: 'lobby', away: ['bob'] }));
    const playAgain = Array.from(
      fixture.nativeElement.querySelectorAll('.room-primary') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent!.includes('PLAY AGAIN'))!;
    playAgain.click();
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    expect(request).toHaveBeenCalledWith('POST', '/ABC123/rematch', undefined);
    expect(component.room?.phase).toBe('lobby');
    const bob = fixture.nativeElement.querySelectorAll('.seat')[1] as HTMLElement;
    expect(bob.classList).toContain('seat--away');
    expect(bob.querySelector('.seat__role')?.textContent).toContain('Masih di hasil');
    expect(fixture.nativeElement.querySelector('.room-hint')?.textContent).toContain(
      'masih di layar hasil',
    );
  });

  it('enables start at four players and previews roster timing', () => {
    component.room = {
      code: 'ABC123',
      owner: component.username,
      members: [member(component.username)],
      bots: ['NOX', 'ECHO', 'VEIL'],
      bot_count: 3,
      bot_max: 5,
      phase: 'lobby',
      capacity: 4,
    };
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.room-primary').disabled).toBe(false);
    expect(fixture.nativeElement.querySelector('.room-roster')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.room-controls')).toBeTruthy();
    expect(component.durations).toEqual({ day: 80, night: 20, tribunal: 60 });
    component.modeCepat = true;
    expect(component.durations).toEqual({ day: 14, night: 10, tribunal: 10 });
  });

  // Grid kursi: satu kartu per kursi. Kursi kosong pertama jadi tombol tambah bot untuk host, hanya bot
  // terakhir yang punya tombol keluarkan, dan keduanya hilang di batas (kursi penuh, 5 bot, 0 bot).
  it('shows a seat grid with add/remove bot buttons only within the limits', () => {
    const humans = ['host', 'b', 'c', 'd'].map((name) => ({
      ...member(name),
      label: `Nama ${name}`,
    }));
    component.username = 'host';
    const root = (): HTMLElement => fixture.nativeElement;
    const tampilkan = (room: Partial<Room>) => {
      component.room = { ...component.room!, ...room };
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      return {
        kursi: root().querySelectorAll('.room-roster .seat').length,
        kosong: root().querySelectorAll('.seat--empty').length,
        tambah: root().querySelectorAll('.seat__add').length,
        kurangi: Array.from(root().querySelectorAll('.seat__remove')).map((tombol) =>
          tombol.getAttribute('aria-label'),
        ),
      };
    };
    component.room = {
      code: 'ABC123',
      owner: 'host',
      members: humans,
      bots: [],
      bot_count: 0,
      bot_max: 5,
      phase: 'lobby',
      capacity: 4,
    };
    // Kursi penuh manusia dan belum ada bot: tidak ada tombol bot.
    expect(tampilkan({})).toEqual({ kursi: 4, kosong: 0, tambah: 0, kurangi: [] });
    expect(root().textContent).toContain('Bot 0/5');
    expect(root().querySelector('.seat--you .seat__tag')?.textContent).toBe('You');
    expect(root().querySelector('.seat--you .seat__portrait img')?.getAttribute('src')).toContain(
      'skin_dexter.png',
    );
    expect(component.ownerLabel).toBe('Nama host');
    // Masih ada kursi: satu tombol tambah di kursi kosong pertama, belum ada yang bisa dikeluarkan.
    expect(tampilkan({ members: humans.slice(0, 1), capacity: 10 })).toEqual({
      kursi: 10,
      kosong: 9,
      tambah: 1,
      kurangi: [],
    });
    expect(component.kolomKursi).toBe(4);
    // Sudah 5 bot walau kursi masih kosong: tambah hilang, hanya bot terakhir yang bisa dikeluarkan.
    const limaBot = ['NOX', 'ECHO', 'VEIL', 'RAVEN', 'ASH'];
    expect(tampilkan({ bots: limaBot, bot_count: 5 })).toEqual({
      kursi: 10,
      kosong: 4,
      tambah: 0,
      kurangi: ['Keluarkan bot ASH'],
    });
    expect(root().textContent).toContain('Bot 5/5');
    const tombolKeluarkan = root().querySelector('.seat__remove') as HTMLButtonElement;
    expect(tombolKeluarkan.closest('.seat')?.textContent).toContain('ASH');
    // Anggota selain host melihat bot di kursinya, tetapi tanpa tombol.
    component.username = 'b';
    expect(tampilkan({ bots: ['NOX'], bot_count: 1 })).toEqual({
      kursi: 10,
      kosong: 8,
      tambah: 0,
      kurangi: [],
    });
    expect(root().textContent).toContain('Bot 1/5');
    expect(root().textContent).toContain('to start the game.');
  });

  it('renders the capacity of the restored room', () => {
    vi.spyOn(TestBed.inject(RoomService), 'current').mockReturnValue(
      of({
        code: 'ABC123',
        owner: 'alice',
        members: [member('alice')],
        bots: [],
        bot_count: 0,
        bot_max: 5,
        phase: 'lobby',
        capacity: 10,
      }),
    );
    component.restoreRoom();
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('1 / 10');
    expect(fixture.nativeElement.querySelector('.room-code-block')).toBeTruthy();
  });

  it('restores the server room in a new tab', () => {
    sessionStorage.setItem('shadow_heist_game_entry', 'allowed');
    const room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice')],
      bots: [],
      phase: 'lobby',
    };
    vi.spyOn(TestBed.inject(RoomService), 'current').mockReturnValue(of(room));
    component.restoreRoom();
    expect(sessionStorage.getItem('shadow_heist_room')).toBe('ABC123');
    expect(sessionStorage.getItem('shadow_heist_game_entry')).toBeNull();
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.room-code-block')).toBeTruthy();
  });

  it('clears stale room and game pointers when the server no longer has a room', () => {
    for (const key of [
      'shadow_heist_room',
      'shadow_heist_room_snapshot',
      'shadow_heist_game_entry',
    ])
      sessionStorage.setItem(key, 'stale');
    vi.spyOn(TestBed.inject(RoomService), 'current').mockReturnValue(of(null));
    component.restoreRoom();
    expect(component.room).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  // Anggota non-host otomatis ikut ke layar persiapan saat polling melihat pertandingan dimulai.
  it('enters the preparation screen when the host starts the match', () => {
    const room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice'), member('bob')],
      bots: ['NOX'],
      bot_count: 1,
      bot_max: 5,
      phase: 'lobby',
    };
    component.room = room;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(TestBed.inject(RoomService), 'request').mockReturnValue(
      of({ ...room, phase: 'preparing' }),
    );
    (
      component as unknown as { kirimPermintaanRoom: (m: string, p: string) => void }
    ).kirimPermintaanRoom('GET', '/ABC123');
    expect(navigate).toHaveBeenCalledWith('/game');
    expect(sessionStorage.getItem('shadow_heist_game_entry')).toBe('allowed');
  });

  // Tab di latar bisa melewatkan layar persiapan: polling berikutnya sudah melihat siang.
  it('still enters the game when polling skips the short preparation phase', () => {
    const room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice'), member('bob')],
      bots: [],
      phase: 'lobby',
    };
    component.room = room;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    vi.spyOn(TestBed.inject(RoomService), 'request').mockReturnValue(of({ ...room, phase: 'day' }));
    (
      component as unknown as { kirimPermintaanRoom: (m: string, p: string) => void }
    ).kirimPermintaanRoom('GET', '/ABC123');
    expect(navigate).toHaveBeenCalledWith('/game');
  });

  // Regresi: klik tombol bot saat polling latar berjalan dulu ditolak diam-diam (harus klik dua kali).
  it('adds a bot on the first click even while a background poll is pending', () => {
    const room = {
      code: 'ABC123',
      owner: component.username,
      members: [member(component.username)],
      bots: [] as string[],
      bot_count: 0,
      bot_max: 5,
      phase: 'lobby',
      capacity: 6,
    };
    component.room = room;
    const polling = new Subject<typeof room>();
    const request = vi
      .spyOn(TestBed.inject(RoomService), 'request')
      .mockImplementation((method: string) =>
        method === 'GET' ? polling : of({ ...room, bots: ['NOX'], bot_count: 1 }),
      );
    const load = (
      component as unknown as {
        kirimPermintaanRoom: (m: string, p: string, b?: unknown, pollingLatar?: boolean) => void;
      }
    ).kirimPermintaanRoom.bind(component);
    load('GET', '/ABC123', undefined, true);

    component.ubahBot('tambah');
    expect(request).toHaveBeenLastCalledWith('POST', '/ABC123/bot', { aksi: 'tambah' });
    expect(component.room?.bots).toEqual(['NOX']);
    // Snapshot polling yang dimulai sebelum klik tidak boleh menghapus bot yang baru masuk.
    polling.next(room);
    polling.complete();
    expect(component.room?.bots).toEqual(['NOX']);
  });

  // Satu tekan = satu bot: klik kedua selama permintaan pertama belum dijawab tidak dikirim.
  it('sends one bot request per press and ignores clicks while it is pending', () => {
    const room = {
      code: 'ABC123',
      owner: component.username,
      members: [member(component.username)],
      bots: ['NOX'],
      bot_count: 1,
      bot_max: 5,
      phase: 'lobby',
      capacity: 6,
    };
    component.room = room;
    const jawaban = new Subject<typeof room>();
    const request = vi.spyOn(TestBed.inject(RoomService), 'request').mockReturnValue(jawaban);
    component.ubahBot('tambah');
    component.ubahBot('tambah');
    component.ubahBot('kurangi');
    expect(request).toHaveBeenCalledTimes(1);
    expect(component.bisaUbahBot('tambah')).toBe(false);
    jawaban.next({ ...room, bots: ['NOX', 'ECHO'], bot_count: 2 });
    jawaban.complete();
    expect(component.jumlahBot).toBe(2);
    expect(component.busy).toBe(false);
    request.mockReturnValue(of({ ...room, bots: ['NOX'], bot_count: 1 }));
    component.ubahBot('kurangi');
    expect(request).toHaveBeenLastCalledWith('POST', '/ABC123/bot', { aksi: 'kurangi' });
    expect(component.room?.bots).toEqual(['NOX']);
  });

  // Tab tersembunyi tidak mem-polling roster; polling jalan lagi begitu tab tampil.
  it('pauses roster polling while the tab is hidden', () => {
    vi.useFakeTimers();
    const lobby = TestBed.createComponent(Lobby);
    lobby.detectChanges();
    const room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice')],
      bots: [],
      phase: 'lobby',
    };
    lobby.componentInstance.room = room;
    const request = vi.spyOn(TestBed.inject(RoomService), 'request').mockReturnValue(of(room));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    vi.advanceTimersByTime(6000);
    expect(request).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    vi.advanceTimersByTime(3000);
    expect(request).toHaveBeenCalledWith('GET', '/ABC123', undefined);
    hidden.mockRestore();
    lobby.destroy();
    vi.useRealTimers();
  });

  // LEMARI SKIN: pilihan langsung tampil di kursimu, beberapa pilihan beruntun disimpan sekali, dan
  // snapshot polling yang dimulai sebelum memilih tidak mengembalikan avatar lama.
  it('wears the picked skin at once and saves only the last pick after the pause', () => {
    vi.useFakeTimers();
    localStorage.setItem('shadow_heist_access_token', 'token-a');
    localStorage.setItem(
      'shadow_heist_user',
      JSON.stringify({ username: 'alice', skinId: 'dexter' }),
    );
    component.username = 'alice';
    const room: Room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('bob'), member('alice')],
      bots: ['NOX', 'ECHO'],
      phase: 'lobby',
    };
    component.room = room;
    const polling = new Subject<Room>();
    const rooms = vi.spyOn(TestBed.inject(RoomService), 'request').mockReturnValue(polling);
    (
      component as unknown as {
        kirimPermintaanRoom: (m: string, p: string, b?: unknown, latar?: boolean) => void;
      }
    ).kirimPermintaanRoom('GET', '/ABC123', undefined, true);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const hanger = (skin: string) => root.querySelector(`#wardrobe-${skin}`) as HTMLButtonElement;
    const mySeatSkin = () =>
      root.querySelectorAll('.seat__portrait img')[1]?.getAttribute('src') ?? '';

    expect(root.querySelectorAll('.wardrobe-tile').length).toBe(6);
    expect(root.querySelector('[role="radio"][aria-checked="true"]')?.id).toBe('wardrobe-dexter');

    hanger('sadie').click();
    fixture.detectChanges();
    expect(mySeatSkin()).toContain('skin_sadie.png');
    expect(root.querySelectorAll('.seat__portrait img')[0].getAttribute('src')).toContain(
      'skin_dexter.png',
    );
    expect(root.querySelector('.wardrobe-figure__skin')?.getAttribute('src')).toContain('sadie');
    expect(root.querySelector('.wardrobe-status')?.textContent).toContain('Menyimpan');
    expect((root.querySelector('.room-primary') as HTMLButtonElement).disabled).toBe(true);

    hanger('kiera').click();
    root
      .querySelector('.wardrobe-grid')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('[role="radio"][aria-checked="true"]')?.id).toBe('wardrobe-eloise');
    expect(document.activeElement?.id).toBe('wardrobe-eloise');

    const http = TestBed.inject(HttpTestingController);
    http.expectNone((request) => request.url.endsWith('/api/auth/skin'));
    vi.advanceTimersByTime(450);
    component.startGame();
    expect(rooms).toHaveBeenCalledTimes(1);
    const save = http.expectOne((request) => request.url.endsWith('/api/auth/skin'));
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({ skin_id: 'eloise' });
    expect(save.request.headers.get('Authorization')).toBe('Bearer token-a');
    save.flush({ skin_id: 'eloise' });
    polling.next(room);
    polling.complete();
    fixture.detectChanges();

    expect(component.room?.members.map((anggota) => anggota.skin_id)).toEqual(['dexter', 'eloise']);
    expect(mySeatSkin()).toContain('skin_eloise.png');
    expect((root.querySelector('.room-primary') as HTMLButtonElement).disabled).toBe(false);
    expect(JSON.parse(localStorage.getItem('shadow_heist_user')!).skinId).toBe('eloise');
    expect(
      JSON.parse(sessionStorage.getItem('shadow_heist_room_snapshot')!).members[1].skin_id,
    ).toBe('eloise');

    // Pertandingan berjalan: lemari terkunci dan pilihan tidak dikirim.
    component.room = { ...component.room!, phase: 'day' };
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(hanger('jenny').disabled).toBe(true);
    // Terkunci: potret nonaktif, status menjelaskan alasannya.
    expect(root.querySelector('.wardrobe-status')?.textContent).toContain('Terkunci');
    component.pilihSkin('jenny');
    vi.advanceTimersByTime(450);
    http.expectNone((request) => request.url.endsWith('/api/auth/skin'));
    vi.useRealTimers();
  });

  it('puts the saved skin back and shows a retry note when saving fails', () => {
    vi.useFakeTimers();
    localStorage.setItem('shadow_heist_access_token', 'token-a');
    localStorage.setItem(
      'shadow_heist_user',
      JSON.stringify({ username: 'alice', skinId: 'dexter' }),
    );
    component.username = 'alice';
    component.room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice')],
      bots: [],
      phase: 'lobby',
    };
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('#wardrobe-jenny') as HTMLButtonElement).click();
    vi.advanceTimersByTime(450);
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/api/auth/skin'))
      .flush({ detail: 'Server unavailable' }, { status: 503, statusText: 'Service Unavailable' });
    fixture.detectChanges();

    expect(component.room!.members[0].skin_id).toBe('dexter');
    expect(component.skinSaving).toBe(false);
    expect(JSON.parse(localStorage.getItem('shadow_heist_user')!).skinId).toBe('dexter');
    expect(fixture.nativeElement.querySelector('.wardrobe-status--error').textContent).toContain(
      'Coba lagi',
    );
    vi.useRealTimers();
  });

  // Grid tiga kolom: panah atas/bawah melompat satu baris dan berputar di ujung; figur terpilih masuk dari arah
  // perpindahan dan namanya tampil di papan.
  it('moves through the skin grid by row with the keyboard and names the chosen skin', () => {
    vi.useFakeTimers();
    localStorage.setItem('shadow_heist_access_token', 'token-a');
    component.username = 'alice';
    component.room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice')],
      bots: [],
      phase: 'lobby',
    };
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const tekan = (key: string) => {
      root
        .querySelector('.wardrobe-grid')!
        .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      fixture.detectChanges();
    };
    expect(root.querySelector('.wardrobe-status')?.textContent).toContain('6 / 6');

    tekan('ArrowDown');
    expect(component.mySkin).toBe('eloise');
    expect(component.arahSkin).toBe(1);
    expect(root.querySelector('.wardrobe-plate')?.textContent).toContain('Eloise');
    expect(document.activeElement?.id).toBe('wardrobe-eloise');

    tekan('ArrowUp');
    expect(component.mySkin).toBe('dexter');
    expect(component.arahSkin).toBe(-1);
    expect(
      (root.querySelector('.wardrobe-preview') as HTMLElement).style.getPropertyValue('--arah'),
    ).toBe('-1');

    tekan('Home');
    expect(component.mySkin).toBe('sadie');
    vi.advanceTimersByTime(450);
    const save = TestBed.inject(HttpTestingController).expectOne((request) =>
      request.url.endsWith('/api/auth/skin'),
    );
    expect(save.request.body).toEqual({ skin_id: 'sadie' });
    save.flush({ skin_id: 'sadie' });
    vi.useRealTimers();
  });

  // Pindah halaman sebelum jeda simpan habis tetap mengirim pilihan terakhir.
  it('still saves the last pick when the room page closes during the pause', () => {
    vi.useFakeTimers();
    localStorage.setItem('shadow_heist_access_token', 'token-a');
    component.username = 'alice';
    component.room = {
      code: 'ABC123',
      owner: 'alice',
      members: [member('alice')],
      bots: [],
      phase: 'lobby',
    };
    component.pilihSkin('arthur');
    fixture.destroy();
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.url.endsWith('/api/auth/skin'))
      .flush({ skin_id: 'arthur' });
    vi.advanceTimersByTime(450);
    TestBed.inject(HttpTestingController).expectNone((request) =>
      request.url.endsWith('/api/auth/skin'),
    );
    vi.useRealTimers();
  });
});
