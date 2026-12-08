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

  it('switches tabs with the arrow keys and shows the role cards with each role\'s own skin', () => {
    const fixture = render();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('.phase-card').length).toBe(3);

    const phasesTab = root.querySelector<HTMLButtonElement>('#case-file-tab-phases')!;
    phasesTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()).toBe(
      'Role',
    );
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
