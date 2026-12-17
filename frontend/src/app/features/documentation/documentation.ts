import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DOCUMENTS } from './documents';

// URL-only reader: documents are static frontend assets and do not need a game session or backend.
@Component({
  selector: 'app-documentation',
  imports: [RouterLink],
  template: `
    @if (source(); as documentSource) {
      <iframe
        [src]="documentSource"
        [title]="document()?.title ?? 'Dokumentasi Silent Terror'"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        referrerpolicy="strict-origin-when-cross-origin"
      ></iframe>
    } @else {
      <main>
        <h1>Dokumen tidak ditemukan</h1>
        <a routerLink="/dokumentasi">Buka peta dokumen</a>
      </main>
    }
  `,
  styles: `
    :host { display: block; min-height: 100vh; background: #f6f5f0; }
    iframe { display: block; width: 100%; height: 100vh; height: 100dvh; border: 0; }
    main { padding: 3rem 1.5rem; color: #242424; }
  `,
})
export class Documentation {
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  private readonly sanitizer = inject(DomSanitizer);
  readonly document = computed(() => {
    const name = this.params()?.get('nama') ?? 'peta-dokumen';
    return DOCUMENTS.find((item) => item.name === name);
  });
  readonly source = computed(() => {
    const item = this.document();
    return item
      ? this.sanitizer.bypassSecurityTrustResourceUrl(`/dokumen/${item.name}.html`)
      : null;
  });
}
