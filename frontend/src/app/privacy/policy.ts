export const cafe = {
  name: 'Octopus Cafe',
  address: 'Simpang Randu – Setia Bakti, Seputih Banyak, Lampung Tengah, Indonesia',
  whatsapp: '+62 858-0951-9198',
  contactUrl: 'https://wa.me/6285809519198',
  updated: '2026-12-12',
} as const;

type PolicySection = {
  id: string;
  title: string;
  paragraphs: string[];
  table?: { headings: [string, string]; rows: [string, string][] };
  contact?: boolean;
};

type Policy = {
  title: string;
  updated: string;
  intro: string;
  contents: string;
  language: string;
  whatsappLabel: string;
  analyticsLink: string;
  sections: PolicySection[];
};

export const policies = {
  id: {
    title: 'Kebijakan privasi pelanggan',
    updated: 'Diperbarui 12 Desember 2026',
    intro: `${cafe.name}, yang beralamat di ${cafe.address}, bertanggung jawab atas data pribadi pelanggan. Kebijakan ini menjelaskan penggunaan data saat Anda memesan di kasir, melalui kode QR, atau lewat WhatsApp.`,
    contents: 'Isi kebijakan',
    language: 'Bahasa kebijakan',
    whatsappLabel: 'Hubungi Octopus Cafe melalui WhatsApp',
    analyticsLink: 'Cara Google menggunakan data dari situs yang memakai layanannya',
    sections: [
      {
        id: 'orders', title: 'Saat Anda memesan', paragraphs: [
          'Untuk pesanan di kasir, nama dan nomor telepon bersifat opsional. Saat Anda memesan melalui kode QR, formulir meminta nama dan nomor telepon. Anda dapat memesan di kasir tanpa menggunakan WhatsApp.',
          'Kami menggunakan nama yang Anda berikan untuk mencocokkan pesanan dengan pemesan. Kami juga menggunakan nomor pesanan, nomor meja, pilihan menu, jumlah, harga, catatan, bahasa, dan waktu pemesanan untuk menyiapkan serta menyerahkan pesanan. Untuk pesanan khusus seperti kue, kami juga dapat mencatat jadwal pengambilan, instruksi, dan uang muka.',
          'Kami memerlukan nomor WhatsApp jika Anda memilih menerima struk atau kabar pesanan melalui WhatsApp. Nomor yang Anda masukkan pada formulir pesanan kode QR digunakan untuk layanan pesanan.',
        ],
      },
      {
        id: 'payments', title: 'Pembayaran dan bukti transaksi', paragraphs: [
          'Kami mencatat jumlah, cara pembayaran, waktu, dan status pembayaran. Jika Anda mengirim bukti transfer, kami dapat menyimpannya untuk mencocokkan pembayaran dan menangani pengembalian dana. Tutupi saldo dan transaksi lain yang tidak terkait. Jangan kirim PIN, kata sandi, kode OTP, atau nomor kartu lengkap.',
        ],
      },
      {
        id: 'whatsapp', title: 'Pesan WhatsApp dan bantuan AI', paragraphs: [
          'Jika Anda memilih layanan WhatsApp, staf dapat menggunakan WhatsApp untuk mengirim konfirmasi, struk, atau pemberitahuan pengambilan. Kami dapat menerima nama profil, nomor telepon, pesan, dan lampiran. Teks percakapan dapat tersimpan di inbox BrewPoint. Log diagnostik pengiriman mencatat informasi seperti waktu, status permintaan, dan kode kesalahan.',
          'Meta Business Agent dapat menjawab pertanyaan secara otomatis. Jawaban bisa keliru. Mintalah bantuan staf untuk mengonfirmasi informasi penting. Octopus Cafe telah mengaktifkan fitur yang memungkinkan Meta Business Agent menggunakan riwayat percakapan WhatsApp untuk meningkatkan jawaban tentang kafe. Jika Anda ingin menghindari penggunaan ini untuk percakapan baru, silakan pesan atau ajukan pertanyaan langsung di kasir. Hubungi staf untuk bertanya tentang percakapan sebelumnya.',
          'Untuk menghentikan pembaruan WhatsApp, kirim “Hentikan pembaruan pesanan” atau beri tahu kasir. Pesanan Anda tetap berjalan. Izin untuk struk tidak mencakup promosi. Jika kelak kami menawarkan promosi melalui WhatsApp, kami akan meminta persetujuan terpisah terlebih dahulu. Anda dapat menarik persetujuan dengan mengirim “STOP PROMO” atau memberi tahu staf. Pilihan Anda tidak memengaruhi layanan pesanan.',
        ],
      },
      {
        id: 'analytics', title: 'Penggunaan situs dan analitik', paragraphs: [
          'BrewPoint menggunakan Google Analytics untuk memahami cara pengunjung menggunakan situs. Bergantung pada setelan peramban, Google Analytics dapat menggunakan cookie serta memproses alamat IP, URL halaman yang dikunjungi, informasi peramban dan perangkat, serta interaksi dengan halaman. Anda dapat mengelola cookie melalui setelan peramban.',
        ],
      },
      {
        id: 'legal-basis', title: 'Dasar penggunaan data', paragraphs: [
          'Kami menggunakan data yang diperlukan untuk memproses permintaan dan memenuhi pesanan Anda, serta memenuhi kewajiban pembukuan dan perpajakan. Untuk layanan opsional berdasarkan persetujuan, Anda dapat menarik persetujuan kapan saja. Untuk menjaga keamanan dan menyelesaikan masalah teknis, kami mempertimbangkan kepentingan kami yang sah serta dampaknya terhadap hak Anda.',
        ],
      },
      {
        id: 'access-storage', title: 'Akses data dan penyimpanan di Selandia Baru', paragraphs: [
          'Staf kasir, dapur, dan pengelola menggunakan rincian yang diperlukan untuk tugas mereka. Penyedia pembayaran memproses pembayaran elektronik. WhatsApp dan Meta memproses percakapan dan layanan AI sesuai layanan yang digunakan. Tim dukungan teknis dapat mengakses data yang diperlukan untuk memelihara BrewPoint. Kami juga dapat memberikan data kepada instansi berwenang jika diwajibkan hukum.',
          'Server BrewPoint berada di Selandia Baru. Data pesanan yang dimasukkan di Indonesia dikirim ke sana untuk diproses dan disimpan. EdgePoint Limited mengelola sistem kasir dan cadangan data atas nama Octopus Cafe. Untuk menanyakan lokasi penyimpanan cadangan atau perlindungan yang berlaku bagi data yang dikirim ke luar Indonesia, hubungi kami melalui kontak di bawah.',
        ],
      },
      {
        id: 'retention', title: 'Berapa lama data disimpan?', paragraphs: [
          'Jadwal ini berlaku untuk data yang dikelola Octopus Cafe. Staf menangani penghapusan atau anonimisasi catatan pesanan, bukti bayar, dan percakapan berdasarkan jadwal ini.',
          'Jika ada sengketa atau kewajiban hukum, kami menyimpan bagian yang relevan selama diperlukan. Salinan di cadangan mengikuti jadwal rotasinya. Penyedia yang mengelola data secara mandiri dapat menerapkan kebijakan masing-masing.',
        ],
        table: {
          headings: ['Data', 'Jangka waktu'],
          rows: [
            ['Nama, nomor telepon, dan catatan operasional pesanan', '90 hari setelah pesanan selesai atau dibatalkan'],
            ['Salinan tambahan bukti bayar', '30 hari setelah rekonsiliasi'],
            ['Chat yang dikelola kafe', '90 hari sejak percakapan terakhir'],
            ['Log diagnostik aplikasi dan WhatsApp di BrewPoint', 'Setelan bawaan 14 hari. Log proses server mengikuti pengaturan rotasi terpisah.'],
            ['Cadangan rutin', 'Siklus 30 hari sejak pembuatan'],
            ['Catatan dan bukti yang wajib disimpan untuk pembukuan pajak', '10 tahun di Indonesia sesuai ketentuan perpajakan yang berlaku'],
          ],
        },
      },
      {
        id: 'children', title: 'Anak dan informasi sensitif', paragraphs: [
          'Jika pesanan memerlukan data pribadi anak, kami meminta persetujuan orang tua atau wali sesuai hukum. Hindari mencantumkan informasi pribadi yang tidak diperlukan dalam catatan pesanan. Sampaikan kebutuhan khusus kepada staf secara langsung.',
        ],
      },
      {
        id: 'rights', title: 'Hak Anda dan cara meminta penghapusan', contact: true, paragraphs: [
          `Hubungi Octopus Cafe melalui WhatsApp di ${cafe.whatsapp} atau hubungi manajer di kafe. Sebutkan permintaan Anda dan nomor atau tanggal pesanan bila tersedia. Contoh permintaan adalah “Mohon hapus nomor saya dari pesanan dan riwayat WhatsApp tanggal 12 Desember.” Kami dapat meminta informasi minimum untuk memverifikasi identitas Anda.`,
          'Anda dapat meminta informasi, akses, salinan, koreksi, pembatasan, penghentian pemrosesan, penghapusan atau pemusnahan data. Anda juga dapat menarik persetujuan, meminta transfer data jika berlaku, mengajukan keberatan atas keputusan otomatis yang berdampak signifikan, atau menyampaikan keluhan. Kami menanggapi sesuai tenggat yang berlaku dan menjelaskan jika ada data yang wajib disimpan.',
        ],
      },
      {
        id: 'updates', title: 'Perubahan kebijakan', paragraphs: [
          'Kami akan memperbarui tanggal berlaku saat kebijakan berubah dan memberi tahu Anda tentang perubahan penting sesuai ketentuan yang berlaku.',
        ],
      },
    ],
  },
  en: {
    title: 'Customer privacy policy',
    updated: 'Updated 12 December 2026',
    intro: `${cafe.name}, located at ${cafe.address}, is responsible for your personal information. This policy explains how we handle your details when you order at the counter, by QR code or through WhatsApp.`,
    contents: 'On this page',
    language: 'Policy language',
    whatsappLabel: 'Contact Octopus Cafe on WhatsApp',
    analyticsLink: 'How Google uses information from sites using its services',
    sections: [
      {
        id: 'orders', title: 'When you order', paragraphs: [
          'Your name and phone number are optional when you order at the counter. If you order by QR code, the form asks for both. You can place a counter order without using WhatsApp.',
          'We use a name you provide to match you to your order. We also use your order number, table number, menu choices, quantities, prices, notes, language and order times to prepare and hand over your order. For special orders such as cakes, we may also record pickup arrangements, instructions and deposits.',
          'We need a WhatsApp number if you choose to receive receipts or order updates through WhatsApp. The phone number you enter when ordering by QR code is used to handle your order.',
        ],
      },
      {
        id: 'payments', title: 'Payments and proof of purchase', paragraphs: [
          'We record the amount, payment method, time and payment status. If you send a transfer receipt, we may keep it to match your payment or handle a refund. Cover unrelated transactions and account balances. Never send PINs, passwords, one-time codes or full card numbers.',
        ],
      },
      {
        id: 'whatsapp', title: 'WhatsApp messages and AI assistance', paragraphs: [
          'If you choose WhatsApp updates, staff may use WhatsApp to send confirmations, receipts or pickup notices. We may receive your profile name, phone number, messages and attachments. Conversation text may be stored in the BrewPoint inbox. Delivery diagnostics record details such as timestamps, request status and error codes.',
          'Meta Business Agent may answer questions automatically. Its replies can be inaccurate. Ask staff to confirm important information. Octopus Cafe has enabled a feature that allows Meta Business Agent to use previous WhatsApp conversations to improve its answers about the café. To avoid this use for new conversations, order or ask questions in person at the counter. Contact staff with questions about earlier conversations.',
          'To stop WhatsApp updates, send “Stop order updates” or tell the cashier. Your order stays active. Permission to send a receipt does not cover promotions. If we introduce WhatsApp promotions, we will ask for separate permission first. You can withdraw it by sending “STOP PROMO” or telling staff. Your choice will not affect order service.',
        ],
      },
      {
        id: 'analytics', title: 'Website use and analytics', paragraphs: [
          'BrewPoint uses Google Analytics to understand how people use the site. Depending on your browser settings, Google Analytics may use cookies and process your IP address, the URLs you visit, browser and device information, and interactions with pages. You can manage cookies in your browser settings.',
        ],
      },
      {
        id: 'legal-basis', title: 'Why we use your information', paragraphs: [
          'We use the information needed to handle your request and fulfil your order, and to meet accounting and tax obligations. Where optional services rely on consent, you can withdraw it at any time. For security and troubleshooting, we weigh our legitimate interests against the impact on your rights.',
        ],
      },
      {
        id: 'access-storage', title: 'Who has access and why data goes to New Zealand', paragraphs: [
          'Cashiers, kitchen staff and managers use details relevant to their jobs. Payment providers handle electronic payments. WhatsApp and Meta process chats and AI interactions according to the features used. Technical support staff may access data needed to maintain BrewPoint. We may share information with authorities when required by law.',
          'BrewPoint’s server is in New Zealand. Order data entered in Indonesia is transferred there for processing and storage. EdgePoint Limited maintains the POS system and manages backups on behalf of Octopus Cafe. Contact us below to ask where backups are stored or how information transferred outside Indonesia is protected.',
        ],
      },
      {
        id: 'retention', title: 'How long we keep information', paragraphs: [
          'This schedule covers records controlled by Octopus Cafe. Staff handle deletion or anonymisation of order details, payment proof and conversations under this schedule.',
          'If a dispute or legal duty requires it, we retain relevant records for as long as needed. Backup copies follow their rotation schedule. Providers that independently control information may apply their own retention policies.',
        ],
        table: {
          headings: ['Record', 'Retention period'],
          rows: [
            ['Names, phone numbers and operational order notes', '90 days after fulfilment or cancellation'],
            ['Extra copies of payment proof', '30 days after reconciliation'],
            ['Chats controlled by the café', '90 days after the last interaction'],
            ['Application and WhatsApp diagnostic logs in BrewPoint', 'Default setting of 14 days. Server process logs follow a separate rotation policy.'],
            ['Routine backups', '30-day rotation from creation'],
            ['Records and evidence required for tax bookkeeping', '10 years in Indonesia under applicable tax rules'],
          ],
        },
      },
      {
        id: 'children', title: 'Children and sensitive information', paragraphs: [
          'If an order requires a child’s personal data, we seek permission from a parent or guardian as required by law. Avoid unnecessary personal details in order notes. Discuss special requirements directly with staff.',
        ],
      },
      {
        id: 'rights', title: 'Your rights and how to request deletion', contact: true, paragraphs: [
          `Contact Octopus Cafe on WhatsApp at ${cafe.whatsapp} or speak to the manager at the café. Tell us what you want us to do and include the order number or date if available. For example, “Please remove my phone number from the order and WhatsApp history for 12 December.” We may request minimal details to verify your identity.`,
          'You can ask for information, access, a copy, corrections, restrictions, an end to processing, deletion or destruction of your personal data. You can also withdraw consent, request a transfer where applicable, object to significant automated decisions or raise a complaint. We will respond within applicable deadlines and explain any records we must keep.',
        ],
      },
      {
        id: 'updates', title: 'Policy updates', paragraphs: [
          'We will update the effective date when this policy changes and notify you of material changes as required.',
        ],
      },
    ],
  },
} satisfies Record<'id' | 'en', Policy>;
