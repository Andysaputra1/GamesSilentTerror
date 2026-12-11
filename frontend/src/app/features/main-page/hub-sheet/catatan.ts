// Dipisah dari hub-sheet.ts supaya Main bisa memakai nilai ini tanpa ikut memuat komponen lembar, yang di-@defer
// (budget bundle awal 500 kB).
export type JenisLembar = 'pengaturan' | 'baru' | 'riset';

// Naikkan setiap kali isi "Updates" (hub-sheet.html) berubah: pembatasnya memberi titik merah sampai catatan ini
// dibuka.
export const VERSI_CATATAN = '2026-12-11.2';
