// Writes build/icon.ico and build/icon.png (the app and installer icon).
import fs from 'node:fs';
import { drawMark, encodeIco } from './png.mjs';

const BRAND = '#0F9D76';
fs.mkdirSync('build', { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256];
fs.writeFileSync('build/icon.ico', encodeIco(sizes.map((size) => ({ size, data: drawMark(size, BRAND) }))));
fs.writeFileSync('build/icon.png', drawMark(512, BRAND));
fs.writeFileSync('src/renderer/icon.png', drawMark(128, BRAND));
console.log('Wrote build/icon.ico, build/icon.png, src/renderer/icon.png');
