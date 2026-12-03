import fs from 'node:fs';
import path from 'node:path';
import { importSscCglManifest, SscCglImportManifest } from '../ssc-cgl/importer';

const args = process.argv.slice(2);
const manifestFlag = args.indexOf('--manifest');
if (manifestFlag < 0 || !args[manifestFlag + 1]) {
  throw new Error('Usage: tsx src/scripts/import_ssc_cgl.ts --manifest <file.json> [--apply]. Dry-run is the default.');
}
const manifestPath = path.resolve(process.cwd(), args[manifestFlag + 1]);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as SscCglImportManifest;
const apply = args.includes('--apply');
importSscCglManifest(manifest, apply)
  .then((results) => console.log(JSON.stringify({ apply, results }, null, 2)))
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prismaDisconnect());

async function prismaDisconnect() {
  const { prisma } = await import('../prisma');
  await prisma.$disconnect();
}
