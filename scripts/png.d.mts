export function encodePng(size: number, rgba: Uint8Array): Buffer;
export function drawMark(size: number, color: string, opts?: { ring?: boolean }): Buffer;
export function encodeIco(pngs: { size: number; data: Buffer }[]): Buffer;
