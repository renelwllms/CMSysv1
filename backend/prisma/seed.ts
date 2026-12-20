import { PrismaClient, Language } from '@prisma/client';

const prisma = new PrismaClient();
const MENU_CATEGORIES = {
  DRINKS: 'DRINKS',
  MAIN_FOODS: 'MAIN_FOODS',
  SNACKS: 'SNACKS',
  CABINET_FOOD: 'CABINET_FOOD',
  CAKES: 'CAKES',
  GIFTS: 'GIFTS',
} as const;

async function main() {
  console.log('Starting database seeding...');

  // Create default settings
  const settings = await prisma.settings.findFirst();
  if (!settings) {
    await prisma.settings.create({
      data: {
        businessName: 'My Cafe',
        businessNameId: 'Kafe Saya',
        businessAddress: 'Jl. Contoh No. 123, Jakarta, Indonesia',
        businessPhone: '+62-21-12345678',
        businessWhatsApp: '+62-812-3456-7890',
        businessEmail: 'info@mycafe.com',
        themeColor: '#4F46E5',
        defaultLanguage: Language.ENGLISH,
        enableEnglish: true,
        enableIndonesian: true,
        openingHours: JSON.stringify({
          monday: '08:00-22:00',
          tuesday: '08:00-22:00',
          wednesday: '08:00-22:00',
          thursday: '08:00-22:00',
          friday: '08:00-23:00',
          saturday: '08:00-23:00',
          sunday: '09:00-21:00',
        }),
      },
    });
  }

  console.log('✓ Ensured default settings');

  const defaultJobRoles = [
    'Chef',
    'Reception',
    'Wait Staff',
    'Barista',
    'Kitchen Hand',
    'Cleaner',
  ];

  for (const roleName of defaultJobRoles) {
    await prisma.jobRole.upsert({
      where: {
        name: roleName,
      },
      update: {},
      create: {
        name: roleName,
      },
    });
  }

  console.log('✓ Ensured default job roles');

  // Create sample menu items
  const menuItems = [
    // Drinks
    {
      name: 'Espresso',
      nameId: 'Espresso',
      description: 'Strong and bold espresso shot',
      descriptionId: 'Espresso kuat dan berani',
      price: 25000,
      category: MENU_CATEGORIES.DRINKS,
      isAvailable: true,
    },
    {
      name: 'Cappuccino',
      nameId: 'Cappuccino',
      description: 'Classic cappuccino with steamed milk',
      descriptionId: 'Cappuccino klasik dengan susu kukus',
      price: 35000,
      category: MENU_CATEGORIES.DRINKS,
      isAvailable: true,
    },
    {
      name: 'Iced Latte',
      nameId: 'Es Latte',
      description: 'Cold coffee with milk',
      descriptionId: 'Kopi dingin dengan susu',
      price: 32000,
      category: MENU_CATEGORIES.DRINKS,
      isAvailable: true,
    },
    // Main Foods
    {
      name: 'Nasi Goreng',
      nameId: 'Nasi Goreng',
      description: 'Indonesian fried rice with chicken',
      descriptionId: 'Nasi goreng Indonesia dengan ayam',
      price: 45000,
      category: MENU_CATEGORIES.MAIN_FOODS,
      isAvailable: true,
    },
    {
      name: 'Mie Goreng',
      nameId: 'Mie Goreng',
      description: 'Fried noodles with vegetables',
      descriptionId: 'Mie goreng dengan sayuran',
      price: 40000,
      category: MENU_CATEGORIES.MAIN_FOODS,
      isAvailable: true,
    },
    // Snacks
    {
      name: 'French Fries',
      nameId: 'Kentang Goreng',
      description: 'Crispy french fries',
      descriptionId: 'Kentang goreng renyah',
      price: 20000,
      category: MENU_CATEGORIES.SNACKS,
      isAvailable: true,
    },
    {
      name: 'Spring Rolls',
      nameId: 'Lumpia',
      description: 'Vegetable spring rolls',
      descriptionId: 'Lumpia sayuran',
      price: 25000,
      category: MENU_CATEGORIES.SNACKS,
      isAvailable: true,
    },
    // Cabinet Food
    {
      name: 'Chocolate Croissant',
      nameId: 'Croissant Cokelat',
      description: 'Flaky croissant with chocolate filling',
      descriptionId: 'Croissant renyah dengan isi cokelat',
      price: 28000,
      category: MENU_CATEGORIES.CABINET_FOOD,
      stockQty: 15,
      isAvailable: true,
    },
    {
      name: 'Cheese Danish',
      nameId: 'Danish Keju',
      description: 'Sweet pastry with cream cheese',
      descriptionId: 'Pastri manis dengan cream cheese',
      price: 30000,
      category: MENU_CATEGORIES.CABINET_FOOD,
      stockQty: 12,
      isAvailable: true,
    },
    // Cakes
    {
      name: 'Chocolate Birthday Cake',
      nameId: 'Kue Ulang Tahun Cokelat',
      description: 'Rich chocolate cake for celebrations',
      descriptionId: 'Kue cokelat kaya untuk perayaan',
      price: 250000,
      category: MENU_CATEGORIES.CAKES,
      isAvailable: true,
    },
    {
      name: 'Vanilla Birthday Cake',
      nameId: 'Kue Ulang Tahun Vanilla',
      description: 'Classic vanilla cake with buttercream',
      descriptionId: 'Kue vanilla klasik dengan buttercream',
      price: 230000,
      category: MENU_CATEGORIES.CAKES,
      isAvailable: true,
    },
    // Gifts
    {
      name: 'Flower Bouquet',
      nameId: 'Buket Bunga',
      description: 'Beautiful flower bouquet',
      descriptionId: 'Buket bunga cantik',
      price: 150000,
      category: MENU_CATEGORIES.GIFTS,
      isAvailable: true,
    },
    {
      name: 'Gift Hamper',
      nameId: 'Hamper Hadiah',
      description: 'Assorted gift hamper',
      descriptionId: 'Hamper hadiah beragam',
      price: 200000,
      category: MENU_CATEGORIES.GIFTS,
      isAvailable: true,
    },
  ];

  for (const item of menuItems) {
    const existing = await prisma.menuItem.findFirst({
      where: {
        name: item.name,
        category: item.category,
      },
    });

    if (!existing) {
      await prisma.menuItem.create({
        data: {
          ...item,
        },
      });
    }
  }

  console.log(`✓ Ensured ${menuItems.length} sample menu items`);

  // Create sample tables
  const tables = [
    { tableNumber: 'T01' },
    { tableNumber: 'T02' },
    { tableNumber: 'T03' },
    { tableNumber: 'T04' },
    { tableNumber: 'T05' },
    { tableNumber: 'T06' },
    { tableNumber: 'T07' },
    { tableNumber: 'T08' },
    { tableNumber: 'T09' },
    { tableNumber: 'T10' },
  ];

  for (const table of tables) {
    await prisma.table.upsert({
      where: { tableNumber: table.tableNumber },
      update: {},
      create: {
        ...table,
      },
    });
  }

  console.log(`✓ Ensured ${tables.length} tables`);

  console.log('\n✅ Database seeding completed successfully!');

}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
