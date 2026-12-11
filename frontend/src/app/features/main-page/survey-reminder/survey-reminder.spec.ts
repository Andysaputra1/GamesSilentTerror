import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameService, PendingSurvey } from '../../../core/game.service';
import { sembunyikanPengingatSurvei, STORAGE } from '../../../core/storage';
import { SurveyReminder } from './survey-reminder';

// Urutan sengaja terbalik: komponen menaruh pertandingan terbaru di puncak tumpukan.
const pending: PendingSurvey[] = [
  {
    match_id: 'm1',
    room_code: 'ABC123',
    role: 'spy',
    team: 'civilians',
    outcome: 'lost',
    finished_at: '2026-10-20T09:00:00',
  },
  {
    match_id: 'm2',
    room_code: 'QWE456',
    role: 'hitman',
    team: 'hitman',
    outcome: 'won',
    finished_at: '2026-10-20T10:00:00',
  },
];

describe('SurveyReminder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-21T00:00:00Z'));
    localStorage.clear();
    localStorage.setItem(STORAGE.user, JSON.stringify({ username: 'kim' }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  function setup(list = pending): { open: () => ComponentFixture<SurveyReminder> } {
    TestBed.configureTestingModule({ imports: [SurveyReminder], providers: [provideHttpClient()] });
    vi.spyOn(TestBed.inject(GameService), 'pendingSurveys').mockReturnValue(of(list));
    // Satu kunjungan ke Main: komponen baru membaca daftar server dan catatan yang disembunyikan.
    return {
      open: () => {
        const fixture = TestBed.createComponent(SurveyReminder);
        fixture.detectChanges();
        return fixture;
      },
    };
  }

  function page(fixture: ComponentFixture<SurveyReminder>): HTMLElement {
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const cards = (root: HTMLElement) => root.querySelectorAll('.reminder');

  it('shows only the newest survey on the pile, with a count of the rest', () => {
    const root = page(setup().open());
    expect(cards(root).length).toBe(1);
    expect(cards(root)[0].textContent).toContain('QWE456');
    expect(cards(root)[0].textContent).toContain('Hitman · Menang');
    expect(root.querySelector('.reminder-pile__more')?.textContent).toContain('+1 survei lain');
  });

  it('removes a closed card for good, also on the next visit', () => {
    const { open } = setup();
    const fixture = open();
    (page(fixture).querySelector('.reminder__close') as HTMLButtonElement).click();
    const root = page(fixture);
    expect(cards(root).length).toBe(1);
    expect(cards(root)[0].textContent).toContain('Spy · Kalah');
    expect(root.querySelector('.reminder-pile__more')).toBeNull();

    const nextVisit = page(open());
    expect(cards(nextVisit).length).toBe(1);
    expect(cards(nextVisit)[0].textContent).toContain('ABC123');
  });

  it('opens the Google Form for that match and removes its card', () => {
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    const { open } = setup();
    const fixture = open();
    (page(fixture).querySelector('.reminder__fill') as HTMLButtonElement).click();
    expect(windowOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen.mock.calls[0][1]).toBe('_blank');
    expect(cards(page(fixture))[0].textContent).toContain('ABC123');
    expect(cards(page(open()))[0].textContent).toContain('ABC123');
  });

  it('closes the whole pile at once', () => {
    const { open } = setup();
    const fixture = open();
    (page(fixture).querySelector('.reminder-pile__more button') as HTMLButtonElement).click();
    expect(page(fixture).querySelector('.reminder-pile')).toBeNull();
    expect(page(open()).querySelector('.reminder-pile')).toBeNull();
  });

  // Layar akhir pertandingan memanggil helper yang sama saat Google Form dibuka dari sana.
  it('skips a match whose survey was opened from the end screen, per account', () => {
    sembunyikanPengingatSurvei('m2');
    const { open } = setup();
    expect(cards(page(open()))[0].textContent).toContain('ABC123');
    localStorage.setItem(STORAGE.user, JSON.stringify({ username: 'andy' }));
    expect(cards(page(open()))[0].textContent).toContain('QWE456');
  });

  it('shows nothing when every survey is done', () => {
    expect(page(setup([]).open()).querySelector('.reminder')).toBeNull();
  });

  it('keeps exactly seven days but hides older reminders', () => {
    vi.setSystemTime(new Date('2026-10-27T10:00:00Z'));
    const root = page(setup().open());
    expect(cards(root).length).toBe(1);
    expect(cards(root)[0].textContent).toContain('QWE456');
    expect(root.querySelector('.reminder-pile__more')).toBeNull();
  });

  it('hides the whole reminder when all matches are older than seven days', () => {
    vi.setSystemTime(new Date('2026-10-28T00:00:00Z'));
    expect(page(setup().open()).querySelector('.reminder')).toBeNull();
  });

  it('expires reminders while the page stays open', () => {
    vi.setSystemTime(new Date('2026-10-27T09:00:00Z'));
    const fixture = setup().open();
    expect(page(fixture).querySelector('.reminder-pile__more')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(page(fixture).querySelector('.reminder-pile__more')).toBeNull();
    expect(cards(page(fixture))[0].textContent).toContain('QWE456');
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(page(fixture).querySelector('.reminder')).toBeNull();
  });

  it('does not open an expired reminder after the browser clock advances', () => {
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null);
    const fixture = setup().open();
    const button = page(fixture).querySelector('.reminder__fill') as HTMLButtonElement;
    vi.setSystemTime(new Date('2026-10-28T00:00:00Z'));
    button.click();
    expect(windowOpen).not.toHaveBeenCalled();
    expect(page(fixture).querySelector('.reminder')).toBeNull();
  });

  it('ignores missing or invalid completion dates', () => {
    const root = page(
      setup([
        { ...pending[0], finished_at: '' },
        { ...pending[1], finished_at: 'invalid' },
      ]).open(),
    );
    expect(root.querySelector('.reminder')).toBeNull();
  });
});
