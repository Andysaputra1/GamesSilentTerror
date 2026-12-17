import { DOCUMENTS } from './documents';

type DocumentName = (typeof DOCUMENTS)[number]['name'];
interface DocumentCard {
  name: DocumentName;
  source: 'Panduan' | 'Backend' | 'Training';
  description: string;
}

// Urutan baca mengikuti kelompok kartu pada menu Dokumen di panel.
const groups: { title: string; description: string; documents: DocumentCard[] }[] = [
  {
    title: 'Gambaran sistem',
    description: 'Susunan aplikasi, database, dan alur AI secara utuh.',
    documents: [
      {
        name: 'peta-dokumen',
        source: 'Panduan',
        description: 'Panduan isi setiap dokumen, diagram sistem, dan urutan baca yang disarankan.',
      },
      {
        name: 'arsitektur',
        source: 'Backend',
        description: 'Hubungan frontend, backend, bot AI, panel, database, dan deployment.',
      },
      {
        name: 'erd',
        source: 'Backend',
        description: 'Tabel MySQL, kolom, kunci, relasi, dan alur penyimpanan data.',
      },
      {
        name: 'proses-ai',
        source: 'Backend',
        description: 'Perjalanan data dari pembacaan chat, keputusan fuzzy, sampai kalimat bot.',
      },
      {
        name: 'bedah-alur',
        source: 'Backend',
        description: 'Alur kode backend untuk login, lobby, chat, fase permainan, bot, dan panel.',
      },
    ],
  },
  {
    title: 'NLU: bot membaca chat',
    description: 'Dataset dan dua model IndoBERT untuk mengenali intent serta target pesan.',
    documents: [
      {
        name: 'dataset-nlu',
        source: 'Training',
        description:
          'Asal dataset intent dan target, contoh kasus, aturan label, dan pembagian data.',
      },
      {
        name: 'diagram-alir-nlu',
        source: 'Training',
        description: 'Diagram pengolahan dataset, training kedua model, dan penghitungan metrik.',
      },
      {
        name: 'kode-nlu-intent',
        source: 'Training',
        description: 'Model intent: pengolahan data dan klasifikasi offend, defend, atau neutral.',
      },
      {
        name: 'kode-nlu-target',
        source: 'Training',
        description: 'Model target: pasangan pesan dan pemain, konteks chat, serta relasinya.',
      },
    ],
  },
  {
    title: 'Otak bot: Fuzzy Logic dan NLG',
    description: 'Cara bot memilih tindakan dan mengubah keputusan menjadi percakapan.',
    documents: [
      {
        name: 'diagram-alir-fuzzy',
        source: 'Training',
        description: 'Diagram satu langkah bot, sistem Mamdani, vote, chat, dan aksi malam.',
      },
      {
        name: 'bedah-otak-fuzzy',
        source: 'Backend',
        description: 'Bahan pertimbangan bot, ingatan, 21 sistem fuzzy, dan hasil keputusannya.',
      },
      {
        name: 'cara-kerja-bot',
        source: 'Backend',
        description: 'Telusuri satu langkah bot dari input, keputusan, hingga chat terkirim.',
      },
      {
        name: 'kode-fuzzy',
        source: 'Training',
        description: 'Kode fuzzy Mamdani, aturan, fungsi keanggotaan, dan contoh simulasi.',
      },
      {
        name: 'kode-nlg',
        source: 'Backend',
        description:
          'Payload, prompt, persona, penulis LLM, validasi kalimat, dan fallback templat.',
      },
    ],
  },
];

export const DOCUMENT_GROUPS = groups.map((group) => ({
  ...group,
  documents: group.documents.map((item) => ({
    ...item,
    title: DOCUMENTS.find((document) => document.name === item.name)!.title,
  })),
}));
