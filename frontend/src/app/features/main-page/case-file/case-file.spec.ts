import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseFile } from './case-file';

describe('CaseFile', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ imports: [CaseFile] });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  function render() {
    const fixture = TestBed.createComponent(CaseFile);
    fixture.detectChanges();
    return fixture;
  }

  it('lists the phases in round order and walks through the pages with the Next button', () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    const selected = () => root.querySelector('[role="tab"][aria-selected="true"]')?.id;
    expect(selected()).toBe('case-file-tab-start');
    expect(root.querySelector<HTMLButtonElement>('.case-file-nav__step')!.disabled).toBe(true);

    const next = () => root.querySelector<HTMLButtonElement>('.case-file-nav__step--next')!;
    expect(next().textContent?.trim()).toBe('Alur ronde →');
    next().click();
    fixture.detectChanges();
    expect(selected()).toBe('case-file-tab-phases');
    expect(
      Array.from(root.querySelectorAll('.phase-card b')).map((b) => b.textContent?.trim()),
    ).toEqual(['Siang', 'Tribunal', 'Malam']);

    for (let i = 0; i < 3; i++) {
      next().click();
      fixture.detectChanges();
    }
    expect(selected()).toBe('case-file-tab-win');
    expect(next().textContent?.trim()).toBe('Siap bermain ✓');
  });

  it("switches tabs with the arrow keys and shows the role cards with each role's own skin", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;

    const startTab = root.querySelector<HTMLButtonElement>('#case-file-tab-start')!;
    startTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.id).toBe('case-file-tab-win');

    const winTab = root.querySelector<HTMLButtonElement>('#case-file-tab-win')!;
    winTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    const statusTab = root.querySelector<HTMLButtonElement>('#case-file-tab-status')!;
    statusTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();

    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.id).toBe(
      'case-file-tab-roles',
    );
    // Tanpa jumlah peserta (dibuka dari Main) tidak ada baris "Meja ini".
    expect(root.querySelectorAll('.composition__table tbody tr').length).toBe(7);
    expect(root.querySelector('.composition__table tr.is-current')).toBeNull();
    const skins = Array.from(root.querySelectorAll<HTMLImageElement>('.role-note .skin-img'));
    expect(skins.length).toBe(4);
    expect(skins.map((img) => img.getAttribute('src'))).toEqual([
      '/assets/characters/skin_dexter.png',
      '/assets/characters/skin_eloise.png',
      '/assets/characters/skin_sadie.png',
      '/assets/characters/skin_arthur.png',
    ]);
  });

  it('plays the close animation before asking Main to close, only once', () => {
    const fixture = render();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (fixture.nativeElement.querySelector('.case-file-close') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.case-file-overlay.case-file-leave')).toBeTruthy();
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(160);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
