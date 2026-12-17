import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DOCUMENTS } from './documents';
import { DOCUMENT_GROUPS } from './catalog';

// URL-only reader: documents are static frontend assets and do not need a game session or backend.
@Component({
  selector: 'app-documentation',
  imports: [RouterLink],
  templateUrl: './documentation.html',
  styleUrl: './documentation.css',
})
export class Documentation {
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  private readonly sanitizer = inject(DomSanitizer);
  readonly groups = DOCUMENT_GROUPS;
  readonly count = DOCUMENTS.length;
  readonly isCatalog = computed(() => !this.params()?.has('nama'));
  readonly document = computed(() => {
    const name = this.params()?.get('nama');
    return DOCUMENTS.find((item) => item.name === name);
  });
  readonly source = computed(() => {
    const item = this.document();
    return item
      ? this.sanitizer.bypassSecurityTrustResourceUrl(`/dokumen/${item.name}.html`)
      : null;
  });
}
