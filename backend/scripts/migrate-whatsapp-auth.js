
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { BufferJSON } = require('@whiskeysockets/baileys');

const prisma = new PrismaClient();
const authFolder = path.resolve(__dirname, '../auth_info');

async function main() {
  if (!fs.existsSync(authFolder)) {
    throw new Error(`Auth folder not found: ${authFolder}`);
  }

  const files = fs.readdirSync(authFolder)
    .filter(file => fs.statSync(path.join(authFolder, file)).isFile());

  if (!files.includes('creds.json')) {
    throw new Error('creds.json is missing. Migration stopped.');
  }

  const records = [];

  for (const file of files) {
    const filePath = path.join(authFolder, file);
    const raw = fs.readFileSync(filePath, 'utf8');

    // Validate Baileys JSON without changing its contents.
    JSON.parse(raw, BufferJSON.reviver);

    records.push({
      key: `wa_auth:${file}`,
      value: raw
    });
  }

  const creds = JSON.parse(
    fs.readFileSync(path.join(authFolder, 'creds.json'), 'utf8'),
    BufferJSON.reviver
  );

  if (!creds.me || !creds.noiseKey || !creds.registrationId) {
    throw new Error('Existing credentials failed validation. Migration stopped.');
  }

  console.log(`Validated ${records.length} authentication files.`);
  console.log('WhatsApp account:', creds.me.id);
  console.log('Importing records into PostgreSQL...');

  // Import in batches. Existing records are not overwritten.
  for (let i = 0; i < records.length; i += 100) {
    const batch = records.slice(i, i + 100);

    await prisma.whatsAppAuth.createMany({
      data: batch,
      skipDuplicates: true
    });

    console.log(`Processed ${Math.min(i + 100, records.length)} / ${records.length}`);
  }

  const imported = await prisma.whatsAppAuth.count({
    where: { key: { startsWith: 'wa_auth:' } }
  });

  console.log('\nMigration verification:');
  console.log('Local files:', records.length);
  console.log('Database auth records:', imported);

  if (imported !== records.length) {
    throw new Error('Record count mismatch. Do not switch authentication yet.');
  }

  console.log('SUCCESS: All authentication files are present in PostgreSQL.');
  console.log('The old whatsapp_creds record has been preserved.');
}

main()
  .catch(error => {
    console.error('MIGRATION FAILED:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
