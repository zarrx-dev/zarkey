import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

/** The app icon is the single source of every favicon and manifest icon. Build runs from apps/site. */
const ICON_SOURCE = path.resolve(
  process.cwd(),
  "../mobile/assets/icon-src/icon.svg",
);

export function iconSvg(): Promise<Buffer> {
  return readFile(ICON_SOURCE);
}

export async function iconPng(size: number): Promise<Buffer> {
  return sharp(await iconSvg(), { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** An .ico file holding one PNG image (allowed since Windows Vista, read by every browser). */
export async function iconIco(size = 32): Promise<Buffer> {
  const png = await iconPng(size);
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image
  header.writeUInt8(size, 6);
  header.writeUInt8(size, 7);
  header.writeUInt16LE(1, 12); // planes
  header.writeUInt16LE(32, 14); // bits per pixel
  header.writeUInt32LE(png.length, 14 + 4);
  header.writeUInt32LE(22, 18); // offset of the image data
  return Buffer.concat([header, png]);
}

export function toBody(buf: Buffer): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(buf);
}
