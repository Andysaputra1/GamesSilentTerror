import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpRequest } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BootLoader } from '../../core/boot-loader';
import { StatusUndanganLayarPenuh } from '../../core/fullscreen-invite';
import { MainPage } from './main-page';

// TEST SUITE: kelompok pengujian otomatis, bukan logika yang dijalankan halaman production.
// Callback () => { ... } berisi setup dan skenario yang dipanggil oleh test runner.
describe('MainPage', () => {
  // INSTANCE TES: component adalah class halaman; fixture membungkus komponen untuk pengujian.
  let component: MainPage;
  let fixture: ComponentFixture<MainPage>;
  let http: HttpTestingController;
  const me = (r: HttpRequest<unknown>) => r.url.endsWith('/api/auth/me');
  const storedSkin = () => JSON.parse(localStorage.getItem('shadow_heist_user') ?? '{}').skinId;

  // SETUP CALLBACK: siapkan lingkungan/instance baru sebelum setiap skenario tes.
  beforeEach(async () => {
    sessionStorage.clear();
    localStorage.setItem('shadow_heist_access_token', 'token-a');
    localStorage.setItem(
      'shadow_heist_user',
      JSON.stringify({ username: 'andy', displayName: 'Andy', skinId: 'kiera' }),
    );
    await TestBed.configureTestingModule({
      imports: [MainPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(MainPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    // Pengingat survei diuji di survey-reminder.spec.ts.
    http.match((r) => r.url.endsWith('/api/survey/pending'));
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('creates a room with the capacity selected on the main page', () => {
    sessionStorage.setItem('shadow_heist_game_entry', 'allowed');
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture.nativeElement.querySelector('.room-entry > .leather-button').click();
    fixture.detectChanges();
    const slider = fixture.nativeElement.querySelector('#room-capacity-slider') as HTMLInputElement;
    slider.value = '10';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.nativeElement.querySelector('.capacity-picker .leather-button').click();

    const request = http.expectOne((r) => r.url.endsWith('/api/rooms'));
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ capacity: 10 });
    const room = {
      code: 'ABC123',
      owner: 'andy',
      members: [{ name: 'andy', skin_id: 'kiera' }],
      bots: [],
      bot_count: 0,
      bot_max: 5,
      phase: 'lobby',
      capacity: 10,
    };
    request.flush(room);
    expect(sessionStorage.getItem('shadow_heist_room')).toBe('ABC123');
    expect(JSON.parse(sessionStorage.getItem('shadow_heist_room_snapshot')!)).toEqual(room);
    expect(navigate).toHaveBeenCalledWith('/lobby');
    expect(sessionStorage.getItem('shadow_heist_game_entry')).toBeNull();
    expect(component.busy).toBe(false);
  });

  it('normalizes the room code submitted from the main page', () => {
    sessionStorage.setItem('shadow_heist_game_entry', 'allowed');
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const input = fixture.nativeElement.querySelector('.join-input') as HTMLInputElement;
    input.value = 'abc123';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.nativeElement
      .querySelector('.join-form')
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    const request = http.expectOne((r) => r.url.endsWith('/api/rooms/join'));
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ code: 'ABC123' });
    request.flush({
      code: 'ABC123',
      owner: 'alice',
      members: [{ name: 'andy', skin_id: 'kiera' }],
      bots: [],
      bot_count: 0,
      bot_max: 5,
      phase: 'lobby',
    });
    expect(sessionStorage.getItem('shadow_heist_room')).toBe('ABC123');
    expect(navigate).toHaveBeenCalledWith('/lobby');
    expect(sessionStorage.getItem('shadow_heist_game_entry')).toBeNull();
    expect(component.busy).toBe(false);
  });

  it('rejects invalid join codes before HTTP and unlocks the form after server failure', () => {
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const input = fixture.nativeElement.querySelector('.join-input') as HTMLInputElement;
    const form = fixture.nativeElement.querySelector('.join-form') as HTMLFormElement;
    input.value = 'xx';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    http.expectNone((r) => r.url.endsWith('/api/rooms/join'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
      '6 karakter',
    );

    input.value = 'ABC123';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    http
      .expectOne((r) => r.url.endsWith('/api/rooms/join'))
      .flush(
        { detail: 'Server belum bisa dihubungi.' },
        { status: 503, statusText: 'Service Unavailable' },
      );
    fixture.detectChanges();
    expect((form.querySelector('button') as HTMLButtonElement).disabled).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Server');
    expect(sessionStorage.getItem('shadow_heist_room')).toBeNull();
  });

  // MAIN DENGAN BOT: meja 6 kursi, bot ditambah satu request per kursi, lalu lobby untuk memilih skin dan Start.
  it('plays with five bots: creates a six-seat room, adds bots one by one, then opens the lobby', async () => {
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const tunggu = () => new Promise((resolve) => setTimeout(resolve));
    const room = (bots: number) => ({
      code: 'ABC123',
      owner: 'andy',
      members: [{ name: 'andy', skin_id: 'kiera' }],
      bots: Array.from({ length: bots }, (_, i) => `BOT${i}`),
      bot_count: bots,
      bot_max: 5,
      phase: 'lobby',
      capacity: 6,
    });

    (fixture.nativeElement.querySelector('.solo-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.solo-button').textContent).toContain('SETTING UP');
    const buat = http.expectOne((r) => r.url.endsWith('/api/rooms'));
    expect(buat.request.body).toEqual({ capacity: 6 });
    buat.flush(room(0));

    for (let bot = 1; bot <= 5; bot++) {
      await tunggu();
      const tambah = http.expectOne((r) => r.url.endsWith('/api/rooms/ABC123/bot'));
      expect(tambah.request.body).toEqual({ aksi: 'tambah' });
      tambah.flush(room(bot));
    }
    await tunggu();

    expect(navigate).toHaveBeenCalledWith('/lobby');
    expect(JSON.parse(sessionStorage.getItem('shadow_heist_room_snapshot')!).bot_count).toBe(5);
    expect(component.busy).toBe(false);
  });

  it('still opens the lobby when the room exists but a bot request fails', async () => {
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    void component.mainDenganBot();
    http
      .expectOne((r) => r.url.endsWith('/api/rooms'))
      .flush({
        code: 'ABC123',
        owner: 'andy',
        members: [{ name: 'andy', skin_id: 'kiera' }],
        bots: [],
        phase: 'lobby',
        capacity: 6,
      });
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne((r) => r.url.endsWith('/bot'))
      .flush({ detail: 'Bot paling banyak 5.' }, { status: 400, statusText: 'Bad Request' });
    await new Promise((resolve) => setTimeout(resolve));
    expect(navigate).toHaveBeenCalledWith('/lobby');
    expect(component.busy).toBe(false);
  });

  it('stops the automatic role-deck shuffle when animations are reduced in Pengaturan', async () => {
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    expect(component['roleDeckShuffleTimer']).toBeDefined();
    (fixture.nativeElement.querySelector('.hub-gear') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('#setelan-animasi') as HTMLInputElement).click();
    (fixture.nativeElement.querySelector('.hub-sheet__close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component['roleDeckShuffleTimer']).toBeUndefined();
    delete document.documentElement.dataset['animasi'];
  });

  // BERKAS PERTAMA: sesudah login pertama berkas meja terbuka sendiri, tetapi baru setelah layar loading memudar dan
  // undangan layar penuh dijawab; sekali per akun di perangkat ini.
  it('opens the table file once after the first login, after the loading screen and fullscreen invite', async () => {
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'kiera' });
    const berkas = (root: HTMLElement = fixture.nativeElement) =>
      root.querySelector('app-case-file');
    const tampil = async (f: ComponentFixture<MainPage>) => {
      f.detectChanges();
      await f.whenStable();
      f.detectChanges();
    };

    TestBed.inject(BootLoader).done.set(true);
    await tampil(fixture);
    expect(berkas()).toBeNull();

    TestBed.inject(StatusUndanganLayarPenuh).selesai.set(true);
    await tampil(fixture);
    expect(berkas()?.querySelector('#case-file-tab-panduan')?.getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(localStorage.getItem('shadow_heist_guide_shown:andy')).toBe('1');

    component.tutupBerkas();
    fixture.detectChanges();
    expect(berkas()).toBeNull();

    // Kunjungan berikutnya ke Main: tidak terbuka lagi.
    const lagi = TestBed.createComponent(MainPage);
    await tampil(lagi);
    expect(berkas(lagi.nativeElement)).toBeNull();
    http.match(me);
  });

  // SKIN: deck Main memakai satu skin tetap per role, bukan skin akun; skin akun diganti di room.
  it('shows each role card with its own fixed skin and no skin changer on home', () => {
    const skinRole = () =>
      Array.from(
        fixture.nativeElement.querySelectorAll('.role-deck__card') as NodeListOf<HTMLElement>,
      ).map((card) => card.querySelector('.skin-img')?.getAttribute('src'));
    expect(skinRole()).toEqual([
      '/assets/characters/skin_dexter.png',
      '/assets/characters/skin_sadie.png',
      '/assets/characters/skin_eloise.png',
      '/assets/characters/skin_arthur.png',
    ]);
    expect(fixture.nativeElement.querySelector('.skin-cycle, .room-wardrobe')).toBeNull();
    // Profil server tetap disimpan (nama, skin akun), tapi tidak mengubah deck.
    http.expectOne(me).flush({ username: 'andy', display_name: 'Andy', skin_id: 'jenny' });
    fixture.detectChanges();
    expect(storedSkin()).toBe('jenny');
    expect(skinRole()[0]).toBe('/assets/characters/skin_dexter.png');
  });
});
