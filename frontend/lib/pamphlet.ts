// Printable posters for a partner's QR code (admin page and merchant page): the poster artwork in public/pamphlets/, with
// the partner's QR code, name and number drawn over its sample ones.
//
// The artwork still carries a sample QR code and a sample name and number ("Ramesh Kumar", "898888988"). `patches` paint
// them over with the poster's own background (a clean strip of it, stretched), so they need no exact colours. With blank
// artwork, drop the patches. Coordinates are in the artwork's pixels; the poster is drawn at SCALE times that, so the
// QR code and text print sharp.

/** What a poster prints. An empty phone prints none, and leaves out the "call the number below" line. */
export type PamphletData = {
  qr: string; // the QR code, as a PNG data URL
  name: string; // the agent's or merchant's name
  phone: string; // an agent's number (their referral code), or a merchant's public contact number; never a merchant's sign-in number
};
type Box = [x: number, y: number, w: number, h: number];
type Line = { text: (data: PamphletData) => string; x: number; y: number; size: number; maxWidth: number };
export type PamphletDesign = {
  id: string; // also the end of the file name
  button: string;
  width: number; // the artwork's size
  height: number;
  artwork: string;
  patches: { from: Box; to: Box; when?: (data: PamphletData) => boolean }[];
  qr: { x: number; y: number; size: number };
  lines: Line[]; // white, bold, left-aligned on the footer; y is the baseline
};

const SCALE = 2;
const noPhone = (d: PamphletData) => !d.phone;

export const PAMPHLET_DESIGNS: PamphletDesign[] = [
  {
    id: "repayment-help-poster", button: "Poster: Repayment help", width: 1122, height: 1402, artwork: "/pamphlets/poster-1.png",
    patches: [
      { from: [350, 1248, 30, 50], to: [122, 1248, 266, 50] }, // sample name
      { from: [740, 1248, 30, 50], to: [570, 1248, 212, 50] }, // sample number
      { from: [740, 1248, 30, 50], to: [392, 1248, 392, 50], when: noPhone }, // no number: its label and separator too
      { from: [424, 1078, 8, 62], to: [434, 1078, 612, 62], when: noPhone }, // and "call the number below"
    ],
    qr: { x: 132, y: 895, size: 266 },
    lines: [
      { text: (d) => d.name, x: 129, y: 1282, size: 33, maxWidth: 256 },
      { text: (d) => d.phone, x: 576, y: 1283, size: 33, maxWidth: 204 },
    ],
  },
  {
    id: "easy-support-poster", button: "Poster: Easy support", width: 1072, height: 1467, artwork: "/pamphlets/poster-2.png",
    patches: [
      { from: [300, 1327, 60, 37], to: [102, 1327, 266, 37] },
      { from: [690, 1327, 60, 37], to: [526, 1327, 230, 37] },
      { from: [690, 1327, 60, 37], to: [368, 1327, 388, 37], when: noPhone },
      { from: [100, 1192, 30, 52], to: [130, 1192, 812, 52], when: noPhone },
    ],
    qr: { x: 175, y: 934, size: 236 },
    lines: [
      { text: (d) => d.name, x: 107, y: 1352, size: 26, maxWidth: 255 },
      { text: (d) => d.phone, x: 531, y: 1353, size: 26, maxWidth: 220 },
    ],
  },
];

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = src;
});

/** Draws a poster as a JPEG data URL (a photo poster as PNG would be several MB, too big for WhatsApp). */
export async function renderPamphlet(design: PamphletDesign, data: PamphletData) {
  const [code, art] = await Promise.all([loadImage(data.qr), loadImage(design.artwork)]);
  const font = getComputedStyle(document.body).fontFamily;
  const canvas = Object.assign(document.createElement("canvas"), { width: design.width * SCALE, height: design.height * SCALE });
  const c = canvas.getContext("2d")!;
  c.scale(SCALE, SCALE);
  c.imageSmoothingQuality = "high";
  c.drawImage(art, 0, 0, design.width, design.height);
  for (const { from, to, when } of design.patches) if (!when || when(data)) c.drawImage(art, ...from, ...to);
  c.drawImage(code, design.qr.x, design.qr.y, design.qr.size, design.qr.size);
  c.fillStyle = "#ffffff";
  c.textBaseline = "alphabetic";
  for (const line of design.lines) {
    const text = line.text(data);
    if (!text) continue;
    // A long name gets a smaller font (down to 60%) rather than squeezed letters; past that, fillText squeezes it.
    let size = line.size;
    do c.font = `700 ${size}px ${font}`;
    while (c.measureText(text).width > line.maxWidth && --size > line.size * 0.6);
    c.fillText(text, line.x, line.y, line.maxWidth);
  }
  return canvas.toDataURL("image/jpeg", 0.92);
}
