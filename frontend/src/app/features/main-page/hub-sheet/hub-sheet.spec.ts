import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { JenisLembar } from './catatan';
import { HubSheet } from './hub-sheet';

describe('HubSheet', () => {
  let fixture: ComponentFixture<HubSheet>;
  let ditutup: number;

  function buka(jenis: JenisLembar): HTMLElement {
    fixture = TestBed.createComponent(HubSheet);
    fixture.componentRef.setInput('jenis', jenis);
    ditutup = 0;
    fixture.componentInstance.closed.subscribe(() => ditutup++);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [HubSheet] }).compileComponents();
  });

  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['animasi'];
    delete document.documentElement.dataset['chat'];
  });

  it('applies and saves device settings as soon as they change', () => {
    const el = buka('pengaturan');
    expect(el.querySelector('#hub-sheet-pengaturan')?.textContent).toContain('Atur meja');

    const pilihan = el.querySelectorAll<HTMLInputElement>('.setelan__pilihan input');
    expect(pilihan[1].checked).toBe(true);
    pilihan[2].click();
    (el.querySelector('#setelan-animasi') as HTMLInputElement).click();
    fixture.detectChanges();

    expect(document.documentElement.dataset['chat']).toBe('besar');
    expect(document.documentElement.dataset['animasi']).toBe('kurangi');
    expect(JSON.parse(localStorage.getItem('shadow_heist_settings')!)).toEqual({
      kurangiAnimasi: true,
      ukuranChat: 'besar',
    });

    // Kembali ke bawaan: atribut dilepas, bukan diisi "sedang"/kosong.
    pilihan[1].click();
    (el.querySelector('#setelan-animasi') as HTMLInputElement).click();
    expect(document.documentElement.dataset['chat']).toBeUndefined();
    expect(document.documentElement.dataset['animasi']).toBeUndefined();
  });

  it('closes from the close button and from a click on the backdrop, not inside the card', () => {
    const el = buka('riset');
    expect(el.querySelector('#hub-sheet-riset')).not.toBeNull();
    expect(el.querySelector('.setelan')).toBeNull();

    (el.querySelector('.hub-sheet__card') as HTMLElement).click();
    expect(ditutup).toBe(0);
    (el.querySelector('.hub-sheet__close') as HTMLButtonElement).click();
    expect(ditutup).toBe(1);

    const lagi = buka('baru');
    (lagi.querySelector('dialog') as HTMLDialogElement).click();
    expect(ditutup).toBe(1);
  });
});
