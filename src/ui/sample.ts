/** Draw a built-in test picture: hue sweep, gray ramp and a few soft shapes. */
export function makeSampleImage(width = 960, height = 640): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Hue sweep across, fading to white at the top and black at the bottom.
  const hue = ctx.createLinearGradient(0, 0, width, 0);
  for (let i = 0; i <= 6; i++) hue.addColorStop(i / 6, `hsl(${i * 60} 85% 50%)`);
  ctx.fillStyle = hue;
  ctx.fillRect(0, 0, width, height * 0.75);
  const shade = ctx.createLinearGradient(0, 0, 0, height * 0.75);
  shade.addColorStop(0, 'rgba(255,255,255,0.9)');
  shade.addColorStop(0.5, 'rgba(255,255,255,0)');
  shade.addColorStop(0.5, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.9)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height * 0.75);

  // Gray ramp along the bottom.
  const ramp = ctx.createLinearGradient(0, 0, width, 0);
  ramp.addColorStop(0, '#000');
  ramp.addColorStop(1, '#fff');
  ctx.fillStyle = ramp;
  ctx.fillRect(0, height * 0.75, width, height * 0.25);

  // Soft spheres.
  const spheres: [number, number, number, string][] = [
    [0.22, 0.38, 0.2, '#f4d35e'],
    [0.52, 0.42, 0.16, '#3d9970'],
    [0.78, 0.36, 0.18, '#4a6fe3'],
  ];
  for (const [cx, cy, r, color] of spheres) {
    const x = cx * width;
    const y = cy * height;
    const rad = r * height;
    const g = ctx.createRadialGradient(x - rad * 0.35, y - rad * 0.35, rad * 0.05, x, y, rad);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.25, color);
    g.addColorStop(1, '#101010');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  return ctx.getImageData(0, 0, width, height);
}
