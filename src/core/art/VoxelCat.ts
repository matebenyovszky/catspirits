/** The Meadow cat, expressed as fractions of its size. Y increases downward
 * from the bottom of the feet. Z increases toward the face. */
export const catCoat = ['#b7ffe5', '#50cdae', '#278d86'] as const;
export type CatPalette = readonly [top: string, front: string, side: string];
type Part = { x: number; y: number; w: number; h: number; d: number; z: number; color?: string };
export const catParts: readonly Part[] = [
  { x: -.24, y: -.10, w: .19, h: .20, d: .15, z: 0 },
  { x: .24, y: -.10, w: .19, h: .20, d: .15, z: 0 },
  { x: 0, y: -.47, w: .83, h: .66, d: .29, z: 0 },
  { x: -.31, y: -.925, w: .19, h: .25, d: .13, z: 0 },
  { x: .31, y: -.925, w: .19, h: .25, d: .13, z: 0 },
  { x: -.19, y: -.525, w: .10, h: .13, d: .015, z: .15, color: '#142331' },
  { x: .19, y: -.525, w: .10, h: .13, d: .015, z: .15, color: '#142331' },
  { x: 0, y: -.375, w: .11, h: .07, d: .015, z: .15, color: '#ffe1cf' },
];

// Front silhouette of the same ears, head and separated feet.
export const catOutline = [
  [-.415,-.14],[-.415,-.80],[-.405,-.80],[-.405,-1.05],[-.215,-1.05],[-.215,-.80],
  [.215,-.80],[.215,-1.05],[.405,-1.05],[.405,-.80],[.415,-.80],[.415,-.14],
  [.335,-.14],[.335,0],[.145,0],[.145,-.14],[-.145,-.14],[-.145,0],[-.335,0],[-.335,-.14],[-.415,-.14],
] as const;

export function drawVoxelCat(c: CanvasRenderingContext2D, x: number, y: number, size: number,
  coat: CatPalette = catCoat, phase = 0): void {
  const polygon = (color: string, coords: readonly number[]) => {
    c.fillStyle = color; c.beginPath(); c.moveTo(coords[0], coords[1]);
    for (let i = 2; i < coords.length; i += 2) c.lineTo(coords[i], coords[i + 1]);
    c.closePath(); c.fill();
  };
  y += Math.sin(phase) * size * .035;
  for (const part of catParts) {
    const w=part.w*size, h=part.h*size, d=part.d*size;
    const left=x+part.x*size-w/2, right=left+w, top=y+part.y*size-h/2, bottom=top+h;
    c.fillStyle=part.color ?? coat[1]; c.fillRect(left,top,w,h);
    if (part.color) continue;
    polygon(coat[0],[left,top,left+d,top-d*.56,right+d,top-d*.56,right,top]);
    polygon(coat[2],[right,top,right+d,top-d*.56,right+d,bottom-d*.56,right,bottom]);
  }
}
