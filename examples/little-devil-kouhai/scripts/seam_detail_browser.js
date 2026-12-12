// Mother-canvas coordinates (2304 × 3456) identified from the six supplied close-ups.
// The camera follows a nearby mesh vertex so a leaning head or turning hip stays in view.
const seamPanels = [
  { id: 'hair-left',  label: '左耳后发束', layer: 'ear_L_base',       x: 834,  y: 1033, span: 310 },
  { id: 'hair-right', label: '右耳后发束', layer: 'ear_R_base',       x: 1596, y: 1019, span: 310 },
  { id: 'waist-left', label: '左侧衬衫与腰带', layer: 'waist_belt_strap', x: 1070, y: 2020, span: 440 },
  { id: 'waist-right',label: '右侧衬衫与腰带', layer: 'waist_belt_strap', x: 1450, y: 2012, span: 440 },
  { id: 'waist-bow',  label: '腰结与针织外套', layer: 'waist_bow_knot', x: 1650, y: 2112, span: 390 },
  { id: 'tail',       label: '卷发、尾杆与尾结', layer: 'tail_seg_02_mid', x: 1970, y: 2130, span: 810 },
];

const costumePanels = [
  { id: 'chain', label: '银链与挂坠', layer: 'waist_belt_strap', x: 1055, y: 2224, span: 390 },
  { id: 'hem-left', label: '左大腿与裙边', layer: 'leg_L_thigh_skin', x: 900, y: 2625, span: 510 },
  { id: 'hem-right', label: '右大腿与裙边', layer: 'leg_R_thigh_skin', x: 1435, y: 2550, span: 550 },
];

const necklinePanels = [
  { id: 'collar-left', label: '左领与发梢', layer: 'sailor_collar_L', x: 975, y: 1325, span: 510 },
  { id: 'choker', label: '下颌与双心项圈', layer: 'choker_band', x: 1205, y: 1277, span: 455 },
  { id: 'collar-right', label: '右领与颈侧', layer: 'sailor_collar_R', x: 1410, y: 1305, span: 500 },
];

export function createSeamSampler(renderer, getDrawList) {
  const detailSet = new URLSearchParams(location.search).get('detailSet');
  const panels = { costume: costumePanels, neckline: necklinePanels }[detailSet] || seamPanels;
  const width = panels === seamPanels ? 640 : 448, height = panels === seamPanels ? 544 : 384;
  const sheet = document.createElement('canvas');
  sheet.width = width * 3;
  sheet.height = height * Math.ceil(panels.length / 3);
  const ctx = sheet.getContext('2d');
  const outlineWindow = [378, 40, 410, 150];
  const outlineLayers = ['skirt_base_core'];
  if (renderer.layers.has('cardigan_side_underlap_R')) outlineLayers.push('cardigan_side_underlap_R');
  const sample = document.createElement('canvas');
  sample.width = outlineWindow[2] - outlineWindow[0];
  sample.height = outlineWindow[3] - outlineWindow[1];
  const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
  let filter = null;
  const spec = { width, height, columns: 3, panels, visibility: { solo: [], hide: [] } };
  const anchors = panels.map(panel => {
    const mesh = renderer.layers.get(panel.layer);
    if (!mesh) throw new Error('Missing camera anchor ' + panel.layer);
    let nearest = 0, distance = Infinity;
    for (let i = 0; i < mesh.basePos.length; i += 2) {
      const d = (mesh.basePos[i] - panel.x) ** 2 + (mesh.basePos[i + 1] - panel.y) ** 2;
      if (d < distance) { distance = d; nearest = i; }
    }
    return { mesh, nearest };
  });
  return {
    spec,
    setVisibility(solo, hide) {
      for (const id of [...solo, ...hide]) {
        if (!renderer.layers.has(id)) throw new Error('Unknown inspection layer: ' + id);
      }
      const selected = new Set(solo), excluded = new Set(hide);
      filter = solo.length || hide.length ? item => (!selected.size || selected.has(item.id)) && !excluded.has(item.id) : null;
      if (solo.length || hide.length) spec.visibility = { solo, hide };
    },
    capture(lockedCenters, landmark) {
      const solved = getDrawList();
      if (!solved) throw new Error('No solved pose for seam inspection');
      const list = filter ? solved.filter(filter) : solved;
      const originalWidth = renderer.canvas.width, originalHeight = renderer.canvas.height;
      const centers = [], trackedCenters = [];
      let garmentOutline;
      ctx.clearRect(0, 0, sheet.width, sheet.height);
      try {
        renderer.resize(width, height, 1);
        panels.forEach((panel, i) => {
          const { mesh, nearest } = anchors[i];
          const tracked = [panel.x + mesh.curPos[nearest] - mesh.basePos[nearest],
            panel.y + mesh.curPos[nearest+1] - mesh.basePos[nearest+1]].map(n => Number(n.toFixed(3)));
          trackedCenters.push(tracked);
          const [x, y] = lockedCenters ? lockedCenters[i] : tracked;
          centers.push([x,y]);
          const zoom = width * renderer.canvasH / (height * panel.span);
          const camera = { zoom, panX: (renderer.canvasW - 2*x) / renderer.canvasH,
            panY: (2*y - renderer.canvasH) / renderer.canvasH, orbitYaw: 0, orbitPitch: 0 };
          renderer.render(list, camera);
          ctx.drawImage(renderer.canvas, i % 3 * width, Math.floor(i / 3) * height);
          if (panel.id === 'waist-bow' && landmark === 'retreat-twist') {
            if (!renderer.layers.has('skirt_base_core')) throw new Error('Missing garment outline layer: skirt_base_core');
            renderer.render(solved.filter(item => outlineLayers.includes(item.id)), camera);
            sampleCtx.clearRect(0, 0, sample.width, sample.height);
            sampleCtx.drawImage(renderer.canvas, outlineWindow[0], outlineWindow[1], sample.width, sample.height,
              0, 0, sample.width, sample.height);
            const rgba = sampleCtx.getImageData(0, 0, sample.width, sample.height).data;
            const alpha = new Uint8Array(sample.width * sample.height);
            for (let p = 0; p < alpha.length; p++) alpha[p] = rgba[p*4+3];
            garmentOutline = { layers: outlineLayers, panel: i, center: [x, y], alphaWindow: outlineWindow,
              alpha8: btoa(String.fromCharCode(...alpha)) };
          }
        });
      } finally { renderer.resize(originalWidth, originalHeight, 1); }
      const result = { data: sheet.toDataURL('image/png').split(',')[1], centers, trackedCenters };
      if (garmentOutline) result.garmentOutline = garmentOutline;
      return result;
    },
  };
}
