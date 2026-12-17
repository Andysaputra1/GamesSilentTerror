import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseFile } from './case-file';
import { VERSI_CATATAN } from './catatan';

describe('CaseFile', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    TestBed.configureTestingModule({ imports: [CaseFile] });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    localStorage.clear();
  });

  function render() {
    const fixture = TestBed.createComponent(CaseFile);
    fixture.detectChanges();
    return fixture;
  }

  const selected = (root: HTMLElement) =>
    root.querySelector('[role="tab"][aria-selected="true"]')?.id;

  it('has one tab per lobby bookmark and walks the Panduan pages with the Next button', () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(
      Array.from(root.querySelectorAll('[role="tab"]')).map(
        (tab) =>
          tab
            .textContent!.replace(/^\s*0\d/, '')
            .trim()
            .split(/\s|,/)[0],
      ),
    ).toEqual(['Panduan', 'Role', 'Updates', 'Riset']);
    expect(selected(root)).toBe('case-file-tab-panduan');
    const halaman = () => root.querySelector('.case-file-page[aria-current="page"]')?.textContent;
    expect(halaman()).toContain('Mulai');
    expect(root.querySelector<HTMLButtonElement>('.case-file-nav__step')!.disabled).toBe(true);

    const next = () => root.querySelector<HTMLButtonElement>('.case-file-nav__step--next')!;
    expect(next().textContent?.trim()).toBe('Alur ronde →');
    next().click();
    fixture.detectChanges();
    expect(halaman()).toContain('Alur ronde');
    expect(
      Array.from(root.querySelectorAll('.phase-card b')).map((b) => b.textContent?.trim()),
    ).toEqual(['Siang', 'Tribunal', 'Malam']);

    // Halaman bisa dipilih langsung dari deretan halaman.
    root.querySelectorAll<HTMLButtonElement>('.case-file-page')[3].click();
    fixture.detectChanges();
    expect(halaman()).toContain('Menang');
    expect(next().textContent?.trim()).toBe('Lihat role →');

    // Halaman terakhir Panduan berlanjut ke tab Role, yang tidak punya kaki berkas.
    next().click();
    fixture.detectChanges();
    expect(selected(root)).toBe('case-file-tab-roles');
    expect(root.querySelector('.case-file-nav')).toBeNull();
    expect(root.querySelector('.case-file-pages')).toBeNull();
  });

  it("switches tabs with the arrow keys and shows the role cards with each role's own skin", () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;

    const panduanTab = root.querySelector<HTMLButtonElement>('#case-file-tab-panduan')!;
    panduanTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    fixture.detectChanges();
    expect(selected(root)).toBe('case-file-tab-riset');

    const risetTab = root.querySelector<HTMLButtonElement>('#case-file-tab-riset')!;
    risetTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    const updatesTab = root.querySelector<HTMLButtonElement>('#case-file-tab-updates')!;
    updatesTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();

    expect(selected(root)).toBe('case-file-tab-roles');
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

  it('marks the Updates notes as read once that tab is shown, and shows Riset in the same pop-up', () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('#case-file-tab-updates .case-file-tab__dot')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('#case-file-tab-updates')!.click();
    fixture.detectChanges();
    expect(root.querySelector('#case-file-panel-updates')?.textContent).toContain('Main lagi');
    expect(root.querySelector('.case-file-tab__dot')).toBeNull();
    expect(localStorage.getItem('shadow_heist_notes_seen')).toBe(VERSI_CATATAN);

    root.querySelector<HTMLButtonElement>('#case-file-tab-riset')!.click();
    fixture.detectChanges();
    expect(root.querySelector('#case-file-panel-riset')?.textContent).toContain('penelitian');
  });

  it('opens at the tab it is given and does not show the dot for notes already read', () => {
    localStorage.setItem('shadow_heist_notes_seen', VERSI_CATATAN);
    const fixture = TestBed.createComponent(CaseFile);
    fixture.componentRef.setInput('tabAwal', 'riset');
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(selected(root)).toBe('case-file-tab-riset');
    expect(root.querySelector('.case-file-tab__dot')).toBeNull();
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
