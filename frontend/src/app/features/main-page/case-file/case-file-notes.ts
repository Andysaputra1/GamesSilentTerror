import { Component, Input } from '@angular/core';

// Isi tab Updates dan Riset di berkas meja. Dipisah dari case-file.html supaya templat dan gaya berkas tetap di bawah
// anggaran anyComponentStyle. Naikkan VERSI_CATATAN (catatan.ts) setiap kali catatan Updates berubah.
@Component({
  selector: 'app-case-file-notes',
  templateUrl: './case-file-notes.html',
  styleUrl: './case-file-notes.css',
})
export class CaseFileNotes {
  @Input({ required: true }) jenis!: 'updates' | 'riset';
}
