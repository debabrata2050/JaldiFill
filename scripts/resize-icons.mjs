import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, '..', 'public');
const src = path.join(publicDir, 'icon.png');

const sizes = [16, 32, 48, 128];

for (const size of sizes) {
  const out = path.join(publicDir, `icon${size}.png`);
  await sharp(src).resize(size, size, { fit: 'contain' }).png().toFile(out);
  console.log(`✓ icon${size}.png created`);
}
console.log('Done!');
