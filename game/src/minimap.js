// Radar-style minimap for the system view.
// Drawn in screen space (call AFTER ctx.restore() so it doesn't shake).
// Signature: drawMinimap(ctx, G, layout, planetPos, zoomFn)
//   G must expose .ship {x,y,angle}, .t (flight time)
//   zoomFn(worldDist) -> px is an optional scale override; pass null for auto-fit.
export function drawMinimap(ctx, G, layout, planetPos, zoomFn) {
  const M = 118;                 // panel edge length (px)
  const H = ctx.canvas.height / (window.devicePixelRatio || 1);
  const x0 = 14, y0 = H - M - 52; // bottom-left, clear of the header line
  const cx = x0 + M / 2, cy = y0 + M / 2;
  const R = M / 2 - 9;           // radar radius inside the panel

  // world extents -> scale
  let maxW = layout.belt ? layout.belt.outer : 0;
  for (const p of layout.planets) maxW = Math.max(maxW, p.orbit);
  maxW = maxW * 1.04 || 1;
  const px = zoomFn || (w => (w / maxW) * R); // world distance -> minimap px

  const toMap = (wx, wy) => [cx + px(wx), cy + px(wy)];

  // translucent panel with a soft inner glow
  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0, y0, M, M, 10); else ctx.rect(x0, y0, M, M);
  ctx.fillStyle = 'rgba(7,13,28,0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,175,255,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  const pg = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, R);
  pg.addColorStop(0, 'rgba(0,0,0,0)');
  pg.addColorStop(1, 'rgba(80,140,255,0.08)');
  ctx.fillStyle = pg;
  ctx.fill();

  // clip drawing to the radar circle
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
  ctx.fillStyle = 'rgba(6,10,22,0.55)';
  ctx.fillRect(x0, y0, M, M);

  // range rings
  ctx.strokeStyle = 'rgba(120,175,255,0.12)';
  for (const f of [0.33, 0.66]) {
    ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, 7); ctx.stroke();
  }

  // planet orbit tracks
  for (const p of layout.planets) {
    ctx.strokeStyle = 'rgba(110,160,255,0.10)';
    ctx.beginPath(); ctx.arc(cx, cy, px(p.orbit), 0, 7); ctx.stroke();
  }

  // asteroid belt ring
  if (layout.belt) {
    ctx.strokeStyle = 'rgba(170,150,120,0.4)';
    ctx.lineWidth = Math.max(1, px(layout.belt.outer) - px(layout.belt.inner));
    ctx.beginPath(); ctx.arc(cx, cy, (px(layout.belt.inner) + px(layout.belt.outer)) / 2, 0, 7); ctx.stroke();
    ctx.lineWidth = 1;
  }

  // star at center with glow
  const sg = ctx.createRadialGradient(cx, cy, 0, cx, cy, 14);
  sg.addColorStop(0, 'rgba(255,236,190,1)');
  sg.addColorStop(0.3, 'rgba(255,205,125,0.45)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.arc(cx, cy, 14, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffedc9';
  ctx.beginPath(); ctx.arc(cx, cy, 3, 0, 7); ctx.fill();

  // planet dots: site = gold diamond, surveyed = green tick, else tinted dot
  for (const p of layout.planets) {
    const pp = planetPos(p);
    const [mx, my] = toMap(pp.x, pp.y);
    if (p.surveyed) {
      ctx.strokeStyle = '#7dffa8'; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(mx - 3, my); ctx.lineTo(mx - 1, my + 2.5); ctx.lineTo(mx + 3.5, my - 3);
      ctx.stroke();
      ctx.lineWidth = 1;
    } else if (p.site) {
      ctx.fillStyle = '#ffd479';
      ctx.save(); ctx.translate(mx, my); ctx.rotate(Math.PI / 4);
      ctx.fillRect(-2.6, -2.6, 5.2, 5.2); ctx.restore();
    } else {
      ctx.fillStyle = p.def && p.def.color ? p.def.color : '#8fb0ff';
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.arc(mx, my, 2, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // radar sweep
  const sa = (G.t || 0) * 1.8;
  if (ctx.createConicGradient) {
    const grad = ctx.createConicGradient(sa, cx, cy);
    grad.addColorStop(0, 'rgba(140,200,255,0.16)');
    grad.addColorStop(0.12, 'rgba(140,200,255,0)');
    grad.addColorStop(1, 'rgba(140,200,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(160,215,255,0.5)';
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sa) * R, cy + Math.sin(sa) * R); ctx.stroke();

  // ship triangle
  if (G.ship) {
    const [shx, shy] = toMap(G.ship.x, G.ship.y);
    ctx.save();
    ctx.translate(shx, shy);
    ctx.rotate(G.ship.angle || 0);
    ctx.fillStyle = '#8fd0ff';
    ctx.shadowColor = '#8fd0ff'; ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(5, 0); ctx.lineTo(-3.5, 3); ctx.lineTo(-2, 0); ctx.lineTo(-3.5, -3);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.shadowBlur = 0;
  }

  ctx.restore();

  // label
  ctx.fillStyle = 'rgba(140,175,230,0.85)';
  ctx.font = '9px "Segoe UI",sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('TACTICAL · L = LOG', x0 + 7, y0 + M - 7);
}
